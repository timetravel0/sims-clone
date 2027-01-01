import { defineConfig } from 'vite';
import { writeFileSync, readFileSync } from 'fs';
import { execSync }      from 'child_process';
import { resolve }       from 'path';

const configPath = resolve('config/gameConfig.json');

const { version } = JSON.parse(readFileSync(resolve('package.json'), 'utf-8'));

/** Commit being built: Workers Builds gives it in the environment, git elsewhere. */
function buildId() {
  const sha = process.env.WORKERS_CI_COMMIT_SHA || process.env.CF_PAGES_COMMIT_SHA;
  // A build started by hand in the dashboard puts the branch name there instead.
  if (/^[0-9a-f]{7,40}$/i.test(sha ?? '')) return sha.slice(0, 7);
  try { return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); }
  catch { return 'local'; }
}
const build = buildId();

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __BUILD_ID__: JSON.stringify(build),
  },
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
  },
  test: {
    // tests/e2e/* are Playwright specs (own runner, own `test`/`expect`) —
    // Vitest must not try to collect them.
    exclude: ['**/node_modules/**', 'tests/e2e/**'],
  },
  build: {
    // three.js alone is ~690 kB; it is its own long-cached chunk.
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/three/')) return 'three';
          if (id.includes('/node_modules/sql.js/')) return 'sqljs';
        },
      },
    },
  },
  plugins: [{
    // The badge's twin: tells what is live without opening the game.
    name: 'version-json',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset', fileName: 'version.json',
        source: JSON.stringify({ name: 'mulis', version, build, builtAt: new Date().toISOString() }, null, 2) + '\n',
      });
    },
  }, {
    // Development only: writes config/gameConfig.json from admin.html.
    name: 'admin-save',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/admin/save', (req, res) => {
        if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
        let body = '';
        req.on('data', c => body += c);
        req.on('end', () => {
          try {
            JSON.parse(body);
            writeFileSync(configPath, body, 'utf-8');
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: true }));
          } catch (e) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: e.message }));
          }
        });
      });
    },
  }],
});
