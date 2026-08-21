import express from 'express';
import { config } from './config.js';
import apiRouter from './api/router.js';

const app = express();

// ── Middleware ───────────────────────────────────────────────────────────────
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// ── Routes ───────────────────────────────────────────────────────────────────
app.use('/', apiRouter);

// ── 404 handler ──────────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// ── Global error handler ─────────────────────────────────────────────────────
app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    console.error('Unhandled error:', err);
    res.status(500).json({ error: 'Internal server error' });
  },
);

// ── Start ────────────────────────────────────────────────────────────────────
app.listen(config.PORT, () => {
  console.log(
    `🚀  Delphi server running on http://localhost:${config.PORT} [${config.NODE_ENV}]`,
  );
});

export default app;
