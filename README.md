# Delphi — AI-Powered Semantic Search & Knowledge Retrieval Engine

Delphi is a Retrieval-Augmented Generation (RAG) system that ingests heterogeneous data — documents, structured records, and (eventually) live streams from communication platforms — and turns it into a queryable knowledge base with context-aware, natural-language search.

It is designed as the "brain" layer behind **Argus**, a centralized notification aggregator, so that alerts and messages pulled from email, Discord, and Telegram can eventually be searched, summarized, and reasoned over semantically rather than just stored as raw logs.

---

## Why Delphi

Enterprises sit on huge volumes of unstructured and structured data — documents, emails, tickets, chat logs — and struggle to make it searchable in a way that returns *relevant* answers instead of keyword matches. Delphi is a small-scale exploration of that exact problem: ingest multiple data types, normalize them into a common vector representation, and serve semantically relevant, explainable results through an LLM-backed query layer.

---

## Core Functional Requirements

### 1. Multi-Dataset Ingestion
- Support ingestion from multiple heterogeneous sources into a unified pipeline:
  - Unstructured text: PDFs, plain documents, emails (subject/body), chat exports
  - Structured/semi-structured: JSON records, database rows, CSV exports
- Each source implements a common `Loader` interface (`load()`, `normalize()`, `chunk()`) so new data types can be plugged in without touching the retrieval core.
- Metadata tagging at ingestion time (source type, timestamp, sender/origin, document category) to support filtered and hybrid search later.

### 2. Effective, Relevant Search (Primary Goal)
- Convert normalized chunks into vector embeddings and store them in PostgreSQL with `pgvector`.
- Support hybrid retrieval: dense vector similarity + metadata/keyword filters (e.g., "only search emails from last week," "only search PDFs tagged 'contract'").
- Re-ranking step over top-k retrieved chunks before passing context to the LLM, to reduce noise and improve answer relevance.
- Return answers with source attribution (which document/chunk the answer was grounded in) — not just a raw generation.

### 3. Document Understanding & Classification
- Lightweight document classification/tagging layer (e.g., "invoice," "chat log," "report") applied during ingestion — mirrors real-world document classification and metadata tagging workflows.
- Feature extraction step (basic NLP: entities, keywords, language detection) stored alongside embeddings to enrich retrieval filters.

### 4. Agentic Query Layer
- A lightweight agent orchestration layer that can decide, per query:
  - Whether to do a direct retrieval + generation pass, or
  - Break the query into sub-questions across multiple datasets and merge results (multi-agent / multi-step reasoning)
- Built to be framework-agnostic at the core (simple planner/executor pattern) so it can later integrate with a proper agentic framework (LangGraph / CrewAI / custom).

### 5. API-First Design
- REST API endpoints (`/ingest`, `/query`, `/sources`, `/health`) so Delphi can be consumed as a service by other systems — including Argus.
- Async ingestion endpoint for event-driven data (mirrors the async ingestion work already done in Delphi's current architecture).

### 6. Security & Data Handling (forward-looking, for Argus integration)
- Ingestion layer designed to accept **configurable granularity** per source — e.g., for email: sender + subject only, vs. full body — so sensitive data exposure is a deliberate, per-source config decision rather than default full-capture.
- No raw credentials or message content persisted outside the vector store; ingestion workers (Gmail/Discord/Telegram) are treated as untrusted input producers that only emit normalized, pre-filtered events to Delphi.

---

## Architecture

```
                ┌─────────────────────────────────────────┐
                │              Data Sources                │
                │  PDFs / Docs   Structured DB   (Future:   │
                │                                Argus feed)│
                └───────────────┬───────────────────────────┘
                                │
                     ┌──────────▼───────────┐
                     │   Ingestion Layer     │
                     │  Loader → Normalize   │
                     │  → Chunk → Tag/Classify│
                     └──────────┬───────────┘
                                │
                     ┌──────────▼───────────┐
                     │   Embedding Service    │
                     │  (OpenAI embeddings)   │
                     └──────────┬───────────┘
                                │
                     ┌──────────▼───────────┐
                     │  PostgreSQL + pgvector │
                     │  (vectors + metadata)  │
                     └──────────┬───────────┘
                                │
                     ┌──────────▼───────────┐
                     │   Retrieval + Rerank   │
                     └──────────┬───────────┘
                                │
                     ┌──────────▼───────────┐
                     │   Agentic Query Layer  │
                     │  (planner / executor)  │
                     └──────────┬───────────┘
                                │
                     ┌──────────▼───────────┐
                     │      REST API          │
                     │  /ingest  /query        │
                     └────────────────────────┘
```

---

## Tech Stack

| Layer | Technology |
|---|---|
| Language | TypeScript / Node.js |
| Vector Store | PostgreSQL + pgvector |
| ORM / Migrations | Drizzle ORM |
| Embeddings / LLM | OpenAI API |
| Caching | Redis |
| Containerization | Docker |
| API | REST (Express) |

---

## Roadmap

- [x] Core RAG microservice: ingestion → embedding → pgvector storage
- [x] Async event ingestion endpoint
- [ ] Multi-source loader interface (PDF, structured DB, email stub)
- [ ] Metadata tagging + classification pass on ingestion
- [ ] Hybrid retrieval (vector + metadata filters) and re-ranking
- [ ] Agentic planner/executor for multi-step queries
- [ ] Integration point for Argus (Gmail / Discord / Telegram ingestion workers)
- [ ] Configurable per-source data granularity for privacy-sensitive sources (email)

---

## Getting Started

```bash
# Clone and install
git clone <repo-url>
cd delphi
npm install

# Environment
cp .env.example .env
# set DATABASE_URL, OPENAI_API_KEY, REDIS_URL

# Run migrations
npm run db:migrate

# Start the service
npm run dev
```

### Example: Ingest a document
```bash
curl -X POST http://localhost:3000/ingest \
  -H "Content-Type: application/json" \
  -d '{"source": "pdf", "path": "./docs/sample.pdf", "tags": ["report"]}'
```

### Example: Query
```bash
curl -X POST http://localhost:3000/query \
  -H "Content-Type: application/json" \
  -d '{"query": "What were the key findings in the Q1 report?"}'
```

---

## Relation to Argus

Delphi is built so that once Argus's ingestion workers (Gmail, Discord, Telegram) are implemented, they can push normalized events into Delphi's `/ingest` endpoint the same way any other source does — making notifications semantically searchable ("show me anything related to the deployment issue from last week across email and Discord") instead of just chronologically listed.

---

## License

MIT
