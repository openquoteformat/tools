// cli.js: `oqf factory <plan|pdf|check|validate>`. Also reachable as the `oqf-factory` binary.
// Exit codes: 0 ok, 1 usage or failure, 2 the PDF has visible errors, 3 the check or the validation fails.
import fs from 'node:fs';
import path from 'node:path';

const HELP = `usage: oqf factory <command> ...
  plan     <package> <order.json> [--locale en] [--generated-on YYYY-MM-DD] [--documents one|per-form] [--out plan.json]
           -> the fill plan in canonical JSON (stdout, or the file); no PDF, no Chrome. Signals (cells to complete, units no form serves) go to stderr.
  pdf      <package> <order.json> --out <dir> [--engine chrome|gotenberg|paged] [--gotenberg <url>] [--no-plan] [--locale en] [--generated-on D] [--documents one|per-form]
           -> <dir>/<document>.html and .pdf with real fields, and plan.json; the plan is attached to each PDF unless --no-plan
  check    <package> <order.json> [--pdf file.pdf ...] [--plan plan.json] [--locale en] [--generated-on D] [--documents one|per-form]
           -> the report of Part 4 section 11 (JSON) and a verdict line; the plan is replayed, and the PDF read when given. Exit code 3 when it fails.
  validate <package>   rules F1 to F14 of Part 4 section 12 on the package, with the rule number of each violation. Exit code 3 on a violation.
Environment: GOTENBERG_URL (never started by the tool), OQF_CHROME (Chrome executable).`;

/** "--name value" options (repeatable) and positional arguments. */
function parse(args) {
  const pos = [], opt = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) { const k = args[i].slice(2), v = args[i + 1] && !args[i + 1].startsWith('--') ? args[++i] : true; (opt[k] ??= []).push(v); } else pos.push(args[i]);
  }
  return { pos, opt, one: (k, d) => opt[k]?.[0] ?? d };
}

/** Runs a command; returns the exit code. `log` writes a line of output, `warn` a line of signal. */
export async function run(argv, log = console.log, warn = console.error) {
  const [cmd, ...rest] = argv, { pos, opt, one } = parse(rest);
  try {
    if (cmd === 'validate') {
      if (!pos[0]) throw new Error('validate <package>');
      const { validateFactory } = await import('./rules.js');
      const r = await validateFactory(path.resolve(pos[0]));
      for (const v of r.violations) log(`${v.rule ?? '--'}  ${v.where}: ${v.message}`);
      for (const w of r.warnings) log(`warning ${w.rule ?? '--'}  ${w.where}: ${w.message}`);
      for (const u of r.uncovered) log(`uncovered  ${u.form}.${u.slot}: no row of '${u.table}' for ${u.key} = ${u.values.join(', ')}`);
      log(r.violations.length ? `validate: ${r.violations.length} violation(s) (${[...new Set(r.violations.map((v) => v.rule ?? '--'))].sort().join(', ')})` : 'validate: OK');
      return r.violations.length ? 3 : 0;
    }
    if (cmd === 'plan' || cmd === 'pdf' || cmd === 'check') {
      const [pkgDir, orderFile] = pos;
      if (!pkgDir || !orderFile) throw new Error(`${cmd} <package> <order.json>`);
      const { loadFactoryPackage } = await import('./package.js');
      const pkg = loadFactoryPackage(path.resolve(pkgDir));
      const order = JSON.parse(fs.readFileSync(path.resolve(orderFile), 'utf8'));
      const request = { ...(one('locale') ? { locale: one('locale') } : {}), ...(one('generated-on') ? { generatedOn: one('generated-on') } : {}), ...(one('documents') ? { documents: one('documents') } : {}) };
      const { canonicalJson, planHash } = await import('./canonical.js');
      if (cmd === 'check') {
        const { checkFactory } = await import('./check.js');
        const pdf = (opt.pdf ?? []).map((f) => path.resolve(f));
        // the HTML written next to a PDF (same name) is read too, when it is there
        const html = Object.fromEntries(pdf.map((f) => [path.basename(f, '.pdf'), f.replace(/\.pdf$/, '.html')]).filter(([, h]) => fs.existsSync(h)));
        const r = await checkFactory({ order, pkg, request, ...(one('plan') ? { plan: fs.readFileSync(path.resolve(one('plan')), 'utf8').replace(/\n$/, '') } : {}), ...(pdf.length ? { pdf } : {}), ...(Object.keys(html).length ? { html } : {}) });
        log(JSON.stringify(r, null, 1));
        for (const note of r.order.notes ?? []) warn(`note: ${note.path}: ${note.message}`);
        for (const v of r.violations) log(`${v.rule}  ${v.where}: ${v.message}`);
        log(`${r.ok ? 'check: OK' : 'check: FAILED'}${r.resources.rendered ? '' : ' (network not checked by rendering: the HTML of the documents was not given, give --pdf with its .html beside it)'}`);
        return r.ok ? 0 : 3;
      }
      const { createPlanner } = await import('./planner.js');
      const plan = (await createPlanner()).makePlan(order, pkg, request, { onNote: (note) => warn(`note: ${note.path}: ${note.message}`) });
      const signals = `${plan.summary.todo} cell(s) to complete, ${plan.summary.unserved} unit(s) served by no form`;
      if (cmd === 'plan') {
        if (one('out')) { fs.writeFileSync(path.resolve(one('out')), canonicalJson(plan) + '\n'); log(`${one('out')}: ${plan.summary.forms} form(s), ${plan.summary.sheets} sheet(s), ${plan.summary.cells} cells, sha256 ${planHash(plan)}`); } else log(canonicalJson(plan));
        warn(`plan: ${signals}`);
        return 0;
      }
      if (!one('out')) throw new Error('pdf <package> <order.json> --out <dir>');
      const { renderPlan } = await import('./render.js');
      const out = path.resolve(one('out'));
      const r = await renderPlan(plan, pkg, { out, engine: one('engine', 'chrome'), gotenberg: one('gotenberg'), attachPlan: !opt['no-plan'], order });
      fs.writeFileSync(path.join(out, 'plan.json'), canonicalJson(plan) + '\n');
      for (const d of r.documents) log(`${d.pdf}: ${d.pages} page(s), ${d.fields.length} fields, ${d.errors.length} error(s)`);
      for (const e of r.errors) warn(`error: ${e.message}`);
      warn(`pdf: ${signals}`);
      return r.ok ? 0 : 2;
    }
    log(HELP);
    return cmd === 'help' || cmd === '--help' ? 0 : 1;
  } catch (e) { console.error('oqf factory: ' + e.message); return 1; }
}
