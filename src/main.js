import * as THREE from 'three';
import { Game } from './core/Game.js';
import { WindowManager } from './ui/WindowManager.js';
import { bootSplash } from './ui/BootSplash.js';
import { mountVersionBadge } from './ui/SettingsPanel.js';

// Expose THREE globally so ContextMenu and other modules can use it
// without creating a circular import chain.
window._THREE = THREE;
window._windowManager = new WindowManager();
mountVersionBadge();

// The app runs as a web app (served by Vite, opened in Chrome via `npm run app`).
// Persistence is real SQLite through sql.js. Under `npm run app`, a local Node
// companion writes the DB to .data/mulis.sqlite automatically; otherwise
// SqlJsAdapter falls back to OPFS / File System Access / memory as available.
const STORAGE_MS = 8000;

async function resolvePersistenceAdapter() {
  if (window.__SIMS_PERSISTENCE_ADAPTER__) return window.__SIMS_PERSISTENCE_ADAPTER__;
  try {
    const { SqlJsAdapter } = await import('./persistence/SqlJsAdapter.js');
    // Some browsers leave a storage request unanswered; the game must open anyway.
    const adapter = await Promise.race([
      new SqlJsAdapter().connect(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('storage did not answer')), STORAGE_MS)),
    ]);
    window.__SIMS_PERSISTENCE_ADAPTER__ = adapter;
    console.info('[Persistence] SQLite (sql.js) enabled. Use await window._simsPersistenceInfo() for diagnostics.');
    return adapter;
  } catch (err) {
    console.error('[Persistence] sql.js init failed; falling back to LocalStorageAdapter.', err);
  }
  return null;
}

async function boot() {
  const container = document.getElementById('canvas-container');
  await bootSplash.paint('Opening your saves…');
  const persistenceAdapter = await resolvePersistenceAdapter();

  window._simsPersistence = persistenceAdapter ?? null;
  window._simsPersistenceInfo = async () => {
    const sl = window._game?._saveLoad;
    if (sl?.backendInfo) return sl.backendInfo();
    if (persistenceAdapter?.diagnostics) return persistenceAdapter.diagnostics();
    return { backend: 'LocalStorageAdapter', sqlite: false };
  };

  window._game = new Game(container, { persistenceAdapter });
}

boot().catch(err => {
  console.error('[Main] boot failed', err);
  bootSplash.fail('The game could not start on this device.', err);
});
