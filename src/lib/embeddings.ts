/**
 * Embedding utility — currently running in MOCK mode.
 *
 * Returns deterministic pseudo-random 1536-dim float vectors so the full
 * ingestion pipeline can be exercised locally without an OpenAI API key or
 * network access. The vector values are seeded from the text content so the
 * same input always produces the same output, making tests reproducible.
 *
 * To switch to real OpenAI embeddings, set USE_MOCK_EMBEDDINGS=false in .env
 * and ensure OPENAI_API_KEY is set.  The public API surface is identical so
 * no call-site changes are required.
 */

import OpenAI from 'openai';
import { config } from '../config.js';

// ── Constants ─────────────────────────────────────────────────────────────────

const EMBEDDING_DIMS = 1536;

/** Cap each batch at 100 inputs to stay within rate-limit headroom. */
const BATCH_SIZE = 100;

// ── Mock implementation ───────────────────────────────────────────────────────

/**
 * Simple 32-bit hash (xorshift) seeded from a string.
 * Gives us deterministic but varied floats without a dependency.
 */
function seededRandom(seed: string): () => number {
  // FNV-1a hash to get a 32-bit integer seed
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // xorshift32 PRNG
  let state = h >>> 0 || 1; // must not be 0
  return function () {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    // Map uint32 → [-1, 1] float
    return ((state >>> 0) / 0xffffffff) * 2 - 1;
  };
}

/** Generate a deterministic 1536-dim mock embedding for a text string. */
function mockEmbed(text: string): number[] {
  const rand = seededRandom(text);
  const vec: number[] = new Array(EMBEDDING_DIMS);
  // Build raw vector
  for (let i = 0; i < EMBEDDING_DIMS; i++) {
    vec[i] = rand();
  }
  // L2-normalise so the vector behaves like a real embedding (unit sphere)
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  return norm === 0 ? vec : vec.map((v) => v / norm);
}

// ── Real OpenAI implementation ────────────────────────────────────────────────

let _client: OpenAI | null = null;

function getClient(): OpenAI {
  if (!_client) {
    _client = new OpenAI({ apiKey: config.OPENAI_API_KEY });
  }
  return _client;
}

async function realEmbedTexts(texts: string[]): Promise<number[][]> {
  const client = getClient();
  const model = config.OPENAI_EMBEDDING_MODEL;
  const results: Array<{ index: number; embedding: number[] }> = [];

  for (let offset = 0; offset < texts.length; offset += BATCH_SIZE) {
    const batch = texts.slice(offset, offset + BATCH_SIZE);

    const response = await client.embeddings.create({
      model,
      input: batch,
      encoding_format: 'float',
    });

    for (const item of response.data) {
      results.push({ index: offset + item.index, embedding: item.embedding });
    }
  }

  results.sort((a, b) => a.index - b.index);
  return results.map((r) => r.embedding);
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Embed an array of text strings.
 *
 * In mock mode (default): returns deterministic L2-normalised 1536-dim float
 * vectors — no network call, no API key required.
 *
 * In real mode (`USE_MOCK_EMBEDDINGS=false`): calls OpenAI
 * `text-embedding-3-small` in batches of {@link BATCH_SIZE}.
 *
 * Both modes return vectors in the **same order** as the input array.
 *
 * @param texts - Non-empty array of strings to embed.
 * @returns     - Parallel array of 1536-dim embedding vectors.
 */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const useMock = config.USE_MOCK_EMBEDDINGS;

  if (useMock) {
    // Synchronous mock — wrap in Promise for a consistent async interface
    return Promise.resolve(texts.map(mockEmbed));
  }

  return realEmbedTexts(texts);
}
