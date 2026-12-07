/**
 * Plays a character's speech sentence by sentence. Each sentence is requested
 * from the local voice engine as soon as it's known (so the next one is ready
 * while the current one plays), but playback is always in order.
 *
 * It also measures loudness while playing, which drives the 2D portrait's
 * mouth (and later the 3D model's lip sync).
 */
export interface VoicePlayerEvents {
  onSpeakingChange?: (speaking: boolean) => void;
  /** 0..1, about 60 times a second while speaking. */
  onLevel?: (level: number) => void;
  onError?: (message: string) => void;
}

interface Pending {
  controller: AbortController;
  audio: Promise<AudioBuffer | null>;
}

export class VoicePlayer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private queue: Pending[] = [];
  private current: AudioBufferSourceNode | null = null;
  private pumping = false;
  private generation = 0;
  private raf = 0;
  private reportedError = false;

  constructor(private readonly events: VoicePlayerEvents = {}) {}

  /** Call from a click or key handler: browsers only allow audio after a user action. */
  unlock(): void {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  get speaking(): boolean {
    return this.pumping;
  }

  /** Queues one sentence. */
  say(text: string, voice: string, speed = 1): void {
    if (!this.ctx) this.unlock();
    const controller = new AbortController();
    const generation = this.generation;
    const audio = fetch('/api/voice/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voice, speed }),
      signal: controller.signal,
    })
      .then(async (res) => {
        if (res.status === 204) return null;
        if (!res.ok) {
          const message = (await res.json().catch(() => null))?.error ?? `Voice error ${res.status}`;
          throw new Error(message);
        }
        const data = await res.arrayBuffer();
        if (generation !== this.generation || !this.ctx) return null;
        return this.ctx.decodeAudioData(data);
      })
      .catch((error: Error) => {
        if (error.name !== 'AbortError' && !this.reportedError) {
          this.reportedError = true;
          this.events.onError?.(error.message);
        }
        return null;
      });
    this.queue.push({ controller, audio });
    void this.pump();
  }

  /** Stops speaking immediately and drops everything queued (used for interruptions). */
  stop(): void {
    this.generation++;
    for (const p of this.queue) p.controller.abort();
    this.queue = [];
    try {
      this.current?.stop();
    } catch {
      /* already stopped */
    }
    this.current = null;
  }

  /** Allow a new error message after the user changes something (e.g. turns voice back on). */
  resetErrors(): void {
    this.reportedError = false;
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    this.events.onSpeakingChange?.(true);
    this.startMeter();
    const generation = this.generation;
    try {
      while (this.queue.length > 0 && generation === this.generation) {
        const next = this.queue.shift()!;
        const buffer = await next.audio;
        if (!buffer || generation !== this.generation || !this.ctx || !this.analyser) continue;
        await new Promise<void>((resolve) => {
          const source = this.ctx!.createBufferSource();
          source.buffer = buffer;
          source.connect(this.analyser!);
          source.onended = () => resolve();
          this.current = source;
          source.start();
        });
        this.current = null;
      }
    } finally {
      this.pumping = false;
      this.stopMeter();
      this.events.onSpeakingChange?.(false);
      // Something was queued after a stop() while we were finishing: keep going.
      if (this.queue.length > 0) void this.pump();
    }
  }

  private startMeter() {
    if (!this.analyser || !this.events.onLevel) return;
    const data = new Uint8Array(this.analyser.fftSize);
    const tick = () => {
      this.analyser!.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += ((v - 128) / 128) ** 2;
      const rms = Math.sqrt(sum / data.length);
      this.events.onLevel!(Math.min(1, rms * 4));
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private stopMeter() {
    cancelAnimationFrame(this.raf);
    this.events.onLevel?.(0);
  }
}
