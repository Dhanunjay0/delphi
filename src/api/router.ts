import { Router, type Request, type Response } from 'express';
import { pool } from '../db/index.js';
import ingestRouter from './ingest.js';

const router = Router();

/**
 * GET /health
 *
 * Lightweight liveness + readiness probe.
 * Checks that the process is running AND that the database is reachable.
 *
 * Returns 200 when healthy, 503 when the DB is unreachable.
 */
router.get('/health', async (_req: Request, res: Response) => {
  // Quick DB reachability check — uses a pooled connection, not a full query
  let dbStatus: 'ok' | 'unreachable' = 'ok';

  try {
    const client = await pool.connect();
    await client.query('SELECT 1');
    client.release();
  } catch {
    dbStatus = 'unreachable';
  }

  const healthy = dbStatus === 'ok';

  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    services: {
      database: dbStatus,
    },
  });
});

// ── Sub-routers ──────────────────────────────────────────────────────────────
router.use('/ingest', ingestRouter);

export default router;
