#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROFILE = path.join(ROOT, '.chrome-app');
const PORTS = [1420, 1421, 4173];
const TERM_GRACE_MS = 2500;

function run(command, args) {
  try {
    return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function pidList(text) {
  return [...new Set(String(text).split(/\s+/).map(Number).filter(pid => Number.isInteger(pid) && pid > 1))];
}

function listenersOn(port) {
  return pidList(run('lsof', ['-nP', `-tiTCP:${port}`, '-sTCP:LISTEN']));
}

function matches(pattern) {
  return pidList(run('pgrep', ['-f', '--', pattern]));
}

function childrenOf(pid) {
  return pidList(run('pgrep', ['-P', String(pid)]));
}

function cwdOf(pid) {
  const output = run('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn']);
  return output.split('\n').find(line => line.startsWith('n'))?.slice(1) ?? '';
}

function commandOf(pid) {
  return run('ps', ['-p', String(pid), '-o', 'command=']);
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but this execution context is not allowed
    // to signal it (for example Codex's sandbox). It is not a dead process.
    return error?.code === 'EPERM';
  }
}

function isSafeProjectRoot(pid, listenerPids) {
  if (pid === process.pid || !alive(pid)) return false;
  const cwd = cwdOf(pid);
  const command = commandOf(pid);
  const projectCwd = cwd === ROOT || cwd.startsWith(`${ROOT}${path.sep}`);
  const projectCommand = command.includes(ROOT);
  const projectChrome = command.includes(`--user-data-dir=${PROFILE}`);
  const knownCommand = /(?:vite|vitest|playwright|scripts\/(?:launch|headless)\.mjs|npm run (?:dev|app|preview|test|test:e2e|headless))/i.test(command);

  // A listener is only accepted when its working directory is this project.
  // Other applications using the same numeric port are deliberately untouched.
  if (listenerPids.has(pid)) return projectCwd;
  return projectChrome || ((projectCwd || projectCommand) && knownCommand);
}

function collectTree(pid, depth = 0, found = new Map()) {
  found.set(pid, Math.max(depth, found.get(pid) ?? 0));
  for (const child of childrenOf(pid)) collectTree(child, depth + 1, found);
  return found;
}

async function waitForExit(pids, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pids.every(pid => !alive(pid))) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

const listenerPids = new Set(PORTS.flatMap(listenersOn));
const candidates = new Set([
  ...listenerPids,
  ...matches(path.join(ROOT, 'scripts', 'launch.mjs')),
  ...matches(path.join(ROOT, 'scripts', 'headless.mjs')),
  ...matches(path.join(ROOT, 'node_modules', '.bin', 'vite')),
  ...matches(path.join(ROOT, 'node_modules', '.bin', 'vitest')),
  ...matches(path.join(ROOT, 'node_modules', '.bin', 'playwright')),
  ...matches(`--user-data-dir=${PROFILE}`),
]);
const roots = [...candidates].filter(pid => isSafeProjectRoot(pid, listenerPids));

if (roots.length === 0) {
  console.log('Nessun processo attivo di sims-clone trovato.');
  process.exit(0);
}

const tree = new Map();
for (const root of roots) collectTree(root, 0, tree);
const pids = [...tree].sort((a, b) => b[1] - a[1]).map(([pid]) => pid);

for (const pid of pids) {
  if (!alive(pid)) continue;
  const label = commandOf(pid) || `PID ${pid}`;
  console.log(`Arresto ${pid}: ${label.slice(0, 120)}`);
  try { process.kill(pid, 'SIGTERM'); } catch { /* already stopped */ }
}

await waitForExit(pids, TERM_GRACE_MS);
const stubborn = pids.filter(alive);
for (const pid of stubborn) {
  console.warn(`Il processo ${pid} non risponde: invio SIGKILL.`);
  try { process.kill(pid, 'SIGKILL'); } catch { /* already stopped */ }
}
await waitForExit(stubborn, 1000);

const occupied = PORTS.filter(port => listenersOn(port).length > 0);
if (occupied.length > 0) {
  console.error(`Porte ancora occupate: ${occupied.join(', ')}. I processi estranei al progetto non sono stati terminati.`);
  process.exitCode = 1;
} else {
  console.log(`Processi sims-clone arrestati. Porte ${PORTS.join(' e ')} libere.`);
}
