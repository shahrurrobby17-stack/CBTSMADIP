import 'dotenv/config';
import fs from 'fs';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import storageHandler from './api/storage.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getAncestorPids(): Set<number> {
  const ancestors = new Set<number>();
  let current = process.pid;
  while (current > 1 && !ancestors.has(current)) {
    ancestors.add(current);
    try {
      const stat = fs.readFileSync(`/proc/${current}/stat`, 'utf-8');
      const afterComm = stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/);
      const ppid = Number(afterComm[1]);
      if (!Number.isInteger(ppid) || ppid <= 1) break;
      current = ppid;
    } catch {
      break;
    }
  }
  return ancestors;
}

function killOrphanedServerProcesses() {
  try {
    const protectedPids = getAncestorPids();
    const entries = fs.readdirSync('/proc');
    for (const entry of entries) {
      const pid = Number(entry);
      if (!Number.isInteger(pid) || pid <= 1 || protectedPids.has(pid)) {
        continue;
      }
      try {
        const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf-8');
        if (cmdline.includes('server.ts')) {
          process.kill(pid, 'SIGKILL');
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

function resolvePort(): number {
  const portArgIndex = process.argv.indexOf('--port');
  if (portArgIndex !== -1) {
    const cliPort = Number(process.argv[portArgIndex + 1]);
    if (Number.isInteger(cliPort) && cliPort > 0) {
      return cliPort;
    }
  }
  const envPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  const defaultAppPort = Number(process.env.DEFAULT_APP_PORT) || 3000;
  if (
    Number.isInteger(envPort) &&
    envPort > 0 &&
    (!Number.isInteger(nginxPort) || envPort !== nginxPort)
  ) {
    return envPort;
  }
  return defaultAppPort;
}

function resolveDistPath(): string {
  const cwdDist = path.join(process.cwd(), 'dist');
  if (fs.existsSync(path.join(cwdDist, 'index.html'))) {
    return cwdDist;
  }
  return path.resolve(__dirname, 'dist');
}

async function startServer() {
  const app = express();
  const server = http.createServer(app);
  const PORT = resolvePort();
  const distPath = resolveDistPath();
  const hasDistIndex = fs.existsSync(path.join(distPath, 'index.html'));

  const isRunningUnderTsx = process.execArgv.some((arg) => arg.includes('tsx'));
  const isExplicitProd =
    process.env.NODE_ENV === 'production' ||
    process.env.npm_lifecycle_event === 'start';
  const isExplicitDev =
    process.env.NODE_ENV === 'development' ||
    process.env.npm_lifecycle_event === 'dev';

  const useViteDevMiddleware =
    !isExplicitProd && (isExplicitDev || isRunningUnderTsx || !hasDistIndex);

  app.use(express.json({ limit: '25mb' }));

  app.get('/health', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  app.get('/api/health', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  // Vercel-compatible Serverless Storage API route
  app.all('/api/storage', async (req, res) => {
    try {
      await storageHandler(req, res);
    } catch (err) {
      console.error('Storage handler error:', err);
      if (!res.headersSent) {
        res.status(500).json({ ok: false, error: 'Internal server error' });
      }
    }
  });

  if (useViteDevMiddleware) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: { server },
        allowedHosts: true,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    if (!hasDistIndex) {
      console.error(`Missing built frontend at ${path.join(distPath, 'index.html')}`);
    }
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (
            base === 'index.html' ||
            base === 'sw.js' ||
            base === 'registerSW.js' ||
            base === 'manifest.webmanifest'
          ) {
            res.setHeader(
              'Cache-Control',
              'no-cache, no-store, must-revalidate'
            );
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  let retries = 0;
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && useViteDevMiddleware && retries < 3) {
      retries += 1;
      killOrphanedServerProcesses();
      setTimeout(() => {
        server.close();
        server.listen(PORT, '0.0.0.0');
      }, 300);
      return;
    }
    console.error('Server error:', err);
    process.exit(1);
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Server running on http://0.0.0.0:${PORT} (${useViteDevMiddleware ? 'dev' : 'production'})`
    );
  });

  const shutdown = () => {
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 500).unref();
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
