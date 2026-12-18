// preview.js: `oqf print preview` = live preview of Markdown pages (short syntax) for ANY package. Local server only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { open } from './node.js';
import { readGrids } from './check.js';
import { ROOT } from './build.js';

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const PAGE = (title, css, sample) => `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{margin:0;font:14px system-ui;display:grid;grid-template-columns:1fr 1.4fr;height:100vh}textarea{width:100%;height:100%;border:0;padding:10px;font:13px ui-monospace,monospace;resize:none;border-right:1px solid #ccc;box-sizing:border-box}
#d{overflow:auto;padding:10px}#c{position:sticky;top:0;background:#eef;padding:4px 8px;font-size:12px}${css}</style>
<textarea id="t" spellcheck="false">${esc(sample)}</textarea><div id="d"><div id="c">...</div><div id="r"></div></div>
<script>let w;const t=document.getElementById('t'),r=document.getElementById('r'),c=document.getElementById('c');
async function go(){const x=await (await fetch('/render',{method:'POST',body:t.value})).json();r.innerHTML=x.html;c.textContent=x.check}
t.oninput=()=>{clearTimeout(w);w=setTimeout(go,250)};go();</script>`;

/** Starts the preview. @returns the http server, already listening on 127.0.0.1. */
export async function preview({ package: pkgPath, port = 8200, text }) {
  const node = await open(pkgPath, {}), { api, pages, pkg } = node;
  if (!pages) throw new Error('the preview needs the markdown-it package');
  const css = fs.readFileSync(path.join(ROOT, 'shared/oqf-print.css'), 'utf8');
  const first = api.tariff.ids()[0];
  const sample = text ?? `# ${pkg.document.tariff.id}\n\nPrice from: [grid ${first}]\n\n::: note Note\nAn ==important== text.\n:::\n`;
  const server = http.createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/render') {
      let body = ''; for await (const x of req) body += x;
      api.errors.length = 0;
      const { html } = await pages.render(body);
      let n = 0, gaps = 0; // replay of the preview prices
      for (const g of readGrids(html)) for (const c of g.cells) { n++; const v = { ...g.input, ...(g.axes.x ? { [g.axes.x]: Number(c.x) } : {}), ...(g.axes.y ? { [g.axes.y]: Number(c.y) } : {}), ...(g.axes.row && c.row ? { [g.axes.row]: c.row } : {}), ...(g.axes.column && c.column ? { [g.axes.column]: c.column } : {}) }; const e = api.tariff.evaluate(g.product, v); if (!e.ok || Math.round(Number(e.amount) * 100) !== Math.round(Number(c.amount) * 100)) gaps++; }
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ html, check: `${n} cells replayed by the reader, ${gaps} gap(s); ${api.errors.length} block error(s)` }));
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(PAGE(`Preview ${pkg.document.tariff.id}`, css, sample));
  });
  await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
  return server;
}
