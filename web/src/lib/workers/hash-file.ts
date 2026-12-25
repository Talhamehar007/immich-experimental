import { sha1 } from '@noble/hashes/legacy.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { createSHA1, type IHasher } from 'hash-wasm';

const HASH_CHUNK_SIZE = 2 * 1024 * 1024;

let reusableSha1Hasher: IHasher | undefined;

export function resetReusableSha1Hasher() {
  reusableSha1Hasher = undefined;
}

export async function hashFileWasm(
  file: File,
  onProgress?: (bytesHashed: number) => void,
  existingHasher?: IHasher,
): Promise<string> {
  const sha1Factory = existingHasher ?? (await createSHA1());
  const hasher = sha1Factory.init();

  for (let offset = 0; offset < file.size; offset += HASH_CHUNK_SIZE) {
    const end = Math.min(offset + HASH_CHUNK_SIZE, file.size);
    const slice = file.slice(offset, end);

    const buffer = await slice.arrayBuffer();

    hasher.update(new Uint8Array(buffer));
    onProgress?.(end);
  }

  return hasher.digest();
}

export async function hashFileJs(file: File, onProgress?: (bytesHashed: number) => void): Promise<string> {
  const hasher = sha1.create();

  for (let offset = 0; offset < file.size; offset += HASH_CHUNK_SIZE) {
    const end = Math.min(offset + HASH_CHUNK_SIZE, file.size);
    const slice = file.slice(offset, end);

    const buffer = await slice.arrayBuffer();

    hasher.update(new Uint8Array(buffer));
    onProgress?.(end);
  }

  return bytesToHex(hasher.digest());
}

export async function hashFile(file: File, onProgress?: (bytesHashed: number) => void): Promise<string> {
  try {
    reusableSha1Hasher ??= await createSHA1();
    return await hashFileWasm(file, onProgress, reusableSha1Hasher);
  } catch {
    reusableSha1Hasher = undefined;
    return hashFileJs(file, onProgress);
  }
}

const PROGRESS_POST_INTERVAL_MS = 250;

addEventListener('message', (event: MessageEvent<File>) => {
  let lastProgressAt = 0;
  void hashFile(event.data, (bytesHashed) => {
    const now = Date.now();
    if (now - lastProgressAt >= PROGRESS_POST_INTERVAL_MS) {
      lastProgressAt = now;
      postMessage({ progress: bytesHashed });
    }
  })
    .then((result) => postMessage({ result }))
    .catch((error: unknown) => postMessage({ error: error instanceof Error ? error.message : String(error) }));
});
