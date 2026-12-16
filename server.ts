import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { getDb } from './server/db/database.ts';
import { recoverStaleExecutions } from './server/ai/executionEngine.ts';
import { apiRouter } from './server/routes/apiRouter.ts';

async function startServer() {
  // Initialize SQLite database, run migrations & foreign_key_check, and recover stale executions
  getDb();
  recoverStaleExecutions(false);

  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '2mb' }));

  // Mount API routes
  app.use('/api', apiRouter);

  // Health probe for local / runtime diagnostics
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'kynova-ai-office' });
  });

  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KYNOVA AI OFFICE server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start KYNOVA AI OFFICE server:', err);
  process.exit(1);
});
