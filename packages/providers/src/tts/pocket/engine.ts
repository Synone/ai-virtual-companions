/**
 * Kyutai Pocket TTS for Node, on ONNX Runtime (CPU).
 *
 * The inference loop is ported from pocket-tts-js's Web Worker (MIT, see
 * ./vendor/LICENSE-pocket-tts-js.txt), which itself follows the reference
 * implementation. Model weights: Kyutai, CC-BY-4.0, ONNX export by the
 * community (KevinAHM/pocket-tts-onnx-export), mirrored at vlapky/pocket-tts-onnx.
 * Built-in voices have their own licences (huggingface.co/kyutai/tts-voices).
 */
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type * as Ort from 'onnxruntime-node';
import { floatWav, type LocalVoiceEngine, type LocalVoiceTuning } from '../local.ts';
import { parseNpyFloat32, parseVoiceStatesBin } from './vendor/binary.ts';
import { SentencePieceTokenizer } from './vendor/tokenizer.ts';

export const POCKET_MODEL_BASE_URL = 'https://huggingface.co/vlapky/pocket-tts-onnx/resolve/main/onnx';
export const POCKET_LANGUAGE = 'english_2026-04';

const CHUNK_GAP_SEC = 0.25;
const MAX_FRAMES = 500;
const LSD_STEPS = 1;
const TEMPERATURE = 0.7;
const EOS_THRESHOLD = -4.0;

interface ManifestEntry {
  input_name: string;
  output_name: string;
  module: string;
  key: string;
  shape: number[];
  dtype: 'float32' | 'int64' | 'bool';
  fill?: string;
}

interface BundleMetadata {
  sample_rate: number;
  samples_per_frame: number;
  latent_dim: number;
  conditioning_dim: number;
  max_token_per_chunk?: number;
  tokenizer_file: string;
  flow_lm_state_manifest: ManifestEntry[];
  mimi_state_manifest: ManifestEntry[];
  predefined_voices?: string[];
  remove_semicolons?: boolean;
  model_recommended_frames_after_eos?: number;
  pad_with_spaces_for_short_inputs?: boolean;
  insert_bos_before_voice?: boolean;
  bos_before_voice_file?: string;
}

type Tensor = Ort.Tensor;
type State = Record<string, Tensor>;
type VoiceRecord = Record<string, { data: Float32Array | BigInt64Array | Uint8Array; shape: number[]; dtype: string }>;

export interface PocketEngineOptions {
  cacheDir: string;
  language?: string;
  baseUrl?: string;
  /** Injected in tests. */
  fetchImpl?: typeof fetch;
}

/** Downloads (once) and loads Pocket TTS. q8 = INT8 models (default), anything else = full precision. */
export async function loadPocketEngine(
  options: PocketEngineOptions,
  tuning: LocalVoiceTuning,
  onProgress: (percent: number) => void,
): Promise<LocalVoiceEngine> {
  const ort = await import('onnxruntime-node');
  const language = options.language ?? POCKET_LANGUAGE;
  const dir = path.join(options.cacheDir, 'pocket', language);
  const quantized = tuning.dtype === 'q8';
  const stem = (name: string) => (quantized ? `${name}_int8.onnx` : `${name}.onnx`);
  const download = downloader(options.baseUrl ?? POCKET_MODEL_BASE_URL, language, dir, options.fetchImpl ?? fetch);

  await download.ensure(['bundle.json']);
  const bundle = JSON.parse(readFileSync(path.join(dir, 'bundle.json'), 'utf8')) as BundleMetadata;
  const modelFiles = ['text_conditioner', 'flow_lm_main', 'flow_lm_flow', 'mimi_decoder'].map(stem);
  await download.ensure([bundle.tokenizer_file, ...modelFiles, 'voices.bin'], onProgress);

  const sessionOptions: Ort.InferenceSession.SessionOptions = {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
    ...(tuning.threads > 0 ? { intraOpNumThreads: tuning.threads, interOpNumThreads: 1 } : {}),
  };
  const open = (file: string) => ort.InferenceSession.create(path.join(dir, file), sessionOptions);
  const [textConditioner, flowLmMain, flowLmFlow, mimiDecoder] = (await Promise.all(modelFiles.map(open))) as [
    Ort.InferenceSession,
    Ort.InferenceSession,
    Ort.InferenceSession,
    Ort.InferenceSession,
  ];
  const tokenizer = SentencePieceTokenizer.fromBytes(new Uint8Array(readFileSync(path.join(dir, bundle.tokenizer_file))));
  const voiceRecords = parseVoiceStatesBin(toArrayBuffer(readFileSync(path.join(dir, 'voices.bin')))) as Record<string, VoiceRecord>;
  void parseNpyFloat32; // only needed for voice cloning, which this app doesn't use

  const sampleRate = Number(bundle.sample_rate);
  const latentDim = Number(bundle.latent_dim);
  const conditioningDim = Number(bundle.conditioning_dim);
  const maxTokenPerChunk = Number(bundle.max_token_per_chunk || 50);
  const tensor = (dtype: string, data: unknown, dims: number[]) => new ort.Tensor(dtype as never, data as never, dims);

  const st = Array.from({ length: LSD_STEPS }, (_, step) => ({
    s: tensor('float32', new Float32Array([step / LSD_STEPS]), [1, 1]),
    t: tensor('float32', new Float32Array([step / LSD_STEPS + 1 / LSD_STEPS]), [1, 1]),
  }));

  // ----- state helpers -----

  const filled = (shape: number[], dtype: string, fill?: string) => {
    const size = shape.reduce((a, b) => a * b, 1);
    if (dtype === 'int64') return new BigInt64Array(size);
    if (dtype === 'bool') return new Uint8Array(size);
    const data = new Float32Array(size);
    if (fill === 'nan') data.fill(NaN);
    else if (fill === 'ones') data.fill(1);
    return data;
  };

  const initState = (manifest: ManifestEntry[]): State => {
    const state: State = {};
    for (const e of manifest) state[e.input_name] = tensor(e.dtype, filled(e.shape, e.dtype, e.fill), e.shape);
    return state;
  };

  const updateState = (state: State, result: Record<string, Tensor>, manifest: ManifestEntry[]) => {
    for (const e of manifest) state[e.input_name] = result[e.output_name]!;
  };

  const adapt = (source: VoiceRecord[string], e: ManifestEntry) => {
    const target = e.shape;
    const size = target.reduce((a, b) => a * b, 1);
    const cast = (src: ArrayLike<number | bigint>) =>
      e.dtype === 'int64'
        ? BigInt64Array.from(src as ArrayLike<bigint>, (v) => BigInt(v))
        : e.dtype === 'bool'
          ? Uint8Array.from(src as ArrayLike<number>, Number)
          : Float32Array.from(src as ArrayLike<number>, Number);
    if (source.shape.length === target.length && source.shape.every((d, i) => d === target[i])) return cast(source.data);
    if (source.data.length === size) return cast(source.data);
    const out = filled(target, e.dtype, e.fill);
    if (source.shape.length !== target.length) return out;
    // Copy the overlapping region (e.g. a shorter KV cache into a longer buffer).
    const strides: number[] = [];
    let stride = 1;
    for (let i = source.shape.length - 1; i >= 0; i--) {
      strides[i] = stride;
      stride *= source.shape[i]!;
    }
    const idx = new Array(source.shape.length).fill(0);
    const max = source.shape.map((d, i) => Math.min(d, target[i]!));
    if (max.some((m) => m === 0)) return out;
    for (;;) {
      let s = 0;
      let t = 0;
      let tStride = 1;
      for (let i = idx.length - 1; i >= 0; i--) {
        s += idx[i] * strides[i]!;
        t += idx[i] * tStride;
        tStride *= target[i]!;
      }
      (out as unknown as Array<number | bigint>)[t] =
        e.dtype === 'int64' ? BigInt(source.data[s] as bigint) : Number(source.data[s]);
      let dim = idx.length - 1;
      for (; dim >= 0; dim--) {
        idx[dim]++;
        if (idx[dim] < max[dim]!) break;
        idx[dim] = 0;
      }
      if (dim < 0) break;
    }
    return out;
  };

  const voiceStates = new Map<string, State>();
  const voiceState = (name: string): State => {
    const cached = voiceStates.get(name);
    if (cached) return cached;
    const record = voiceRecords[name];
    if (!record) throw new Error(`Unknown Pocket TTS voice "${name}". Available: ${Object.keys(voiceRecords).join(', ')}`);
    const grouped: Record<string, Record<string, VoiceRecord[string]>> = {};
    for (const [key, value] of Object.entries(record)) {
      const slash = key.indexOf('/');
      if (slash === -1) continue;
      (grouped[key.slice(0, slash)] ??= {})[key.slice(slash + 1)] = value;
    }
    const state = initState(bundle.flow_lm_state_manifest);
    for (const e of bundle.flow_lm_state_manifest) {
      const moduleState = grouped[e.module] ?? {};
      let source = moduleState[e.key];
      if (!source && e.key === 'step') {
        const step = moduleState.step
          ? BigInt(moduleState.step.data[0] as bigint)
          : moduleState.offset && !moduleState.end_offset
            ? BigInt(moduleState.offset.data[0] as bigint)
            : moduleState.current_end
              ? BigInt(moduleState.current_end.shape[0]!)
              : 0n;
        source = { data: BigInt64Array.from([step]), shape: [1], dtype: 'int64' };
      }
      if (!source) continue;
      state[e.input_name] = tensor(e.dtype, adapt(source, e), e.shape);
    }
    voiceStates.set(name, state);
    return state;
  };

  // ----- text preparation -----

  const prepare = (text: string) => {
    let prompt = text.trim().replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ');
    if (!prompt) return { text: '', framesAfterEos: 1 };
    if (bundle.remove_semicolons) prompt = prompt.replace(/;/g, ',');
    const words = prompt.split(/\s+/).filter(Boolean).length;
    let framesAfterEos = words <= 4 ? 3 : 1;
    if (bundle.model_recommended_frames_after_eos != null) framesAfterEos = Number(bundle.model_recommended_frames_after_eos);
    if (!/[A-ZÀ-Þ]/.test(prompt[0]!)) prompt = prompt[0]!.toUpperCase() + prompt.slice(1);
    if (/[0-9A-Za-zÀ-ÿ]/.test(prompt.at(-1)!)) prompt += '.';
    if (bundle.pad_with_spaces_for_short_inputs && words < 5) prompt = `        ${prompt}`;
    return { text: prompt, framesAfterEos };
  };

  const chunksOf = (text: string): { chunks: string[]; framesAfterEos: number } => {
    const prepared = prepare(text);
    if (!prepared.text) return { chunks: [], framesAfterEos: prepared.framesAfterEos };
    const sentences = (prepared.text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? []).map((s) => s.trim()).filter(Boolean);
    if (!sentences.length) return { chunks: [prepared.text], framesAfterEos: prepared.framesAfterEos };
    const chunks: string[] = [];
    let current = '';
    for (const sentence of sentences) {
      const ids: number[] = tokenizer.encodeIds(sentence);
      if (ids.length > maxTokenPerChunk) {
        if (current) chunks.push(current.trim());
        current = '';
        for (let i = 0; i < ids.length; i += maxTokenPerChunk) {
          const part = String(tokenizer.decodeIds(ids.slice(i, i + maxTokenPerChunk))).trim();
          if (part) chunks.push(part);
        }
        continue;
      }
      if (!current) current = sentence;
      else if (tokenizer.encodeIds(`${current} ${sentence}`).length > maxTokenPerChunk) {
        chunks.push(current.trim());
        current = sentence;
      } else current = `${current} ${sentence}`;
    }
    if (current) chunks.push(current.trim());
    return { chunks, framesAfterEos: prepared.framesAfterEos };
  };

  // ----- generation -----

  const generate = async (text: string, voice: string, signal?: AbortSignal): Promise<Float32Array> => {
    const { chunks, framesAfterEos } = chunksOf(text);
    const base = voiceState(voice);
    const emptySeq = tensor('float32', new Float32Array(0), [1, 0, latentDim]);
    const emptyTextEmb = tensor('float32', new Float32Array(0), [1, 0, conditioningDim]);
    const pieces: Float32Array[] = [];

    for (let c = 0; c < chunks.length; c++) {
      if (signal?.aborted) break;
      // Each text chunk starts from the clean voice-conditioned state.
      const flowState: State = { ...base };
      const mimiState = initState(bundle.mimi_state_manifest);

      const ids: number[] = tokenizer.encodeIds(chunks[c]!);
      const tokens = tensor('int64', BigInt64Array.from(ids.map((t) => BigInt(t))), [1, ids.length]);
      let textEmb = (await textConditioner.run({ token_ids: tokens }))[textConditioner.outputNames[0]!]!;
      if (textEmb.dims.length === 2) {
        textEmb = tensor('float32', new Float32Array(textEmb.data as Float32Array), [1, textEmb.dims[0]!, textEmb.dims[1]!]);
      }
      const cond = await flowLmMain.run({ sequence: emptySeq, text_embeddings: textEmb, ...flowState });
      updateState(flowState, cond, bundle.flow_lm_state_manifest);

      const latents: Float32Array[] = [];
      let current = tensor('float32', new Float32Array(latentDim).fill(NaN), [1, 1, latentDim]);
      let eosStep: number | null = null;
      for (let step = 0; step < MAX_FRAMES; step++) {
        if (signal?.aborted) break;
        const ar = await flowLmMain.run({ sequence: current, text_embeddings: emptyTextEmb, ...flowState });
        const eosLogit = Number((ar.eos_logit!.data as Float32Array)[0]);
        if (eosLogit > EOS_THRESHOLD && eosStep == null) eosStep = step;
        const stop = eosStep != null && step >= eosStep + framesAfterEos;

        // Sample noise, then one flow-matching step towards the next latent frame.
        const std = Math.sqrt(TEMPERATURE);
        const latent = new Float32Array(latentDim);
        for (let i = 0; i < latentDim; i++) {
          let u = 0;
          let v = 0;
          while (u === 0) u = Math.random();
          while (v === 0) v = Math.random();
          latent[i] = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) * std;
        }
        for (let k = 0; k < LSD_STEPS; k++) {
          const flow = await flowLmFlow.run({
            c: ar.conditioning!,
            s: st[k]!.s,
            t: st[k]!.t,
            x: tensor('float32', latent, [1, latentDim]),
          });
          const dir = flow.flow_dir!.data as Float32Array;
          for (let i = 0; i < latentDim; i++) latent[i]! += dir[i]! / LSD_STEPS;
        }
        latents.push(new Float32Array(latent));
        current = tensor('float32', latent, [1, 1, latentDim]);
        updateState(flowState, ar, bundle.flow_lm_state_manifest);
        if (stop) break;
      }
      if (!latents.length) continue;

      // Decode all frames of this chunk to audio.
      const all = new Float32Array(latents.length * latentDim);
      latents.forEach((l, i) => all.set(l, i * latentDim));
      const decoded = await mimiDecoder.run({ latent: tensor('float32', all, [1, latents.length, latentDim]), ...mimiState });
      pieces.push(new Float32Array(decoded[mimiDecoder.outputNames[0]!]!.data as Float32Array));
      if (c < chunks.length - 1) pieces.push(new Float32Array(Math.floor(CHUNK_GAP_SEC * sampleRate)));
    }

    const out = new Float32Array(pieces.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    for (const p of pieces) {
      out.set(p, offset);
      offset += p.length;
    }
    return out;
  };

  return {
    generate: async (text, { voice, signal }) => {
      const samples = await generate(text, voice, signal);
      return { toWav: () => floatWav(samples, sampleRate), sampling_rate: sampleRate };
    },
    listVoices: () => Object.keys(voiceRecords),
    dispose: async () => {
      await Promise.all([textConditioner, flowLmMain, flowLmFlow, mimiDecoder].map((s) => s.release()));
    },
  };
}

/** Downloads missing files into `dir` with overall progress; each file lands atomically. */
function downloader(baseUrl: string, language: string, dir: string, fetchImpl: typeof fetch) {
  mkdirSync(dir, { recursive: true });
  return {
    async ensure(files: string[], onProgress?: (percent: number) => void): Promise<void> {
      const missing = files.filter((f) => !existsSync(path.join(dir, f)));
      if (!missing.length) return;
      const sizes = await Promise.all(
        missing.map(async (f) => {
          try {
            const head = await fetchImpl(`${baseUrl}/${language}/${f}`, { method: 'HEAD' });
            return Number(head.headers.get('content-length')) || 0;
          } catch {
            return 0;
          }
        }),
      );
      const total = sizes.reduce((a, b) => a + b, 0);
      let done = 0;
      for (const f of missing) {
        const res = await fetchImpl(`${baseUrl}/${language}/${f}`);
        if (!res.ok || !res.body) throw new Error(`Could not download Pocket TTS file ${f} (HTTP ${res.status})`);
        const target = path.join(dir, f);
        const partial = `${target}.part`;
        const counter = new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            done += chunk.byteLength;
            if (total > 0) onProgress?.(Math.min(99, (done / total) * 100));
            controller.enqueue(chunk);
          },
        });
        try {
          await pipeline(Readable.fromWeb(res.body.pipeThrough(counter) as never), createWriteStream(partial));
          renameSync(partial, target);
        } catch (error) {
          rmSync(partial, { force: true });
          throw error;
        }
      }
    },
  };
}

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
}

/**
 * Names of the built-in voices, read from the downloaded bundle without
 * loading the model. Null until bundle.json has been downloaded.
 */
export function readPocketVoiceNames(cacheDir: string, language = POCKET_LANGUAGE): string[] | null {
  try {
    const bundle = JSON.parse(readFileSync(path.join(cacheDir, 'pocket', language, 'bundle.json'), 'utf8')) as BundleMetadata;
    return Array.isArray(bundle.predefined_voices) ? bundle.predefined_voices.map(String) : null;
  } catch {
    return null;
  }
}
