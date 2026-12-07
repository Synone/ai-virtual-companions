/**
 * Splits streaming text into speakable sentences as soon as each one is
 * complete, so the character can start talking before the reply is finished.
 */
const ABBREVIATIONS = new Set(['mr', 'mrs', 'ms', 'dr', 'prof', 'st', 'vs', 'etc', 'e.g', 'i.e', 'approx']);
/**
 * Whole sentences are spoken as one piece: splitting at commas makes each piece
 * end on a falling "finished" tone and sounds robotic. Only very long sentences
 * are split, and only the first one a little earlier, so speech starts sooner.
 */
const MAX_CHUNK = 240;
const FIRST_CHUNK = 140;

export class SentenceSplitter {
  private buffer = '';
  private emitted = 0;

  /** Adds streamed text; returns any sentences that are now complete. */
  push(text: string): string[] {
    this.buffer += text;
    const out: string[] = [];
    for (;;) {
      const end = this.findBoundary();
      if (end === -1) break;
      const sentence = this.buffer.slice(0, end).trim();
      this.buffer = this.buffer.slice(end);
      if (sentence) out.push(sentence);
    }
    // Long sentences: break at a comma so speech starts (or continues) sooner.
    const limit = this.emitted + out.length === 0 ? FIRST_CHUNK : MAX_CHUNK;
    while (this.buffer.length > limit) {
      const cut = Math.max(this.buffer.lastIndexOf(', ', limit), this.buffer.lastIndexOf(' — ', limit), this.buffer.lastIndexOf('; ', limit));
      if (cut <= 20) break;
      out.push(this.buffer.slice(0, cut + 1).trim());
      this.buffer = this.buffer.slice(cut + 1);
    }
    this.emitted += out.length;
    return out;
  }

  /** Returns whatever is left once the reply has finished. */
  flush(): string | null {
    const rest = this.buffer.trim();
    this.buffer = '';
    return rest || null;
  }

  private findBoundary(): number {
    const re = /([.!?…]+)(["')\]]*)(\s+)|\n+/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(this.buffer))) {
      if (match[0].startsWith('\n')) return match.index + match[0].length;
      const before = this.buffer.slice(0, match.index);
      const lastWord = before.split(/\s+/).at(-1)?.toLowerCase() ?? '';
      if (match[1] === '.' && (ABBREVIATIONS.has(lastWord) || /^\d+$/.test(lastWord))) continue;
      return match.index + match[0].length;
    }
    return -1;
  }
}

/** Splits a finished text into sentences (used for "replay"). */
export function splitSentences(text: string): string[] {
  const splitter = new SentenceSplitter();
  const out = splitter.push(`${text} `);
  const rest = splitter.flush();
  return rest ? [...out, rest] : out;
}
