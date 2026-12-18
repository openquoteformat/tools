#!/usr/bin/env node
// render-examples.mjs <output> [--engines chrome,gotenberg,paged] [--languages en,fr] [--examples <dir>] [--gotenberg <url>] [--only <package>] [--model <id>]
//                    [--rights enforce|warn|off] [--work <dir>] [--forbidden <terms.txt>]
// Without --languages, every language of the tariff of the package is rendered (`tariff.languages`, else its default language, else `en`).
// The work folder is a unique temporary folder (mkdtemp) unless --work is given, so two runs at the same time do not touch each other's files; give each its own <output>.
// Renders every `print/` found in the examples of the specification (../../spec/examples by default): each model x language x engine, with the official
// build (fonts, language variants, Markdown pages, form fields) and the official check on every part. Writes, for each result,
//   <output>/<package>/<model>.<language>.<engine>.pdf and .png (first page)
// and a JSON summary (stdout and <output>/summary.json). The HTML of each build goes to a work folder (--work, a temporary folder by default, removed at the end).
// The gallery is also searched (HTML, text of the PDF, summary) for a personal path, the name of an AI tool, and the terms of --forbidden (one per line): a hit fails the run.
// Exit code: 0 all checks pass, 3 a check failed, 1 usage or failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build } from '../src/build.js';
import { check } from '../src/check.js';
import { renderSeries, availableEngines } from '../src/pdf.js';
import { forbiddenIn, readTerms } from '../src/hygiene.js';

const args = process.argv.slice(2), opt = {}, pos = [];
for (let i = 0; i < args.length; i++) { if (args[i].startsWith('--')) opt[args[i].slice(2)] = args[++i]; else pos.push(args[i]); }
if (!pos[0]) { console.error('usage: render-examples.mjs <output> [--engines chrome,gotenberg,paged] [--languages en,fr] [--examples dir] [--gotenberg url] [--only package] [--model id] [--rights enforce|warn|off] [--work dir] [--forbidden terms.txt]'); process.exit(1); }
const out = path.resolve(pos[0]), here = path.dirname(fileURLToPath(import.meta.url));
const examples = path.resolve(opt.examples ?? path.join(here, '../../../spec/examples'));
const engines = (opt.engines ?? 'chrome').split(',').filter(Boolean);
const work = path.resolve(opt.work ?? fs.mkdtempSync(path.join(os.tmpdir(), 'oqf-render-examples-')));
const available = await availableEngines({ gotenberg: opt.gotenberg });
const terms = opt.forbidden ? readTerms(path.resolve(opt.forbidden)) : [];
const summary = { forbidden: [], examples: path.basename(examples), engines, ok: true, results: [] }; // the name of the folder only: the summary is published, a path leaks the machine
const packages = fs.existsSync(examples) ? fs.readdirSync(examples).filter((n) => fs.existsSync(path.join(examples, n, 'print', 'manifest.json')) && (!opt.only || opt.only === n)).sort() : [];
/** Number of pages and size in millimetres of the first page of a PDF. */
/** Searches a text of the gallery for what must not be published; a hit is written in the summary and fails the run. */
const scan = (label, text) => { for (const f of forbiddenIn(text, terms)) { summary.forbidden.push({ file: label, ...f }); summary.ok = false; } };
const info = (pdf) => { const t = execFileSync('pdfinfo', ['-f', '1', '-l', '1', pdf], { encoding: 'utf8' }); return { pages: Number(t.match(/Pages:\s+(\d+)/)[1]), size: (t.match(/Page\s+1 size:\s+([\d.]+) x ([\d.]+)/) || []).slice(1).map((x) => Math.round(x / 72 * 25.4)).join('x') }; };
for (const name of packages) {
  const dir = path.join(examples, name), manifest = JSON.parse(fs.readFileSync(path.join(dir, 'print', 'manifest.json'), 'utf8'));
  const tariff = JSON.parse(fs.readFileSync(path.join(dir, 'tariff.json'), 'utf8')).tariff;
  const languages = (opt.languages ?? (tariff.languages ?? [tariff.defaultLanguage ?? 'en']).join(',')).split(',');
  fs.mkdirSync(path.join(out, name), { recursive: true });
  for (const model of manifest.models) if (!opt.model || opt.model === model.id) for (const language of languages) {
    const where = path.join(work, name, `${model.id}.${language}`), r = { example: name, model: model.id, lang: language, parts: 0, engines: {}, amounts: 0, images: { missing: 0 }, errors: [], ok: true };
    fs.rmSync(where, { recursive: true, force: true }); fs.mkdirSync(where, { recursive: true });
    try {
      // one build: a flow model gives one HTML, a page model one HTML per Markdown page (fonts copied, language variants applied)
      const b = await build({ package: dir, model: model.id, out: where, language, rights: opt.rights ?? 'enforce' });
      for (const x of b.parts) scan(`${name}/${model.id}.${language}/${path.basename(x.file)}`, fs.readFileSync(x.file, 'utf8'));
      r.parts = b.parts.length; r.amounts = b.report.amounts; r.images.missing = b.report.images.missing; r.errors = b.report.errors;
      for (const engine of engines) {
        if (!available[engine]) { r.engines[engine] = { skipped: engine === 'gotenberg' ? 'no Gotenberg URL (--gotenberg or GOTENBERG_URL) or not answering' : 'not available' }; continue; }
        const final = path.join(out, name, `${model.id}.${language}.${engine}.pdf`), png = final.replace(/\.pdf$/, '');
        const s = await renderSeries(b.parts.map((x) => ({ id: x.id, html: x.file })), final, { engine, gotenberg: opt.gotenberg });
        scan(path.relative(out, final), execFileSync('pdftotext', [final, '-'], { encoding: 'utf8', maxBuffer: 1 << 28 }) + execFileSync('pdfinfo', [final], { encoding: 'utf8' }));
        execFileSync('pdftoppm', ['-png', '-r', '60', '-f', '1', '-l', '1', '-singlefile', final, png]);
        // the check replays the amounts of every part and finds them in the PDF of that part
        const g = { mismatches: 0, missing: 0, unmarked: 0, broken: 0, hashes: 0, errors: 0, replayed: 0, expected: 0 }, detail = [];
        for (const x of s.parts) {
          const c = await check({ package: dir, html: x.html, pdfs: { [engine]: x.pdf }, language }), q = c.report;
          g.mismatches += q.replay.mismatches.length; g.missing += q.pdf.missing.length; g.unmarked += q.unmarked.length; g.broken += q.links.broken.length; g.hashes += q.hashes.bad.length; g.errors += q.errors.length; g.replayed += q.replay.amounts; g.expected += q.pdf.expected;
          if (!c.ok) detail.push({ part: x.id, mismatches: q.replay.mismatches.slice(0, 3), missing: q.pdf.missing.slice(0, 5), unmarked: q.unmarked.slice(0, 5), broken: q.links.broken, hashes: q.hashes.bad, errors: q.errors });
        }
        const fields = s.parts.reduce((n, x) => n + (x.fields?.fields.length ?? 0), 0);
        r.engines[engine] = { pdf: path.relative(out, final), png: path.relative(out, png + '.png'), ...info(final), ok: Object.entries(g).every(([k, v]) => ['replayed', 'expected'].includes(k) || v === 0), ...g, ...(fields ? { fields } : {}) };
        if (detail.length) (r.detail ??= []).push({ engine, parts: detail });
      }
      r.ok = !r.errors.length && Object.values(r.engines).every((e) => e.skipped || e.ok);
    } catch (e) { r.ok = false; r.failed = e.message.split('\n')[0].split(examples).join('<examples>').split(work).join('<work>').split(out).join('<out>'); }
    if (!r.ok) summary.ok = false;
    summary.results.push(r);
  }
}
if (!packages.length) summary.note = `no package with a print/ folder in ${path.basename(examples)}`;
if (!opt.work) fs.rmSync(work, { recursive: true, force: true });
// a run with --only, --model, --languages or --engines completes the summary of the earlier runs: results are merged by example, model and language, engines by name
fs.mkdirSync(out, { recursive: true });
const summaryFile = path.join(out, 'summary.json'), key = (r) => `${r.example}|${r.model}|${r.lang}`;
if (fs.existsSync(summaryFile)) {
  try {
    const before = JSON.parse(fs.readFileSync(summaryFile, 'utf8')), now = new Map(summary.results.map((r) => [key(r), r])), merged = new Map(before.results.map((r) => [key(r), r]));
    for (const [k, r] of now) { const old = merged.get(k); merged.set(k, old ? { ...old, ...r, failed: r.failed, detail: r.detail, engines: { ...old.engines, ...r.engines }, ok: undefined } : r); }
    for (const r of merged.values()) r.ok = !(r.errors ?? []).length && !r.failed && Object.values(r.engines).every((e) => e.skipped || e.ok);
    summary.results = [...merged.values()].sort((a, b) => key(a).localeCompare(key(b))); summary.ok = summary.results.every((r) => r.ok);
    summary.engines = [...new Set([...(before.engines ?? []), ...engines])];
  } catch { /* an unreadable earlier summary is replaced */ }
}
scan('summary.json', JSON.stringify(summary)); // what is about to be written
summary.forbidden = [...new Map(summary.forbidden.map((f) => [f.file + f.term, f])).values()]; summary.ok = summary.ok && !summary.forbidden.length;
fs.writeFileSync(summaryFile, JSON.stringify(summary, null, 1));
console.log(JSON.stringify({ ok: summary.ok, results: summary.results.map((r) => ({ example: r.example, model: r.model, lang: r.lang, ok: r.ok, ...(r.failed ? { failed: r.failed } : {}), engines: Object.fromEntries(Object.entries(r.engines).map(([k, v]) => [k, v.skipped ? v : { pages: v.pages, size: v.size, ok: v.ok, mismatches: v.mismatches, missing: v.missing, unmarked: v.unmarked }])) })) }, null, 1));
process.exit(summary.ok ? 0 : 3);
