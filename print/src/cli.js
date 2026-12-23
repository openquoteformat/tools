// cli.js: `oqf print <build|pdf|check|preview|fields>`. Also reachable as the `oqf-print` binary.
import fs from 'node:fs';
import path from 'node:path';

const HELP = `usage: oqf print <command> ...
  build   <package> [model] [--paper "A4 landscape"] [--out dir] [--language fr] [--images file.json] [--page page.md] [--rights enforce|warn|off]
          [--scope tariff|range|product|options|selection] [--product id] [--range id] [--market code] [--tax excl|incl] [--selection json|file]
          [--settings dealer-settings.json] [--edition edition.json|none] [--conditions conditions.json ...]   the documents of a dealer (Part 5): sale prices, names, signature
          -> HTML + images + report.json (no price is computed here: the reader computes them)
  pdf     <dir|file.html> [--engine chrome|gotenberg|paged] [--gotenberg <url>] [--out file.pdf] [--pdfa]
          -> PDF (two passes when the page numbers of a table of contents are needed). Default engine: chrome.
          A folder with pages.json (one HTML per page, possibly in different formats) is rendered page by page and merged.
  check   <package> <dir|file.html> [--pdf file.pdf ...] [--language fr] [--settings ...] [--edition ...] [--conditions ...]
          -> replay of every amount by the reader, amounts found in each PDF, links, pages. Exit code 3 on any gap.
  validate <package folder> [--model id]   rules P1-P9 of the print module (Part 3 §15), exit code 3 on a violation
  preview <package> [--port 8200]   live preview of Markdown pages
  fields  <in.pdf> <out.pdf> <page.html> [--no-calc]   real PDF form fields from {% field %} anchors
  engines [--gotenberg <url>]       which PDF engines can run here
Environment: GOTENBERG_URL (never started by the tool), OQF_CHROME (Chrome executable), OQF_READER (reader index.js).`;

/** "--name value" options (repeatable) and positional arguments. */
function parse(args) {
  const pos = [], opt = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) { const k = args[i].slice(2), v = args[i + 1] && !args[i + 1].startsWith('--') ? args[++i] : true; (opt[k] ??= []).push(v); } else pos.push(args[i]);
  }
  return { pos, opt, one: (k, d) => opt[k]?.[0] ?? d };
}
/** One line for a request that the rendering refused (rule P2). */
const blockedLine = (b) => `P2  blocked request (${b.type}${b.part ? `, ${b.part}` : ''}): ${b.url}`;
/** The documents of a dealer named on the command line. */
const dealerArgs = (opt, one) => { const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8')); return { edition: one('edition') === 'none' ? false : one('edition') ? json(one('edition')) : undefined, settings: one('settings') ? json(one('settings')) : undefined, conditions: opt.conditions?.map(json) }; };
const htmlOf = (src) => (fs.statSync(src).isDirectory() ? ['price-list.html', 'index.html'].map((f) => path.join(src, f)).find(fs.existsSync) ?? fs.readdirSync(src).filter((f) => f.endsWith('.html')).map((f) => path.join(src, f))[0] : src);

/** Runs a command; returns the exit code (0 ok, 1 usage or failure, 2 build errors or blocked requests, 3 check gap). */
export async function run(argv, log = console.log) {
  const [cmd, ...rest] = argv, { pos, opt, one } = parse(rest);
  try {
    if (cmd === 'build') {
      const { build } = await import('./build.js');
      const [pkg, model] = pos; if (!pkg) throw new Error('build <package> [<model folder>|<model id>]');
      const out = path.resolve(one('out', 'out')), images = one('images') ? JSON.parse(fs.readFileSync(one('images'), 'utf8')) : undefined;
      const r = await build({ ...dealerArgs(opt, one), package: path.resolve(pkg), model: model && fs.existsSync(model) ? path.resolve(model) : model, paper: one('paper'), language: one('language'), out, images, page: one('page'), rights: one('rights', 'enforce'), scope: one('scope'), product: one('product'), range: one('range'), market: one('market'), tax: one('tax'), selection: one('selection') });
      log(`${r.file}${r.parts.length > 1 ? ` (+${r.parts.length - 1} pages, pages.json)` : ''}: ${r.report.amounts} amounts, images ${r.report.images.placed} placed (${r.report.images.distinct} distinct), ${r.report.images.missing} missing, ${r.report.errors.length} error(s)`);
      for (const n of r.report.edition?.notes ?? []) log(`edition: ${n.rule ? `rule ${n.rule}: ` : ''}${n.message}`);
      return r.report.errors.length ? 2 : 0;
    }
    if (cmd === 'pdf') {
      const { renderPdf, mergePdfs, ENGINES, linkWarning } = await import('./pdf.js');
      const [src] = pos; if (!src) throw new Error('pdf <dir|file.html>');
      const engine = one('engine', 'chrome'), gotenberg = one('gotenberg');
      if (!ENGINES.includes(engine)) throw new Error(`unknown engine "${engine}" (${ENGINES.join(', ')})`);
      if (fs.statSync(src).isDirectory() && fs.existsSync(path.join(src, 'pages.json'))) { // series of pages in different formats, then merge (the form fields of each page are made first)
        const { renderSeries } = await import('./pdf.js'), list = JSON.parse(fs.readFileSync(path.join(src, 'pages.json'), 'utf8'));
        const out = path.resolve(one('out', path.join(src, `pages-${engine}.pdf`)));
        const r = await renderSeries(list.map((p) => ({ id: p.id, html: path.join(src, p.html) })), out, { engine, gotenberg, pdfa: !!opt.pdfa });
        log(`${out}: ${r.parts.length} pages merged`);
        for (const b of r.blocked) log(blockedLine(b));
      if (r.removedLinks.length) log(`warning: ${linkWarning(r.removedLinks)}`);
        return r.blocked.length ? 2 : 0;
      }
      const html = htmlOf(src), out = path.resolve(one('out', path.join(path.dirname(html), `${path.basename(html, '.html')}-${engine}.pdf`)));
      if (opt.pdfa) (await import('./pdf.js')).assertPdfa(html); // PDF/A: no calculation and no script (§11.4)
      const r = await renderPdf(path.resolve(html), out, { engine, gotenberg });
      let fields = null; // the anchors of {% field %} become real PDF form fields (the same for every engine)
      if (fs.readFileSync(html, 'utf8').includes('data-oqf-field')) { const { processFields } = await import('./fields.js'); fields = await processFields(out, out + '.form', path.resolve(html)); fs.renameSync(out + '.form', out); }
      log(`${out} (${engine}): ${Object.keys(r.pages).length} destinations, pages stable: ${r.stable}${fields ? `, ${fields.fields.length} form fields` : ''}`);
      for (const b of r.blocked) log(blockedLine(b));
      if (r.removedLinks.length) log(`warning: ${linkWarning(r.removedLinks)}`);
      return r.blocked.length ? 2 : 0;
    }
    if (cmd === 'check') {
      const { check } = await import('./check.js');
      const [pkg, src] = pos; if (!pkg || !src) throw new Error('check <package> <dir|file.html> [--pdf f.pdf]');
      const pdfs = Object.fromEntries((opt.pdf ?? []).map((f) => [path.basename(f, '.pdf'), path.resolve(f)]));
      if (fs.statSync(src).isDirectory() && fs.existsSync(path.join(src, 'pages.json'))) { // a page model: every page is checked (the PDFs given are searched for the amounts of each page)
        const reports = []; let ok = true, list = JSON.parse(fs.readFileSync(path.join(src, 'pages.json'), 'utf8'));
        const { documentPapers } = await import('./check.js'), papers = [...new Set(list.flatMap((p) => [...documentPapers(fs.readFileSync(path.resolve(src, p.html), 'utf8'))]))]; // a merged PDF holds the papers of all its pages
        for (const p of list) { const r = await check({ ...dealerArgs(opt, one), package: path.resolve(pkg), html: path.resolve(src, p.html), pdfs, language: one('language'), papers }); ok = ok && r.ok; reports.push({ page: p.id, ...r.report }); }
        log(JSON.stringify(reports, null, 1)); for (const p of reports) for (const b of p.resources.blocked) log(blockedLine({ ...b, part: p.page })); log(ok ? 'check: OK' : 'check: GAPS FOUND'); return ok ? 0 : 3;
      }
      const r = await check({ ...dealerArgs(opt, one), package: path.resolve(pkg), html: path.resolve(htmlOf(src)), pdfs, language: one('language') });
      log(JSON.stringify(r.report, null, 1)); for (const b of r.report.resources.blocked) log(blockedLine(b)); for (const w of r.report.warnings) log(`warning: ${w}`); log(r.ok ? 'check: OK' : 'check: GAPS FOUND');
      return r.ok ? 0 : 3;
    }
    if (cmd === 'validate') {
      const { validatePackage } = await import('./validate.js');
      if (!pos[0]) throw new Error('validate <package folder> [--model id]');
      if (!fs.existsSync(path.join(path.resolve(pos[0]), 'print'))) { // rule P7 on the currency holds without print/ too (§7.7)
        const { currencyProblem } = await import('./currency.js'), given = path.resolve(pos[0]);
        const file = fs.statSync(given).isDirectory() ? path.join(given, 'tariff.json') : given; // a folder may hold no tariff (conditions alone)
        const why = fs.existsSync(file) ? currencyProblem(JSON.parse(fs.readFileSync(file, 'utf8'))) : null;
        if (why) { log(`P7  tariff.currency: ${why}`); log('validate: 1 violation(s) (P7)'); return 3; }
        log('validate: no print module in this package, nothing to validate'); return 0;
      }
      const r = await validatePackage(path.resolve(pos[0]), { model: one('model'), language: one('language') });
      for (const x of r.violations) log(`${x.rule}  ${x.path}: ${x.message}`);
      log(r.violations.length ? `validate: ${r.violations.length} violation(s) (${r.rules.join(', ')})` : 'validate: OK'); return r.violations.length ? 3 : 0;
    }
    if (cmd === 'preview') {
      const { preview } = await import('./preview.js');
      const port = Number(one('port', 8200)); await preview({ package: path.resolve(pos[0]), port }); log(`preview: http://127.0.0.1:${port}/`); return -1; // keeps running
    }
    if (cmd === 'fields') {
      const { processFields } = await import('./fields.js');
      const [input, output, html] = pos; if (!input || !output || !html) throw new Error('fields <in.pdf> <out.pdf> <page.html>');
      const r = await processFields(path.resolve(input), path.resolve(output), path.resolve(html), { calc: !opt['no-calc'] });
      log(`${output}: ${r.removed} anchors, ${r.fields.length} fields${r.calculations ? `, ${r.calculations} calculations` : ''}`); return 0;
    }
    if (cmd === 'engines') {
      const { availableEngines } = await import('./pdf.js');
      log(JSON.stringify(await availableEngines({ gotenberg: one('gotenberg') }))); return 0;
    }
    log(HELP); return cmd === 'help' || cmd === '--help' ? 0 : 1; // no command: the help, as an error
  } catch (e) { console.error('oqf print: ' + e.message); return 1; }
}
