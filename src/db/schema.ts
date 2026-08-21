import {
  pgTable,
  uuid,
  text,
  integer,
  jsonb,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { customType } from 'drizzle-orm/pg-core';

// ─── pgvector custom column type ────────────────────────────────────────────
// Drizzle does not ship a first-party pgvector type yet, so we define it via
// customType.  The `data` type is number[] (JS representation); the DB type
// is vector(dims).

const vector = (name: string, dims: number) =>
  customType<{ data: number[]; driverData: string }>({
    dataType() {
      return `vector(${dims})`;
    },
    toDriver(value: number[]): string {
      return `[${value.join(',')}]`;
    },
    fromDriver(value: string): number[] {
      return value
        .replace(/^\[/, '')
        .replace(/\]$/, '')
        .split(',')
        .map(Number);
    },
  })(name);

// ─── documents ───────────────────────────────────────────────────────────────
// One row per ingested source document (or event / record).
// Metadata lives here; the actual chunked text lives in document_chunks.

export const documents = pgTable(
  'documents',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),

    title: text('title').notNull(),

    // The loader type that produced this document
    source_type: text('source_type', {
      enum: ['pdf', 'json', 'csv', 'email', 'chat', 'plain_text'],
    }).notNull(),

    // Optional: URI / path / URL the document was read from
    source_uri: text('source_uri'),

    // Free-form tags applied at ingestion time (e.g. ["contract", "Q1"])
    tags: text('tags').array().default(sql`ARRAY[]::text[]`).notNull(),

    // ISO 639-1 language code, filled by NLP pass in a later step
    language: text('language'),

    created_at: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),

    updated_at: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Lookup by source type (e.g. "show me all PDFs")
    index('idx_documents_source_type').on(t.source_type),
    // GIN index for tag array containment queries (@>, &&)
    index('idx_documents_tags').using('gin', t.tags),
  ],
);

// ─── document_chunks ─────────────────────────────────────────────────────────
// One row per chunk produced by the chunking step.
// Each chunk stores its raw text AND its 1536-dim OpenAI embedding.

export const documentChunks = pgTable(
  'document_chunks',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),

    document_id: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),

    // Position of this chunk within the parent document (0-indexed)
    chunk_index: integer('chunk_index').notNull(),

    // The raw text content of this chunk
    content: text('content').notNull(),

    // Approximate token count, populated during chunking
    token_count: integer('token_count'),

    // 1536-dimensional embedding vector from text-embedding-3-small.
    // NULL until the embedding step runs (allows deferred embedding).
    embedding: vector('embedding', 1536),

    // Extensible per-chunk metadata (entities, keywords, sender, etc.)
    // Added by enrichment passes in later steps — no schema migration needed.
    metadata: jsonb('metadata').default({}).notNull(),

    created_at: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Fast lookup of all chunks belonging to a document
    index('idx_document_chunks_document_id').on(t.document_id),
    // ── Vector index (HNSW) will be added in the retrieval step ──────────────
    // We intentionally omit it here because:
    //   1. HNSW requires data to be present to tune ef_construction / m.
    //   2. It cannot be created on a column with NULL values without care.
    // See: https://github.com/pgvector/pgvector#indexing
  ],
);

// ─── TypeScript inference helpers ────────────────────────────────────────────
export type Document = typeof documents.$inferSelect;
export type NewDocument = typeof documents.$inferInsert;

export type DocumentChunk = typeof documentChunks.$inferSelect;
export type NewDocumentChunk = typeof documentChunks.$inferInsert;
