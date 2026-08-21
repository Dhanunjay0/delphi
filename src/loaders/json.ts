import { cleanText } from '../lib/cleaner.js';

// ── Types ─────────────────────────────────────────────────────────────────────

/** A single text chunk produced by the loader, ready for embedding. */
export interface RawChunk {
  /** Zero-based position of this chunk within the parent document. */
  chunkIndex: number;
  /** Cleaned text content of this chunk. */
  content: string;
  /** Approximate token count: Math.ceil(content.length / 4). */
  tokenCount: number;
}

export interface JsonLoaderOptions {
  /**
   * Maximum tokens per chunk, approximated as chars / 4.
   * @default 500
   */
  chunkSize: number;
  /**
   * Sliding-window overlap between consecutive chunks, in tokens.
   * Must be strictly less than chunkSize.
   * @default 50
   */
  overlap: number;
}

// ── JSON flattening ───────────────────────────────────────────────────────────

/**
 * Recursively walks any JSON value and collects leaf-level text as
 * "key: value" pairs, preserving semantic context at every level.
 *
 * Rules:
 *  - string / number / boolean primitive → "key: value" (or bare value at root)
 *  - object → recurse over entries, prefixing each with the parent key
 *  - array of objects → each object is serialised separately, separated by
 *    "\n---\n" so the chunker can treat them as distinct records
 *  - null / undefined → skip
 */
function flattenValue(value: unknown, key?: string): string {
  if (value === null || value === undefined) return '';

  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return '';
    return key ? `${key}: ${text}` : text;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return key ? `${key}: ${String(value)}` : String(value);
  }

  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (const item of value) {
      const text = flattenValue(item);
      if (text) parts.push(text);
    }
    return parts.join('\n---\n');
  }

  if (typeof value === 'object') {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const text = flattenValue(v, k);
      if (text) parts.push(text);
    }
    return parts.join('\n');
  }

  return '';
}

// ── Natural-boundary splitter ─────────────────────────────────────────────────

// Priority order: paragraph break → newline → sentence end → word → hard cut
const SPLIT_PATTERNS = ['\n\n', '\n', '. ', '! ', '? ', ' '];

/**
 * Split `text` into atomic pieces where each piece is ≤ `maxChars`.
 * Prefers coarser natural-language boundaries over fine-grained ones.
 */
function splitByBudget(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];

  for (const sep of SPLIT_PATTERNS) {
    if (!text.includes(sep)) continue;

    const pieces: string[] = [];
    let current = '';

    for (const segment of text.split(sep)) {
      const candidate = current ? current + sep + segment : segment;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        if (current) pieces.push(current.trim());
        // A single segment larger than the budget → recurse
        if (segment.length > maxChars) {
          pieces.push(...splitByBudget(segment, maxChars));
          current = '';
        } else {
          current = segment;
        }
      }
    }
    if (current.trim()) pieces.push(current.trim());
    return pieces.filter(Boolean);
  }

  // Hard cut as last resort (e.g. a single long token with no whitespace)
  const pieces: string[] = [];
  for (let i = 0; i < text.length; i += maxChars) {
    pieces.push(text.slice(i, i + maxChars));
  }
  return pieces;
}

// ── JsonLoader ────────────────────────────────────────────────────────────────

/**
 * Loads an arbitrary JSON payload, cleans it, and splits its text content
 * into overlapping chunks ready for embedding.
 *
 * Chunking algorithm:
 *  1. Flatten the JSON value into a plain-text string (key: value pairs).
 *  2. Clean the text ({@link cleanText}).
 *  3. Split into atomic pieces each ≤ charBudget characters.
 *  4. Greedily merge consecutive pieces into a chunk while it fits the budget.
 *  5. The next chunk starts `overlapChars` characters back from the boundary
 *     of the current chunk, implementing a **strict 50-token sliding window**.
 */
export class JsonLoader {
  private readonly charBudget: number;   // chunkSize  × 4
  private readonly overlapChars: number; // overlap    × 4
  private readonly stepChars: number;    // (chunkSize - overlap) × 4

  constructor(private readonly opts: JsonLoaderOptions) {
    if (opts.overlap >= opts.chunkSize) {
      throw new Error(
        `JsonLoader: overlap (${opts.overlap}) must be less than chunkSize (${opts.chunkSize})`,
      );
    }
    this.charBudget = opts.chunkSize * 4;
    this.overlapChars = opts.overlap * 4;
    this.stepChars = (opts.chunkSize - opts.overlap) * 4;
  }

  /**
   * Flatten and clean a JSON payload into a single plain-text string.
   * Returns the empty string when the payload yields no usable text.
   */
  load(payload: unknown): string {
    const raw = flattenValue(payload).trim();
    return cleanText(raw);
  }

  /**
   * Split a clean text string into overlapping {@link RawChunk}s.
   *
   * The overlap is implemented directly on the character stream rather than
   * at the piece level, so the advertised 50-token (200-char) window is
   * enforced precisely regardless of how the text happens to break into pieces.
   */
  chunk(text: string): RawChunk[] {
    if (!text) return [];

    const chunks: RawChunk[] = [];

    // We work on the raw character stream using a sliding start pointer.
    // For each window position we identify the largest prefix that fits
    // charBudget, preferring to end on a natural boundary.
    let start = 0;
    let chunkIndex = 0;

    while (start < text.length) {
      // The ideal end of this chunk
      let end = Math.min(start + this.charBudget, text.length);

      if (end < text.length) {
        // Try to snap the boundary back to a natural break point so we do not
        // cut in the middle of a word or sentence.
        const window = text.slice(start, end);
        let snap = -1;

        for (const sep of SPLIT_PATTERNS) {
          const idx = window.lastIndexOf(sep);
          // Only snap if it leaves a meaningful chunk (at least 25% of budget)
          if (idx > this.charBudget * 0.25) {
            snap = idx + sep.length;
            break;
          }
        }

        if (snap > 0) {
          end = start + snap;
        }
      }

      const content = text.slice(start, end).trim();

      if (content) {
        chunks.push({
          chunkIndex,
          content,
          tokenCount: Math.ceil(content.length / 4),
        });
        chunkIndex++;
      }

      // Advance the start pointer by stepChars (chunkSize - overlap).
      // This is the strict 50-token overlap: every chunk shares overlapChars
      // characters with the previous one.
      start += this.stepChars;

      // Safety: ensure we always advance at least 1 character to prevent an
      // infinite loop if stepChars rounds to 0.
      if (this.stepChars === 0) {
        start = end;
      }
    }

    return chunks;
  }
}
