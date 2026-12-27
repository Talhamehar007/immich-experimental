use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::Path;

const MAX_MOOV_BYTES: u64 = 16 * 1024 * 1024;
const MAX_BOX_DEPTH: usize = 16;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FaststartPlan {
    pub moov: Vec<u8>,
    pub insert_offset: u64,
    pub moov_offset: u64,
    pub moov_size: u64,
    pub file_size: u64,
}

#[derive(Debug, Clone, Copy)]
struct BoxHeader {
    fourcc: [u8; 4],
    size: u64,
    header_len: u64,
}

fn read_box_header<R: Read>(reader: &mut R, remaining: u64) -> io::Result<Option<BoxHeader>> {
    if remaining < 8 {
        return Ok(None);
    }

    let mut buf = [0u8; 8];
    reader.read_exact(&mut buf)?;
    let raw_size = u32::from_be_bytes([buf[0], buf[1], buf[2], buf[3]]);
    let fourcc = [buf[4], buf[5], buf[6], buf[7]];

    let (size, header_len) = match raw_size {
        0 => (remaining, 8),
        1 => {
            if remaining < 16 {
                return Ok(None);
            }
            let mut ext = [0u8; 8];
            reader.read_exact(&mut ext)?;
            (u64::from_be_bytes(ext), 16)
        }
        n => (u64::from(n), 8),
    };

    if size < header_len || size > remaining {
        return Ok(None);
    }

    Ok(Some(BoxHeader {
        fourcc,
        size,
        header_len,
    }))
}

fn parse_slice_box_header(data: &[u8]) -> Option<(BoxHeader, usize)> {
    if data.len() < 8 {
        return None;
    }

    let raw_size = u32::from_be_bytes([data[0], data[1], data[2], data[3]]);
    let fourcc = [data[4], data[5], data[6], data[7]];
    let remaining = data.len() as u64;

    let (size, header_len) = match raw_size {
        0 => (remaining, 8),
        1 => {
            if data.len() < 16 {
                return None;
            }
            let ext = u64::from_be_bytes([
                data[8], data[9], data[10], data[11], data[12], data[13], data[14], data[15],
            ]);
            (ext, 16)
        }
        n => (u64::from(n), 8),
    };

    if size < header_len || size > remaining {
        return None;
    }

    let size_usize = usize::try_from(size).ok()?;
    Some((
        BoxHeader {
            fourcc,
            size,
            header_len,
        },
        size_usize,
    ))
}

fn patch_container(
    data: &mut [u8],
    insert_offset: u64,
    moov_offset: u64,
    shift: u64,
    depth: usize,
    found_table: &mut bool,
) -> bool {
    if depth > MAX_BOX_DEPTH {
        return false;
    }

    let mut pos = 0usize;
    while pos < data.len() {
        let Some((header, box_len)) = parse_slice_box_header(&data[pos..]) else {
            return false;
        };
        let header_len = usize::try_from(header.header_len).unwrap_or(usize::MAX);
        if header_len > box_len {
            return false;
        }

        let payload = &mut data[pos + header_len..pos + box_len];
        match &header.fourcc {
            b"mvex" => return false,
            b"trak" | b"mdia" | b"minf" | b"stbl" => {
                if !patch_container(payload, insert_offset, moov_offset, shift, depth + 1, found_table) {
                    return false;
                }
            }
            b"stco" => {
                if payload.len() < 8 {
                    return false;
                }
                let count = u32::from_be_bytes([payload[4], payload[5], payload[6], payload[7]]) as usize;
                let needed = match count.checked_mul(4).and_then(|n| n.checked_add(8)) {
                    Some(n) => n,
                    None => return false,
                };
                if payload.len() < needed {
                    return false;
                }
                for entry in payload[8..needed].as_chunks_mut::<4>().0 {
                    let orig = u64::from(u32::from_be_bytes(*entry));
                    if orig >= insert_offset && orig < moov_offset {
                        let Some(shifted) = orig.checked_add(shift).and_then(|v| u32::try_from(v).ok()) else {
                            return false;
                        };
                        *entry = shifted.to_be_bytes();
                    }
                }
                *found_table = true;
            }
            b"co64" => {
                if payload.len() < 8 {
                    return false;
                }
                let count = u32::from_be_bytes([payload[4], payload[5], payload[6], payload[7]]) as usize;
                let needed = match count.checked_mul(8).and_then(|n| n.checked_add(8)) {
                    Some(n) => n,
                    None => return false,
                };
                if payload.len() < needed {
                    return false;
                }
                for entry in payload[8..needed].as_chunks_mut::<8>().0 {
                    let orig = u64::from_be_bytes(*entry);
                    if orig >= insert_offset && orig < moov_offset {
                        let Some(shifted) = orig.checked_add(shift) else {
                            return false;
                        };
                        *entry = shifted.to_be_bytes();
                    }
                }
                *found_table = true;
            }
            _ => {}
        }

        pos += box_len;
    }

    true
}

pub fn build_faststart_plan(path: impl AsRef<Path>) -> io::Result<Option<FaststartPlan>> {
    let mut file = File::open(path)?;
    let file_size = file.metadata()?.len();
    if file_size < 32 {
        return Ok(None);
    }

    let mut offset = 0u64;
    let mut insert_offset: Option<u64> = None;
    let mut first_mdat_offset: Option<u64> = None;
    let mut moov_loc: Option<(u64, u64)> = None;

    while offset < file_size {
        file.seek(SeekFrom::Start(offset))?;
        let remaining = file_size - offset;
        let Some(header) = read_box_header(&mut file, remaining)? else {
            return Ok(None);
        };

        if offset == 0 {
            if &header.fourcc != b"ftyp" {
                return Ok(None);
            }
            insert_offset = Some(header.size);
        }

        match &header.fourcc {
            b"moof" => return Ok(None),
            b"mdat" => {
                first_mdat_offset.get_or_insert(offset);
            }
            b"moov" => {
                if moov_loc.is_some() || header.size > MAX_MOOV_BYTES {
                    return Ok(None);
                }
                moov_loc = Some((offset, header.size));
            }
            _ => {}
        }

        offset = match offset.checked_add(header.size) {
            Some(next) => next,
            None => return Ok(None),
        };
    }

    let (Some(insert_offset), Some(first_mdat_offset), Some((moov_offset, moov_size))) =
        (insert_offset, first_mdat_offset, moov_loc)
    else {
        return Ok(None);
    };

    if moov_offset < first_mdat_offset || insert_offset > first_mdat_offset {
        return Ok(None);
    }

    let Ok(moov_len) = usize::try_from(moov_size) else {
        return Ok(None);
    };

    let mut moov = vec![0u8; moov_len];
    file.seek(SeekFrom::Start(moov_offset))?;
    file.read_exact(&mut moov)?;

    let Some((moov_header, parsed_len)) = parse_slice_box_header(&moov) else {
        return Ok(None);
    };
    if &moov_header.fourcc != b"moov" || parsed_len != moov_len {
        return Ok(None);
    }

    let header_len = usize::try_from(moov_header.header_len).unwrap_or(usize::MAX);
    if header_len >= moov_len {
        return Ok(None);
    }

    // ISO BMFF allows a trailing moov at EOF to encode raw size == 0 ("extends to EOF").
    // Once relocated before mdat, it must carry an explicit byte size or players swallow mdat.
    if u32::from_be_bytes([moov[0], moov[1], moov[2], moov[3]]) == 0 {
        let Ok(explicit_size) = u32::try_from(moov_len) else {
            return Ok(None);
        };
        moov[0..4].copy_from_slice(&explicit_size.to_be_bytes());
    }

    let mut found_table = false;
    if !patch_container(
        &mut moov[header_len..],
        insert_offset,
        moov_offset,
        moov_size,
        0,
        &mut found_table,
    ) || !found_table
    {
        return Ok(None);
    }

    Ok(Some(FaststartPlan {
        moov,
        insert_offset,
        moov_offset,
        moov_size,
        file_size,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_box(fourcc: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let len = (8 + payload.len()) as u32;
        let mut out = Vec::with_capacity(len as usize);
        out.extend_from_slice(&len.to_be_bytes());
        out.extend_from_slice(fourcc);
        out.extend_from_slice(payload);
        out
    }

    fn make_stco(offsets: &[u32]) -> Vec<u8> {
        let mut payload = Vec::with_capacity(8 + offsets.len() * 4);
        payload.extend_from_slice(&0u32.to_be_bytes());
        payload.extend_from_slice(&(offsets.len() as u32).to_be_bytes());
        for off in offsets {
            payload.extend_from_slice(&off.to_be_bytes());
        }
        make_box(b"stco", &payload)
    }

    fn make_co64(offsets: &[u64]) -> Vec<u8> {
        let mut payload = Vec::with_capacity(8 + offsets.len() * 8);
        payload.extend_from_slice(&0u32.to_be_bytes());
        payload.extend_from_slice(&(offsets.len() as u32).to_be_bytes());
        for off in offsets {
            payload.extend_from_slice(&off.to_be_bytes());
        }
        make_box(b"co64", &payload)
    }

    fn write_temp_mp4(name: &str, bytes: &[u8]) -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("immich-faststart-{name}-{nanos}.mp4"));
        let mut f = File::create(&path).unwrap();
        f.write_all(bytes).unwrap();
        path
    }

    #[test]
    fn shifts_stco_offsets_when_moov_follows_mdat() {
        let ftyp = make_box(b"ftyp", b"isom\0\0\x02\0isommp41");
        let mdat_payload = vec![0xAA; 64];
        let mdat = make_box(b"mdat", &mdat_payload);
        let chunk_offset = (ftyp.len() + 8) as u32;
        let stco = make_stco(&[chunk_offset, chunk_offset + 16]);
        let stbl = make_box(b"stbl", &stco);
        let minf = make_box(b"minf", &stbl);
        let mdia = make_box(b"mdia", &minf);
        let trak = make_box(b"trak", &mdia);
        let moov = make_box(b"moov", &trak);

        let mut file_bytes = Vec::new();
        file_bytes.extend_from_slice(&ftyp);
        file_bytes.extend_from_slice(&mdat);
        file_bytes.extend_from_slice(&moov);

        let path = write_temp_mp4("stco", &file_bytes);
        let plan = build_faststart_plan(&path).unwrap().expect("expected faststart plan");
        std::fs::remove_file(&path).ok();

        assert_eq!(plan.insert_offset, ftyp.len() as u64);
        assert_eq!(plan.moov_offset, (ftyp.len() + mdat.len()) as u64);
        assert_eq!(plan.moov_size, moov.len() as u64);
        assert_eq!(plan.file_size, file_bytes.len() as u64);

        let expected_first = chunk_offset + moov.len() as u32;
        let expected_second = expected_first + 16;
        let stco_pos = plan.moov.windows(4).position(|w| w == b"stco").unwrap();
        let got_first = u32::from_be_bytes(plan.moov[stco_pos + 12..stco_pos + 16].try_into().unwrap());
        let got_second = u32::from_be_bytes(plan.moov[stco_pos + 16..stco_pos + 20].try_into().unwrap());
        assert_eq!(got_first, expected_first);
        assert_eq!(got_second, expected_second);
    }

    #[test]
    fn returns_none_when_already_faststart() {
        let ftyp = make_box(b"ftyp", b"isom\0\0\x02\0isommp41");
        let stco = make_stco(&[200]);
        let moov = make_box(b"moov", &make_box(b"trak", &make_box(b"mdia", &make_box(b"minf", &make_box(b"stbl", &stco)))));
        let mdat = make_box(b"mdat", &[1, 2, 3, 4]);

        let mut file_bytes = Vec::new();
        file_bytes.extend_from_slice(&ftyp);
        file_bytes.extend_from_slice(&moov);
        file_bytes.extend_from_slice(&mdat);

        let path = write_temp_mp4("already", &file_bytes);
        let plan = build_faststart_plan(&path).unwrap();
        std::fs::remove_file(&path).ok();

        assert!(plan.is_none());
    }

    #[test]
    fn shifts_co64_and_rejects_fragmented_mvex() {
        let ftyp = make_box(b"ftyp", b"isom\0\0\x02\0isommp41");
        let mdat = make_box(b"mdat", &[0xBB; 32]);
        let chunk_offset = (ftyp.len() + 8) as u64;
        let co64 = make_co64(&[chunk_offset]);
        let trak = make_box(b"trak", &make_box(b"mdia", &make_box(b"minf", &make_box(b"stbl", &co64))));
        let moov = make_box(b"moov", &trak);

        let mut bytes = Vec::new();
        bytes.extend_from_slice(&ftyp);
        bytes.extend_from_slice(&mdat);
        bytes.extend_from_slice(&moov);

        let path = write_temp_mp4("co64", &bytes);
        let plan = build_faststart_plan(&path).unwrap().expect("expected co64 plan");
        std::fs::remove_file(&path).ok();

        let co64_pos = plan.moov.windows(4).position(|w| w == b"co64").unwrap();
        let got = u64::from_be_bytes(plan.moov[co64_pos + 12..co64_pos + 20].try_into().unwrap());
        assert_eq!(got, chunk_offset + moov.len() as u64);

        let mvex = make_box(b"mvex", &[0; 8]);
        let mut frag_payload = trak;
        frag_payload.extend_from_slice(&mvex);
        let frag_moov = make_box(b"moov", &frag_payload);
        let mut frag_bytes = Vec::new();
        frag_bytes.extend_from_slice(&ftyp);
        frag_bytes.extend_from_slice(&mdat);
        frag_bytes.extend_from_slice(&frag_moov);

        let frag_path = write_temp_mp4("mvex", &frag_bytes);
        let frag_plan = build_faststart_plan(&frag_path).unwrap();
        std::fs::remove_file(&frag_path).ok();
        assert!(frag_plan.is_none());
    }

    #[test]
    fn rewrites_eof_sized_moov_header_before_relocating() {
        let ftyp = make_box(b"ftyp", b"isom\0\0\x02\0isommp41");
        let mdat = make_box(b"mdat", &[0xCC; 32]);
        let chunk_offset = (ftyp.len() + 8) as u32;
        let stco = make_stco(&[chunk_offset]);
        let trak = make_box(b"trak", &make_box(b"mdia", &make_box(b"minf", &make_box(b"stbl", &stco))));
        let mut moov = make_box(b"moov", &trak);
        // Simulate ISO BMFF EOF-sized trailing moov (size == 0)
        moov[0..4].copy_from_slice(&0u32.to_be_bytes());

        let mut bytes = Vec::new();
        bytes.extend_from_slice(&ftyp);
        bytes.extend_from_slice(&mdat);
        bytes.extend_from_slice(&moov);

        let path = write_temp_mp4("eof_moov", &bytes);
        let plan = build_faststart_plan(&path).unwrap().expect("expected plan for EOF moov");
        std::fs::remove_file(&path).ok();

        let rewritten_size = u32::from_be_bytes(plan.moov[0..4].try_into().unwrap()) as usize;
        assert_eq!(rewritten_size, moov.len());
    }
}
