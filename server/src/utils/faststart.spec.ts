import type { Mp4FaststartPlan } from '@immich/native-core';
import { parseSingleByteRange, resolveVirtualSlices } from 'src/utils/faststart.js';

describe('faststart virtual slicing', () => {
  const moov = Buffer.from('MOOV_PAYLOAD_1234567890');
  const plan: Mp4FaststartPlan = {
    moov,
    insertOffset: 28,
    moovOffset: 1000,
    moovSize: moov.length,
    fileSize: 1000 + moov.length + 50,
  };

  it('maps initial range 0..99 across ftyp, patched moov, and start of mdat', () => {
    const slices = resolveVirtualSlices(plan, 0, 99);
    expect(slices).toEqual([
      { type: 'file', start: 0, end: 27 },
      { type: 'buffer', data: moov },
      { type: 'file', start: 28, end: 28 + (100 - 28 - moov.length) - 1 },
    ]);
    const total = slices.reduce((sum, s) => sum + (s.type === 'buffer' ? s.data.length : s.end - s.start + 1), 0);
    expect(total).toBe(100);
  });

  it('maps mid-mdat and trailing region ranges accurately', () => {
    const start = plan.moovOffset + plan.moovSize - 10;
    const end = plan.fileSize - 1;
    const slices = resolveVirtualSlices(plan, start, end);
    expect(slices).toEqual([
      { type: 'file', start: plan.moovOffset - 10, end: plan.moovOffset - 1 },
      { type: 'file', start: plan.moovOffset + plan.moovSize, end: plan.fileSize - 1 },
    ]);
  });

  it('parses standard, open-ended, suffix, and invalid byte ranges', () => {
    expect(parseSingleByteRange(undefined, 1000)).toEqual({ start: 0, end: 999, partial: false });
    expect(parseSingleByteRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99, partial: true });
    expect(parseSingleByteRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999, partial: true });
    expect(parseSingleByteRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999, partial: true });
    expect(parseSingleByteRange('bytes=1500-2000', 1000)).toBe('unsatisfiable');
    expect(parseSingleByteRange('bytes=0-10, 20-30', 1000)).toBe('fallback-full');
  });
});
