import { sha1 } from '@noble/hashes/legacy.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { createSHA1 } from 'hash-wasm';

const HASH_CHUNK_SIZE = 5 * 1024 * 1024;

export async function hashFileWasm(file: File, onProgress?: (bytesHashed: number) => void): Promise<string> {
  const sha1Factory = await createSHA1();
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
    return await hashFileWasm(file, onProgress);
  } catch {
    return hashFileJs(file, onProgress);
  }
}

addEventListener('message', (event: MessageEvent<File>) => {
  void hashFile(event.data, (bytesHashed) => postMessage({ progress: bytesHashed }))
    .then((result) => postMessage({ result }))
    .catch((error: unknown) => postMessage({ error: error instanceof Error ? error.message : String(error) }));
});
