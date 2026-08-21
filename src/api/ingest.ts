import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { documents, documentChunks } from '../db/schema.js';
import { embedTexts } from '../lib/embeddings.js';
import { JsonLoader } from '../loaders/json.js';
import { config } from '../config.js';

const router = Router();

// ── Request schema ────────────────────────────────────────────────────────────

const IngestBodySchema = z.object({
  /** Human-readable title for the document. */
  title: z.string().min(1, 'title must not be empty'),

  /**
   * Which data source produced this payload.
   * Defaults to "json". Future loaders (pdf, email, csv…) will use their
   * own source_type values to enable filtered retrieval.
   */
  source_type: z
    .enum(['json', 'pdf', 'csv', 'email', 'chat', 'plain_text'])
    .default('json'),

  /** Optional URI / path / URL the payload was sourced from. */
  source_uri: z.string().url().optional(),

  /** Free-form tags for metadata-filtered retrieval. */
  tags: z.array(z.string()).default([]),

  /**
   * The JSON content to ingest — accepts any shape.
   * Nested objects are flattened to "key: value" text lines;
   * arrays of objects are separated by "---" dividers.
   */
  payload: z.unknown(),
});

type IngestBody = z.infer<typeof IngestBodySchema>;

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Duck-type guard for embedding errors that carry an HTTP status code.
 * Works for OpenAI APIError without requiring the openai package at this layer.
 */
function isEmbeddingError(err: unknown): err is { status: number; message: string } {
  return (
    typeof err === 'object' &&
    err !== null &&
    'status' in err &&
    typeof (err as Record<string, unknown>).status === 'number' &&
    'message' in err &&
    typeof (err as Record<string, unknown>).message === 'string'
  );
}

// ── Route ─────────────────────────────────────────────────────────────────────

/**
 * POST /ingest
 *
 * Full ingestion pipeline:
 *   1. Validate request body with Zod
 *   2. Flatten JSON payload → clean text → split into chunks (50-token overlap)
 *   3. Generate embeddings for each chunk (mock or real, per USE_MOCK_EMBEDDINGS)
 *   4. Persist document + all chunks in a single Drizzle transaction
 *   5. Return 201 with document ID, chunk count, and embedding mode
 *
 * Error responses:
 *   400 — validation failure or empty payload
 *   502 — embedding service unavailable (real-mode only)
 *   500 — unexpected database or runtime error
 */
router.post('/', async (req: Request, res: Response): Promise<void> => {
  // ── 1. Validate ────────────────────────────────────────────────────────────
  const parsed = IngestBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Validation error',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const body: IngestBody = parsed.data;

  // ── 2. Load → clean → chunk ────────────────────────────────────────────────
  const loader = new JsonLoader({
    chunkSize: config.CHUNK_SIZE,     // default: 500 tokens
    overlap: config.CHUNK_OVERLAP,    // default: 50 tokens (strict sliding window)
  });

  // load() internally flattens the JSON then applies cleanText()
  const cleanedText = loader.load(body.payload);
  if (!cleanedText) {
    res.status(400).json({
      error: 'payload produced no extractable text',
    });
    return;
  }

  const rawChunks = loader.chunk(cleanedText);
  if (rawChunks.length === 0) {
    res.status(400).json({
      error: 'payload produced no extractable text',
    });
    return;
  }

  // ── 3. Embed ───────────────────────────────────────────────────────────────
  let embeddings: number[][];
  try {
    embeddings = await embedTexts(rawChunks.map((c) => c.content));
  } catch (err) {
    if (isEmbeddingError(err)) {
      const message = err.message;
      console.error('Embedding error:', message);
      res.status(502).json({
        error: 'Embedding service unavailable',
        message,
      });
      return;
    }
    throw err;
  }

  // ── 4. Persist in a single transaction ────────────────────────────────────
  let documentId: string;
  try {
    documentId = await db.transaction(async (tx) => {
      // Insert the parent document row
      const [doc] = await tx
        .insert(documents)
        .values({
          title: body.title,
          source_type: body.source_type,
          source_uri: body.source_uri ?? null,
          tags: body.tags,
        })
        .returning({ id: documents.id });

      // Bulk-insert all chunks in a single statement
      await tx.insert(documentChunks).values(
        rawChunks.map((chunk, i) => ({
          document_id: doc.id,
          chunk_index: chunk.chunkIndex,
          content: chunk.content,
          token_count: chunk.tokenCount,
          embedding: embeddings[i],
          metadata: {},
        })),
      );

      return doc.id;
    });
  } catch (err) {
    console.error('Database error during ingest transaction:', err);
    res.status(500).json({ error: 'Internal server error' });
    return;
  }

  // ── 5. Respond ─────────────────────────────────────────────────────────────
  res.status(201).json({
    documentId,
    chunkCount: rawChunks.length,
    model: config.OPENAI_EMBEDDING_MODEL,
    mock: config.USE_MOCK_EMBEDDINGS,
  });
});

export default router;
