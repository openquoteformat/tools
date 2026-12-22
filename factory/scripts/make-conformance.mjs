// Writes the conformance suite of the factory module: spec/conformance/0.3/factory/{valid,invalid}/.
// Every case is a complete package (manifest.json with the hash of every file, tariff.json, factory/). It starts from the fictitious test package of
// test/fixtures/pkg, adds a dispatcher and a form script, and breaks one rule at a time.
//   valid/<name>/            package/, order.json, request.json, plan.json (the expected plan: canonical JSON, then one newline), plan.sha256
//   invalid/rule-F<n>-<why>/ package/, expect.json { rule, mode: "validate" | "check", also? }; for "check": order.json (and request.json, plan.json when the case needs them)
// Only the folders of the cases written here are replaced; any other folder of the suite is left as it is.
// usage: node scripts/make-conformance.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, loadTariff, tariffContentSha256 } from '@openquoteformat/reader';
import { sha256HexSync } from '@openquoteformat/reader/browser';
import { loadFactoryPackage, createPlanner, canonicalJson, planHash } from '../src/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = path.join(HERE, '..', 'test', 'fixtures', 'pkg');
const OUT = path.resolve(HERE, '..', '..', '..', 'spec', 'conformance', '0.3', 'factory');

// ---- the base package: files by path -----------------------------------------------------------------------------------------------
const walk = (root, dir = root) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(root, path.join(dir, e.name)) : [path.relative(root, path.join(dir, e.name)).split(path.sep).join('/')]));
const readBase = () => new Map(walk(BASE).filter((f) => f !== 'manifest.json').sort().map((f) => [f, fs.readFileSync(path.join(BASE, f), 'utf8')]));

const DISPATCH = `// Dispatcher: a gate is served by no form; it is drawn on the sheet of large structures.
export default function dispatch(input) {
  const ops = [];
  const log = [];
  for (const u of input.units) {
    if (u.product !== 'gate') continue;
    ops.push({ op: 'add-form', form: 'pergola-sheet', units: [u.path], why: 'a gate is drawn on the sheet of large structures' });
    log.push('unit ' + u.path + ': routed to pergola-sheet');
  }
  return { ops, log };
}
`;
const DOOR = `// Form script of door-sheet: the barrel reference depends on the width of the leaf; a double door needs one for each leaf.
export default function fill(input) {
  const ops = [];
  const mine = input.plan.forms.find((f) => f.form === input.form);
  for (const path of mine.units) {
    const unit = input.units.find((u) => u.path === path);
    if (unit.values.door_type === 'double') {
      ops.push({ op: 'todo', form: input.form, unit: path, slot: 'barrel_ref', hint: 'Two leaves: give one barrel reference for each leaf', why: 'a double door has two barrels' });
    } else {
      ops.push({ op: 'set', form: input.form, unit: path, slot: 'barrel_ref', value: unit.values.width > 1000 ? 'CYL-35/40' : 'CYL-30/35', why: 'barrel length from the width of the leaf' });
    }
  }
  return { ops };
}
`;
/** The base package of the suite: the test package with its two scripts. */
function scripted() {
  const files = readBase();
  const m = JSON.parse(files.get('factory/manifest.json'));
  m.scripts = [
    { id: 'dispatcher', role: 'dispatcher', path: 'scripts/dispatch.js', rights: ['plan.route'] },
    { id: 'door_fill', role: 'form', form: 'door-sheet', path: 'scripts/door.js', rights: ['plan.fill'] },
  ];
  m.rights = ['forms.fill', 'plan.route', 'plan.fill'];
  m.id = 'conformance-factory';
  m.name = { en: 'Conformance package of the factory module (fictitious)', fr: 'Paquet de conformité du module usine (fictif)' };
  files.set('factory/manifest.json', JSON.stringify(m, null, 2) + '\n');
  files.set('factory/scripts/dispatch.js', DISPATCH);
  files.set('factory/scripts/door.js', DOOR);
  return files;
}
const sha = (text) => sha256HexSync(new TextEncoder().encode(text));
const json = (files, file, change) => { const v = JSON.parse(files.get(file)); change(v); files.set(file, JSON.stringify(v, null, 2) + '\n'); };
const sub = (files, file, from, to) => { const t = files.get(file); if (!t.includes(from)) throw new Error(`${file} does not contain ${from}`); files.set(file, t.replace(from, to)); };

/** Write the folder of a case anew, with its package in `package/`: its files, then the manifest (hashes of what is written, unless `manifest` changes it). */
function writePackage(caseDir, files, { manifest } = {}) {
  fs.rmSync(caseDir, { recursive: true, force: true });
  const dir = path.join(caseDir, 'package');
  for (const [f, text] of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  const t = JSON.parse(files.get('tariff.json')).tariff;
  const m = {
    oqf: '0.3', tariff: { id: t.id, version: t.version }, modules: ['factory'],
    files: [...files.keys()].sort().map((f) => ({ path: f, sha256: sha(files.get(f)) })),
  };
  manifest?.(m);
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2) + '\n');
  return sha(JSON.stringify(m, null, 2) + '\n');
}

// ---- orders ------------------------------------------------------------------------------------------------------------------------
const win = (line, mark, values = {}, quantity = 1) => ({ line, mark, input: { product: 'win_reno', quantity, values: { width: 1200, height: 1400, colour: 'white_9016', glass: 'dg_4_16_4', ...values } } });
const door = (line, mark, values = {}) => ({ line, mark, input: { product: 'door_entry', values: { width: 900, hand: 'left', fanlight: 'yes', fanlight_height: 400, lock: 'multi_5', door_type: 'single', ...values } } });
const shutter = (line, mark, width, motor) => ({ line, mark, input: { product: 'shutter_roller', values: { width }, components: { motor: [{ product: 'motor_basic', values: motor }] } } });
const plain = (line, mark, product, width) => ({ line, mark, input: { product, values: { width } } });

function orderFor(tariff, sha256, items, extra = {}) {
  return {
    oqf: '0.3',
    order: { id: 'D-2026-00417', date: '2026-11-12', reference: 'Smith site' },
    supplier: { id: 'demo' },
    dealer: { id: 'GB-0042', name: 'Northern Shutters' },
    tariff: { id: 'demo_factory', version: '2026.1', ...(sha256 ? { sha256 } : {}) },
    items: items.map((it) => {
      const input = { stage: 'order', quantity: 1, ...it.input };
      return { line: it.line, mark: it.mark, input, result: evaluate(tariff, input) };
    }),
    ...extra,
  };
}

const CASES = {
  'table-merge-and-paging': {
    why: 'A table form: 13 distinct windows and one identical to the first (merged, quantity 2, marks joined) make two pages of 12 lines; the glazing and the RAL colour to complete.',
    items: [
      ...Array.from({ length: 13 }, (_, i) => win(i + 1, `W${String(i + 1).padStart(2, '0')}`, {
        width: 1000 + 10 * i, ...(i === 3 ? { glass: 'dg_acoustic_44_2' } : {}), ...(i === 5 ? { colour: 'special' } : {}), ...(i === 7 ? { colour: 'anthracite_7016' } : {}),
      })),
      win(14, 'W01b', { width: 1000 }),
    ],
  },
  'different-todos-stay-apart': {
    why: 'Two cells to complete that wait for different things stay on two lines, two that wait for the same thing merge.',
    change: (f) => json(f, 'factory/tables/glass_code.json', (t) => { t.rows = [t.rows[0]]; }),
    items: [win(1, 'Salon', { glass: 'dg_acoustic_44_2' }), win(2, 'Chambre', { glass: 'tg_4_12_4_12_4' }), win(3, 'Bureau', { glass: 'dg_acoustic_44_2' })],
  },
  'raw-on-miss-without-a-value': {
    why: 'onMiss raw with a composite key: the first window has no remark, so there is no value to write and the cell is empty with no-value; the second has one and gets the ids of its key values.',
    change: (f) => {
      json(f, 'factory/tables/glass_code.json', (t) => { t.columns.unshift({ id: 'remark', type: 'text' }); t.key = ['remark', 'glass']; t.rows.forEach((r) => r.unshift('plain')); });
      json(f, 'factory/forms/window-reno/mapping.json', (m) => { Object.assign(m.slots.glass, { from: { table: 'glass_code', key: ['remark', 'glass'], column: 'code' }, onMiss: 'raw' }); });
    },
    items: [win(1, 'Salon'), win(2, 'Chambre', { remark: 'frosted' })],
  },
  'pending-order-after-a-form-change': {
    why: 'tariff.contentSha256 of the order decides; its tariff.sha256 is that of an earlier package and is only information.',
    items: [win(1, 'Salon')],
    tariffRef: (hash, contentSha256) => ({ sha256: 'a'.repeat(64), contentSha256 }),
  },
  'target-hash-of-tariff-json': {
    why: 'target.sha256 of the factory manifest is the hash of tariff.json.',
    change: (f) => json(f, 'factory/manifest.json', (m) => { m.target.sha256 = sha(f.get('tariff.json')); }),
    items: [win(1, 'Salon')],
  },
  'sheets-annex-and-form-script': {
    why: 'A sheet form with an annex that follows it (only for the doors that have a fanlight) and a form script that sets the barrel reference or flags it to complete.',
    items: [door(1, 'Front'), door(2, 'Patio', { width: 1050, hand: 'right', fanlight: 'none', lock: 'multi_3', door_type: 'double' }), door(3, 'Side', { lock: 'multi_3', fanlight_height: 300 })],
  },
  'dispatcher-components-and-unserved': {
    why: 'A dispatcher routes a gate, which no form serves, to another form; a motor is served by its own form; a pergola that is not selected and a shutter that no form serves are listed in unserved.',
    items: [
      shutter(1, 'Kitchen shutter', 1000, { torque: 10, brand: 'acme' }), shutter(2, 'Office shutter', 1200, { torque: 20, brand: 'zenith' }),
      plain(3, 'Drive gate', 'gate', 3000), plain(4, 'Pergola', 'pergola', 4000), plain(5, 'Big pergola', 'pergola', 6000),
    ],
  },
  'per-form-documents-in-french': {
    why: 'The request asks for French and one document for each form.',
    request: { locale: 'fr', documents: 'per-form', generatedOn: '2026-12-18' },
    items: [win(1, 'Salon'), win(2, 'Chambre', { glass: 'tg_4_12_4_12_4' }), door(3, 'Entrée', { fanlight: 'none' })],
  },
};
const REQUEST = { locale: 'en', generatedOn: '2026-12-18', documents: 'one' };

const planText = (plan) => canonicalJson(plan) + '\n';

async function main() {
  const planner = await createPlanner();
  // the tariff is the one of the test package; its object is needed to compute the `result` of each item
  const tariff = loadTariff(path.join(BASE, 'tariff.json'));

  // ---- valid ----
  const valid = path.join(OUT, 'valid');
  for (const [name, c] of Object.entries(CASES)) {
    const dir = path.join(valid, name);
    const files = scripted();
    c.change?.(files);
    const hash = writePackage(dir, files);
    const order = orderFor(tariff, hash, c.items);
    if (c.tariffRef) Object.assign(order.tariff, c.tariffRef(hash, tariffContentSha256(path.join(dir, 'package'))));
    const request = c.request ?? REQUEST;
    const pkg = loadFactoryPackage(path.join(dir, 'package'));
    const plan = planner.makePlan(order, pkg, request);
    fs.writeFileSync(path.join(dir, 'order.json'), JSON.stringify(order, null, 2) + '\n');
    fs.writeFileSync(path.join(dir, 'request.json'), JSON.stringify(request, null, 2) + '\n');
    fs.writeFileSync(path.join(dir, 'plan.json'), planText(plan));
    fs.writeFileSync(path.join(dir, 'plan.sha256'), planHash(plan) + '\n');
    console.log(`valid/${name}: ${plan.summary.forms} form(s), ${plan.summary.sheets} page(s), ${plan.summary.todo} to complete`);
  }

  // ---- invalid: rules that the package shows (mode validate) ----
  const invalid = path.join(OUT, 'invalid');
  const cases = [];
  const staticCase = (name, rule, why, change, { also, manifest } = {}) => cases.push({ name, rule, why, mode: 'validate', also, change, manifest });
  const checkCase = (name, rule, why, change, make, { also } = {}) => cases.push({ name, rule, why, mode: 'check', also, change, make });

  staticCase('rule-F1-file-not-listed', 'F1', 'The table lock_code.json is a file of factory/ and is not listed in files of the package manifest.', () => {},
    { manifest: (m) => { m.files = m.files.filter((f) => f.path !== 'factory/tables/lock_code.json'); } });
  staticCase('rule-F1-hash-differs', 'F1', 'The hash of factory/tables/colour_code.json in the package manifest is not the hash of the file.', () => {},
    { manifest: (m) => { m.files.find((f) => f.path === 'factory/tables/colour_code.json').sha256 = '0'.repeat(64); } });
  staticCase('rule-F2-remote-resource', 'F2', 'The template of the fanlight annex loads a picture from an https address.',
    (f) => sub(f, 'factory/forms/door-fanlight/main.liquid', '<section class="oqf-fanlight">', '<section class="oqf-fanlight"><img src="https://example.org/fanlight.svg" alt="">'));
  staticCase('rule-F3-tariff-carries-the-module', 'F3', 'The tariff document has a member x-factory-forms at its root.',
    (f) => json(f, 'tariff.json', (t) => { t['x-factory-forms'] = { note: 'forms of the workshop belong in factory/' }; }));
  staticCase('rule-F4-design-and-template', 'F4', 'The form door-fanlight has both a template and a design.',
    (f) => json(f, 'factory/manifest.json', (m) => { m.forms.find((x) => x.id === 'door-fanlight').design = 'design.json'; }));
  staticCase('rule-F4-check-slot-with-value-source', 'F4', 'The slot has_fanlight of door-sheet is of type check and has a value source: a check slot has a check source and no other.',
    (f) => json(f, 'factory/forms/door-sheet/mapping.json', (m) => { m.slots.has_fanlight.from = { value: 'fanlight' }; }));
  staticCase('rule-F4-follows-loop', 'F4', 'Two annexes follow one another: annex-a follows annex-b and annex-b follows annex-a. They carry only the order reference, so no other rule has anything to say.',
    (f) => {
      const slim = (id, follows) => ({ id, label: { en: id }, layout: 'sheet', follows, path: `forms/${id}/`, template: 'main.liquid', mapping: 'mapping.json', entries: { mode: 'per-unit' }, rights: ['forms.fill'] });
      json(f, 'factory/manifest.json', (m) => { m.forms.push(slim('annex-a', 'annex-b'), slim('annex-b', 'annex-a')); });
      for (const id of ['annex-a', 'annex-b']) {
        f.set(`factory/forms/${id}/main.liquid`, '<section class="oqf-annex"><p>{% slot "ref" %}</p></section>\n');
        f.set(`factory/forms/${id}/mapping.json`, JSON.stringify({ form: id, slots: { ref: { scope: 'order', type: 'text', from: { order: 'order.reference' } } } }, null, 2) + '\n');
      }
    });
  staticCase('rule-F5-unknown-product', 'F5', 'The form window-reno serves a product, win_unknown, that the tariff does not have.',
    (f) => json(f, 'factory/manifest.json', (m) => { m.forms.find((x) => x.id === 'window-reno').serves.products.push('win_unknown'); }));
  staticCase('rule-F6-stale-row', 'F6', 'The table colour_code has a row for a colour, pink, that the tariff no longer has.',
    (f) => json(f, 'factory/tables/colour_code.json', (t) => { t.rows.push(['pink', 'P', 'Pink']); }));
  staticCase('rule-F7-right-not-declared', 'F7', 'The template of door-fanlight writes fields with slot, and the form does not declare the right forms.fill.',
    (f) => json(f, 'factory/manifest.json', (m) => { m.forms.find((x) => x.id === 'door-fanlight').rights = []; }));
  staticCase('rule-F8-forbidden-global', 'F8', 'The dispatcher reads localStorage, which the sandbox does not give.',
    (f) => sub(f, 'factory/scripts/dispatch.js', 'const ops = [];', 'const ops = [];\n  const seen = localStorage;'));
  staticCase('rule-F9-template-reads-the-time', 'F9', 'The template of door-fanlight writes the date of the day.',
    (f) => sub(f, 'factory/forms/door-fanlight/main.liquid', '<p>{% slot "ref" %}</p>', '<p>{% slot "ref" %}</p><p>{{ "now" | date: "%Y-%m-%d" }}</p>'));
  staticCase('rule-F10-amount-in-a-form', 'F10', 'The notes of the window form write an amount.',
    (f) => json(f, 'factory/forms/window-reno/design.json', (d) => { d.notes = { en: 'Deposit of 150 EUR to pay at the order.' }; }));
  staticCase('rule-F10-order-path-reads-a-total', 'F10', 'The slot customer of window-reno reads basket.total, which is not one of the order paths of Part 4 section 4.2.',
    (f) => json(f, 'factory/forms/window-reno/mapping.json', (m) => { m.slots.customer.from = { order: 'basket.total' }; }));
  staticCase('rule-F12-slot-not-declared', 'F12', 'The design of door-sheet draws a slot, finish, that mapping.json does not declare.',
    (f) => json(f, 'factory/forms/door-sheet/design.json', (d) => { d.body.push([{ slot: 'finish', caption: 'Finish', w: 40 }]); }));
  staticCase('rule-F14-script-reaches-the-network', 'F14', 'The dispatcher calls fetch (with a relative path, so that no address is written). The sandbox gives no fetch either, so F8 is reported with it.',
    (f) => sub(f, 'factory/scripts/dispatch.js', 'const ops = [];', 'const ops = [];\n  const reply = fetch("route");'), { also: ['F8'] });

  // ---- invalid: rules that need an order (mode check) ----
  const checkOrder = (items) => (tariff, hash) => ({ order: orderFor(tariff, hash, items) });
  checkCase('rule-F8-operation-rejected', 'F8', 'The form script of door-sheet returns an operation on another form (motor-list); it is rejected and listed, and the check fails.',
    (f) => sub(f, 'factory/scripts/door.js', "form: input.form, unit: path, slot: 'barrel_ref', value:", "form: 'motor-list', unit: path, slot: 'barrel_ref', value:"),
    checkOrder([door(1, 'Front')]));
  checkCase('rule-F13-script-writes-to-the-order', 'F13', 'The dispatcher, which may read the order, writes to it. The order is read only for a script, so the write fails; planning must leave the order as it is, and the failed script is also an F8.',
    (f) => {
      json(f, 'factory/manifest.json', (m) => { m.rights.push('order.read'); m.scripts.find((x) => x.id === 'dispatcher').rights.push('order.read'); });
      sub(f, 'factory/scripts/dispatch.js', 'const ops = [];', 'const ops = [];\n  input.order.order.reference = "changed";');
    }, checkOrder([plain(1, 'Drive gate', 'gate', 3000)]), { also: ['F8'] });
  checkCase('rule-F9-plan-differs', 'F9', 'The plan under test is the expected plan of the order with one value changed (the width of the first window): replayed, it is not identical.',
    () => {}, (tariff, hash, ctx) => {
      const order = orderFor(tariff, hash, [win(1, 'Salon'), win(2, 'Chambre', { width: 1000 })]);
      const plan = JSON.parse(JSON.stringify(ctx.plan(order)));
      plan.forms[0].sheets[0].entries[0].cells.width.value = '1250';
      return { order, plan: planText(plan) };
    });
  checkCase('rule-F11-order-for-another-tariff', 'F11', 'The order carries a tariff.sha256 that is not the hash of the package: it is refused before anything is planned.',
    () => {}, (tariff) => ({ order: orderFor(tariff, 'f'.repeat(64), [win(1, 'Salon')]) }));

  checkCase('rule-F11-content-hash-differs', 'F11', 'tariff.sha256 is the hash of the package but tariff.contentSha256 is not that of its content: contentSha256 decides, and the order is refused.',
    () => {}, (tariff, hash) => {
      const order = orderFor(tariff, hash, [win(1, 'Salon')]);
      order.tariff.contentSha256 = 'f'.repeat(64);
      return { order };
    });

  for (const c of cases) {
    const files = scripted();
    c.change(files);
    const dir = path.join(invalid, c.name);
    const hash = writePackage(dir, files, { manifest: c.manifest });
    fs.writeFileSync(path.join(dir, 'expect.json'), JSON.stringify({ rule: c.rule, mode: c.mode, ...(c.also ? { also: c.also } : {}), why: c.why }, null, 2) + '\n');
    if (c.mode === 'check') {
      const pkg = (() => { try { return loadFactoryPackage(path.join(dir, 'package')); } catch { return null; } })();
      const ctx = { plan: (order) => planner.makePlan(order, pkg, REQUEST) };
      const made = c.make(tariff, hash, ctx);
      fs.writeFileSync(path.join(dir, 'order.json'), JSON.stringify(made.order, null, 2) + '\n');
      fs.writeFileSync(path.join(dir, 'request.json'), JSON.stringify(REQUEST, null, 2) + '\n');
      if (made.plan !== undefined) fs.writeFileSync(path.join(dir, 'plan.json'), made.plan);
    }
    console.log(`invalid/${c.name}`);
  }
}

await main();
