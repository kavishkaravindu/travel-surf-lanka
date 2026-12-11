// `npm run dev` / `npm start` in this folder.
// The admin dashboard is a set of static pages served by the backend (../backend) at /admin/.
// This script starts the backend if it is not already running, then opens the dashboard.
import { spawn, exec } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'backend');
let port = process.env.PORT || '4100';
try { port = process.env.PORT || fs.readFileSync(path.join(backend, '.env'), 'utf8').match(/^PORT=(\d+)/m)?.[1] || port; } catch { /* no .env: default port */ }
const url = `http://localhost:${port}/admin/`;
const running = async () => { try { return (await fetch(`http://localhost:${port}/api/health`, { signal: AbortSignal.timeout(3000) })).ok; } catch { return false; } };
const open = () => { if (process.env.NO_OPEN !== '1') exec(process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`); };

if (await running()) {
  console.log(`The backend is already running.\nAdmin dashboard: ${url}`);
  open();
} else {
  console.log('Starting the backend...');
  const child = spawn(process.execPath, [...(process.argv.includes('--watch') ? ['--watch'] : []), 'server.mjs'], { cwd: backend, stdio: 'inherit' });
  child.on('exit', code => process.exit(code ?? 0));
  for (let i = 0; i < 60 && child.exitCode === null; i++) { if (await running()) { open(); break; } await new Promise(r => setTimeout(r, 1000)); }
}
