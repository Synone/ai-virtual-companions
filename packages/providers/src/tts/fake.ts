import type { SpeechChunk, TTSProvider } from './types.ts';

/**
 * Offline stand-in for the voice engine, for tests and for trying the UI
 * without the model: each sentence becomes a soft tone whose length follows
 * the text (about 60 ms per character, capped at 4 s).
 */
export class FakeTTSProvider implements TTSProvider {
  readonly name = 'fake-tts';
  readonly state = 'ready' as const;
  readonly progress = 100;
  readonly error = null;

  isReady(): boolean {
    return true;
  }

  async *synthesize(text: string, _voice: string, signal?: AbortSignal, speed = 1): AsyncIterable<SpeechChunk> {
    if (signal?.aborted) return;
    const sampleRate = 24000;
    const seconds = Math.min(4, Math.max(0.3, (text.length * 0.06) / speed));
    yield { audio: toneWav(seconds, sampleRate), format: 'wav', sampleRate };
  }
}

function toneWav(seconds: number, sampleRate: number): Uint8Array {
  const samples = Math.floor(seconds * sampleRate);
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  const write = (offset: number, text: string) => [...text].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  write(0, 'RIFF');
  view.setUint32(4, 36 + samples * 2, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) {
    // A gently pulsing tone so the mouth visibly moves.
    const envelope = 0.5 + 0.5 * Math.sin((2 * Math.PI * 4 * i) / sampleRate);
    const value = Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 0.25 * envelope;
    view.setInt16(44 + i * 2, value * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}
