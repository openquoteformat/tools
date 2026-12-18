// Shared helpers of the tests: the fixture package, orders whose `result` is computed by the reader, and the schemas of the format.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { evaluate } from '@openquoteformat/reader';
import { loadFactoryPackage } from '../src/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const PKG_DIR = path.join(here, 'fixtures', 'pkg');
export const SCHEMAS = path.join(here, '..', '..', '..', 'spec', 'schemas', '0.3');

/** The fixture package, read once. Tests that change it work on `structuredClone` of its parts (the tariff is shared). */
export const pkg = loadFactoryPackage(PKG_DIR);

/** A copy of the package whose factory manifest, forms or tables a test may change. The tariff is shared. */
export function pkgWith(change) {
  const copy = { ...pkg, factory: structuredClone(pkg.factory) };
  change(copy.factory);
  return copy;
}

/**
 * An order for the fixture tariff. Each item is `{ line, mark?, input }` (`input.stage` is `order`); its `result` is the reader's.
 * @param {{ line: number, mark?: string, input: object }[]} items
 * @param {object} [over] members of the order to replace (`tariff`, `dealer`, ...)
 */
export function buildOrder(items, over = {}) {
  return {
    oqf: '0.3',
    order: { id: 'D-2026-00417', date: '2026-11-12', reference: 'Smith site' },
    supplier: { id: 'demo' },
    dealer: { id: 'GB-0042', name: 'Northern Shutters' },
    tariff: { id: 'demo_factory', version: '2026.1', sha256: pkg.tariffSha256 },
    items: items.map((it) => {
      const input = { stage: 'order', quantity: 1, ...it.input };
      return { line: it.line, ...(it.mark !== undefined ? { mark: it.mark } : {}), input, result: evaluate(pkg.tariff, input) };
    }),
    ...over,
  };
}

export const win = (line, mark, values = {}, quantity = 1) => ({ line, mark, input: { product: 'win_reno', quantity, values: { width: 1200, height: 1400, colour: 'white_9016', glass: 'dg_4_16_4', ...values } } });
export const door = (line, mark, values = {}) => ({ line, mark, input: { product: 'door_entry', values: { width: 900, hand: 'left', fanlight: 'yes', fanlight_height: 400, lock: 'multi_5', door_type: 'single', ...values } } });
export const shutter = (line, mark, quantity = 1, motor = { torque: 10, brand: 'acme' }) => ({ line, mark, input: { product: 'shutter_roller', quantity, values: { width: 1000 }, components: motor ? { motor: [{ product: 'motor_basic', values: motor }] } : {} } });

/** The order of section 6.7 (adapted to the fixture): three windows, an entrance door with a fanlight. */
export function sampleOrder() {
  return buildOrder([
    win(1, 'Living room'),
    win(2, 'Bedroom 1'),
    win(3, 'Office', { glass: 'dg_acoustic_44_2' }),
    door(4, 'Entrance'),
  ]);
}

/** ajv over the schemas of the format 0.3 (strict, as spec/schemas/0.3/check.mjs does). */
const require = createRequire(import.meta.url);
const Ajv2020 = require('ajv/dist/2020.js');
let ajv = null;
export function validator(name) {
  if (!ajv) {
    ajv = new Ajv2020({ strict: true, allowUnionTypes: true, allErrors: true });
    for (const f of fs.readdirSync(SCHEMAS).filter((x) => x.endsWith('.schema.json'))) ajv.addSchema(JSON.parse(fs.readFileSync(path.join(SCHEMAS, f), 'utf8')));
  }
  const v = ajv.getSchema(`https://openquoteformat.github.io/spec/schemas/0.3/${name}.schema.json`);
  return (doc) => ({ ok: v(doc) === true, errors: (v.errors ?? []).map((e) => `${e.instancePath} ${e.message}`) });
}

/** Find the plan entry of a form that holds a unit. */
export const formOf = (plan, id) => plan.forms.find((f) => f.form === id);
export const entriesOf = (plan, id) => formOf(plan, id).sheets.flatMap((s) => s.entries);
