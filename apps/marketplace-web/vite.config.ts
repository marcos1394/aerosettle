import { defineConfig } from 'vite';
import { renderWorker } from './scripts/con59-package.mjs';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

export default defineConfig(({ mode, command }) => {
  if (!['development', 'production', 'localnet', 'devnet'].includes(mode))
    throw new Error('MAINNET_DISABLED');
  return {
  // Vite otherwise copies public/idl/localnet-idl.json into the Devnet artifact.
  publicDir: mode === 'devnet' && command === 'build' ? false : 'public',
  // Separate entry graph: the Devnet build excludes transaction signing modules.
  plugins: mode === 'devnet' ? [react(), {
    name: 'conatus-devnet-entry',
    async configureServer(server) {
      // Serve the same read-only Pages handler locally with an explicitly supplied snapshot.
      const snapshot = process.env.CONATUS_DEVNET_SNAPSHOT;
      if (!snapshot) return;
      const source = renderWorker(readFileSync(snapshot, 'utf8'));
      const { handle } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/')) return next();
        if (req.headers.origin && req.headers.origin !== 'http://127.0.0.1:5174') {
          res.writeHead(403).end(); return;
        }
        try {
          const result: Response = await handle(new Request('http://127.0.0.1:5174' + req.url,
            { method: req.method }));
          result.headers.forEach((value, key) => res.setHeader(key, value));
          res.writeHead(result.status).end(await result.text());
        } catch (error) { next(error); }
      });
    },
    generateBundle() {
      for (const fileName of ['idl/devnet-idl.json', 'images/conatus-physical-ai.jpg']) {
        this.emitFile({
          type: 'asset',
          fileName,
          source: readFileSync(new URL(`./public/${fileName}`, import.meta.url)),
        });
      }
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html: string) {
        if (!html.includes('/src/main.ts')) throw new Error('ENTRY_NOT_FOUND');
        return html.replace('/src/main.ts', '/src/devnet-bootstrap.tsx');
      },
    },
  }] : [react()],
  define: {
    global: 'globalThis',
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: mode === 'devnet' ? undefined : {
      "/funding-api": {
        target: "http://127.0.0.1:8788",
        changeOrigin: true,
        rewrite: path =>
          path.replace(/^\/funding-api/, ""),
      },

      '/dev-signer': {
        target: 'http://127.0.0.1:8799',
        changeOrigin: true,
        rewrite: path =>
          path.replace(/^\/dev-signer/, ''),
      },
      '/solana-rpc': {
        target: 'http://127.0.0.1:8899',
        changeOrigin: true,
        rewrite: path =>
          path.replace(/^\/solana-rpc$/, '/'),
      },
      '/v1': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: false,
      },
      '/health': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: false,
      },
      '/openapi.json': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: false,
      },
    },
  },
  };
});
