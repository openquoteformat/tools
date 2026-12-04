// A tiny Chrome DevTools Protocol driver (no dependency): launch headless Chrome, open a page, wait for a condition, screenshot,
// evaluate scripts. Used for the screenshots in docs/ and for the browser measurements. Needs Chrome and Node 22+ (global WebSocket).
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch() {
  const port = 9300 + Math.floor(Math.random() * 400);
  const proc = spawn(CHROME, ['--headless=new', '--no-proxy-server', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), 'oqf-'))}`, '--hide-scrollbars', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  let targets;
  for (let i = 0; i < 60 && !targets; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); } catch { await sleep(150); } }
  if (!targets) throw new Error('Chrome did not start');
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = ko; });
  let id = 0; const pending = new Map(); const listeners = [];
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.ko(new Error(d.error.message)) : p.ok(d.result); } else listeners.forEach((l) => l(d)); };
  const send = (method, params = {}) => new Promise((ok, ko) => { const i = ++id; pending.set(i, { ok, ko }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable');
  const api = {
    send,
    on: (f) => listeners.push(f),
    /** viewport: width, height, mobile (touch emulation), scheme ('light' | 'dark') */
    async viewport({ width, height, mobile = false, scheme = 'light' }) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    },
    async goto(url) { await send('Page.navigate', { url }); await sleep(300); },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    async waitFor(expression, ms = 30000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await api.eval(expression).catch(() => false)) return true; await sleep(100); } throw new Error(`timeout waiting for ${expression}`); },
    async shot(file, { full = false } = {}) {
      await sleep(250);
      let clip;
      if (full) { const m = await send('Page.getLayoutMetrics'); clip = { x: 0, y: 0, width: m.cssContentSize.width, height: Math.min(m.cssContentSize.height, 6000), scale: 1 }; }
      const { data } = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip, captureBeyondViewport: true } : {}) });
      (await import('node:fs')).writeFileSync(file, Buffer.from(data, 'base64'));
    },
    close() { try { ws.close(); } catch {} proc.kill(); },
  };
  return api;
}
