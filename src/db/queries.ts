import { eq, inArray, sql, desc } from 'drizzle-orm';
import { db } from './index.js';
import { documents, documentChunks } from './schema.js';
import type { Document, DocumentChunk } from './schema.js';

// ── Return types ──────────────────────────────────────────────────────────────

/**
 * A chunk row joined with its parent document's metadata.
 * Returned by all retrieval functions in this module.
 */
export interface ChunkWithDocument {
  // ── Chunk fields ──
  chunkId: string;
  chunkIndex: number;
  content: string;
  tokenCount: number | null;
  embedding: number[] | null;
  chunkMetadata: Record<string, unknown>;
  chunkCreatedAt: Date;

  // ── Parent document fields ──
  documentId: string;
  title: string;
  sourceType: string;
  sourceUri: string | null;
  tags: string[];
  language: string | null;
  documentCreatedAt: Date;
  documentUpdatedAt: Date;
}

// ── Internal mapper ───────────────────────────────────────────────────────────

/**
 * Drizzle's .select().from(A).innerJoin(B) returns rows shaped as:
 *   { [tableNameA]: rowA, [tableNameB]: rowB }
 * The keys are the literal Drizzle table name strings.
 */
type JoinRow = {
  documents: Document;
  document_chunks: DocumentChunk;
};

function mapRow(row: JoinRow): ChunkWithDocument {
  const { document_chunks: chunk, documents: document } = row;
  return {
    // Chunk
    chunkId: chunk.id,
    chunkIndex: chunk.chunk_index,
    content: chunk.content,
    tokenCount: chunk.token_count,
    embedding: chunk.embedding,
    chunkMetadata: chunk.metadata as Record<string, unknown>,
    chunkCreatedAt: chunk.created_at,

    // Document
    documentId: document.id,
    title: document.title,
    sourceType: document.source_type,
    sourceUri: document.source_uri,
    tags: document.tags,
    language: document.language,
    documentCreatedAt: document.created_at,
    documentUpdatedAt: document.updated_at,
  };
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Fetch all chunks for a specific document, joined with the document's
 * metadata. Chunks are returned ordered by `chunk_index` ascending.
 *
 * Uses an INNER JOIN between `document_chunks` and `documents`.
 *
 * @param documentId - UUID of the parent document.
 * @returns Ordered array of chunks with parent document metadata attached.
 */
export async function getChunksByDocumentId(
  documentId: string,
): Promise<ChunkWithDocument[]> {
  const rows = await db
    .select()
    .from(documentChunks)
    .innerJoin(documents, eq(documentChunks.document_id, documents.id))
    .where(eq(documentChunks.document_id, documentId))
    .orderBy(documentChunks.chunk_index);

  return rows.map(mapRow);
}

/**
 * Fetch the N most recently ingested documents together with all their chunks.
 *
 * Uses an INNER JOIN to guarantee that only documents with at least one chunk
 * are returned (documents with zero chunks are silently excluded).
 *
 * @param limit - Maximum number of documents to return. Defaults to 10.
 * @returns Array of chunks (multiple per document) ordered by document
 *          creation time descending, then chunk_index ascending.
 */
export async function getRecentDocumentsWithChunks(
  limit = 10,
): Promise<ChunkWithDocument[]> {
  // Step 1: Get the N most recent document IDs
  const recentDocs = await db
    .select({ id: documents.id })
    .from(documents)
    .innerJoin(documentChunks, eq(documents.id, documentChunks.document_id))
    .orderBy(desc(documents.created_at))
    .limit(limit)
    .groupBy(documents.id, documents.created_at);

  if (recentDocs.length === 0) return [];

  const docIds = recentDocs.map((d) => d.id);

  // Step 2: Fetch all chunks for those documents in one query with INNER JOIN
  const rows = await db
    .select()
    .from(documentChunks)
    .innerJoin(documents, eq(documentChunks.document_id, documents.id))
    .where(inArray(documentChunks.document_id, docIds))
    .orderBy(desc(documents.created_at), documentChunks.chunk_index);

  return rows.map(mapRow);
}

/**
 * Fetch chunks whose content contains `searchTerm` (case-insensitive
 * substring match), joined with parent document metadata.
 *
 * This is a keyword search used for debugging and testing. It will be
 * replaced by vector similarity search in the retrieval step.
 *
 * @param searchTerm - Substring to search for in chunk content.
 * @param limit      - Maximum number of chunks to return. Defaults to 20.
 */
export async function searchChunksByKeyword(
  searchTerm: string,
  limit = 20,
): Promise<ChunkWithDocument[]> {
  const rows = await db
    .select()
    .from(documentChunks)
    .innerJoin(documents, eq(documentChunks.document_id, documents.id))
    .where(
      sql`lower(${documentChunks.content}) like ${'%' + searchTerm.toLowerCase() + '%'}`,
    )
    .orderBy(desc(documents.created_at), documentChunks.chunk_index)
    .limit(limit);

  return rows.map(mapRow);
}

/**
 * Count total documents and chunks currently stored.
 * Useful for health dashboards and sanity checks.
 */
export async function getStorageSummary(): Promise<{
  documentCount: number;
  chunkCount: number;
}> {
  const [docResult, chunkResult] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(documents),
    db.select({ count: sql<number>`count(*)::int` }).from(documentChunks),
  ]);

  return {
    documentCount: docResult[0]?.count ?? 0,
    chunkCount: chunkResult[0]?.count ?? 0,
  };
}
