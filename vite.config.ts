import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

/**
 * Serves root `/js/*` and `/css/*` ES modules directly in dev so browser
 * import maps resolve CDN Three.js packages cleanly, and preserves them
 * alongside the production build in `dist/`.
 */
function staticImportMapPlugin(): Plugin {
  const mimeTypes: Record<string, string> = {
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
  };

  return {
    name: 'static-importmap-esm',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url || '').split('?')[0];
        if (cleanUrl.startsWith('/js/') || cleanUrl.startsWith('/css/')) {
          const filePath = path.resolve(__dirname, '.' + cleanUrl);
          if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
            const ext = path.extname(filePath);
            res.setHeader('Content-Type', mimeTypes[ext] || 'application/octet-stream');
            res.setHeader('Cache-Control', 'no-cache');
            res.end(fs.readFileSync(filePath));
            return;
          }
        }
        next();
      });
    },
    closeBundle(error?: Error) {
      if (error) return;
      const distDir = path.resolve(__dirname, 'dist');
      for (const dir of ['js', 'css']) {
        const srcDir = path.resolve(__dirname, dir);
        const targetDir = path.resolve(distDir, dir);
        if (fs.existsSync(distDir) && fs.existsSync(srcDir)) {
          fs.cpSync(srcDir, targetDir, {recursive: true, force: true});
        }
      }
    },
  };
}

export default defineConfig(() => {
  return {
    base: './',
    plugins: [staticImportMapPlugin()],
    build: {
      rollupOptions: {
        external: [/^three(\/.*)?$/],
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
