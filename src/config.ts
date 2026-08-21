import 'dotenv/config';
import { z } from 'zod';

/**
 * Validated environment configuration.
 * Fails fast at startup if required variables are missing or malformed.
 */
const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),

  PORT: z.coerce.number().int().positive().default(3000),

  // ── Database ────────────────────────────────────────────────
  DATABASE_URL: z
    .string()
    .url()
    .startsWith('postgresql://', 'DATABASE_URL must be a postgresql:// connection string'),

  // ── OpenAI ──────────────────────────────────────────────────
  OPENAI_API_KEY: z.string().min(1, 'OPENAI_API_KEY is required'),
  OPENAI_EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),
  OPENAI_CHAT_MODEL: z.string().default('gpt-4o-mini'),
  // Set to "false" to use real OpenAI embeddings (requires a valid API key)
  USE_MOCK_EMBEDDINGS: z
    .string()
    .transform((v) => v.toLowerCase() !== 'false')
    .default('true'),

  // ── Redis — not required yet ─────────────────────────────────
  REDIS_URL: z.string().url().optional(),

  // ── Chunking defaults ────────────────────────────────────────
  // Max tokens per chunk (approximated as chars / 4)
  CHUNK_SIZE: z.coerce.number().int().positive().default(500),
  // Sliding-window overlap in tokens between adjacent chunks
  CHUNK_OVERLAP: z.coerce.number().int().min(0).default(50),

  // ── Retrieval defaults ───────────────────────────────────────
  RETRIEVAL_TOP_K: z.coerce.number().int().positive().default(20),
  RERANK_TOP_N: z.coerce.number().int().positive().default(5),

  // ── Cache defaults ───────────────────────────────────────────
  CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(300),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌  Invalid environment configuration:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const config = parsed.data;
