import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

import { appendTinyAsrWords, tinyAsrPack, tinyAsrVad, type TinyAsrAsset } from '@cindy/voice-input-core';

type Native = {
  memory: WebAssembly.Memory;
  tinyasr_alloc(bytes: number): number;
  tinyasr_dealloc(pointer: number, bytes: number): void;
  tinyasr_load(asr: number, size: number, vad: number, vadSize: number, error: number, length: number): number;
  tinyasr_free(model: number): void;
  tinyasr_file_new(model: number, language: number, beam: number, error: number, length: number): number;
  tinyasr_file_push(file: number, samples: number, size: number): void;
  tinyasr_file_next(file: number): number;
  tinyasr_file_finish(file: number): void;
  tinyasr_file_free(file: number): void;
};

function verified(path: string, sha256: string, bytes: number) {
  const data = readFileSync(path);
  if (data.byteLength !== bytes || createHash('sha256').update(data).digest('hex') !== sha256) {
    throw new Error('TINY_ASR_CHECKSUM');
  }
  return data;
}

export function createTinyAsrDecoder(wasm: string, spec: { model: string; vad: string; tinyLanguage: string }) {
  const binary = verified(wasm, 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7', 885977);
  const instance = new WebAssembly.Instance(new WebAssembly.Module(binary), { env: { now: () => performance.now() / 1000 } });
  const engine = instance.exports as unknown as Native;
  const allocate = (bytes: Uint8Array) => {
    const ptr = engine.tinyasr_alloc(bytes.length);
    if (!ptr) throw new Error('TINY_ASR_MEMORY');
    new Uint8Array(engine.memory.buffer, ptr, bytes.length).set(bytes);
    return { ptr, size: bytes.length, free: () => engine.tinyasr_dealloc(ptr, bytes.length) };
  };
  const load = (file: string, asset: TinyAsrAsset) => {
    const bytes = gunzipSync(verified(file, asset.sha256, asset.bytes), { maxOutputLength: asset.expanded });
    if (bytes.length !== asset.expanded) throw new Error('TINY_ASR_SIZE');
    return allocate(bytes);
  };
  const pack = load(spec.model, tinyAsrPack(spec.tinyLanguage));
  const vad = load(spec.vad, tinyAsrVad);
  const model = engine.tinyasr_load(pack.ptr, pack.size, vad.ptr, vad.size, 0, 0);
  pack.free();
  vad.free();
  if (!model) throw new Error('TINY_ASR_MODEL');
  const language = allocate(Buffer.from(spec.tinyLanguage + '\0'));
  return {
    dispose() {
      language.free();
      engine.tinyasr_free(model);
    },
    decode(samples: Float32Array, rate: number) {
      if (rate !== 16_000) throw new Error('TINY_ASR_SAMPLE_RATE');
      const file = engine.tinyasr_file_new(model, language.ptr, 4, 0, 0);
      if (!file) throw new Error('TINY_ASR_LANGUAGE');
      let text = '';
      const drain = () => {
        for (let ptr; (ptr = engine.tinyasr_file_next(file));) {
          const mem = Buffer.from(engine.memory.buffer);
          const end = mem.indexOf(0, ptr);
          if (end < ptr) throw new Error('TINY_ASR_OUTPUT');
          text = appendTinyAsrWords(text, JSON.parse(mem.toString('utf8', ptr, end)));
        }
      };
      try {
        for (let pos = 0; pos < samples.length; pos += 80_000) {
          const block = samples.subarray(pos, pos + 80_000);
          const buffer = allocate(new Uint8Array(block.buffer, block.byteOffset, block.byteLength));
          try {
            engine.tinyasr_file_push(file, buffer.ptr, block.length);
          } finally {
            buffer.free();
          }
          drain();
        }
        engine.tinyasr_file_finish(file);
        drain();
        return text.trim();
      } finally {
        engine.tinyasr_file_free(file);
      }
    },
  };
}
