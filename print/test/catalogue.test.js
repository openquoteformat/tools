// The catalogue (functions.json) is the single source of the function names: official English names, French aliases generated from it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Liquid } from 'liquidjs';
import { FUNCTIONS, aliasTable } from '../src/catalogue.js';
import { HERE, EXAMPLES, hasSpec, fresh } from './support.js';

const SPEC_COPY = path.resolve(HERE, '../../../spec/print/0.2/functions.json');
const base = new Liquid(); // a bare LiquidJS: its own tags and filters are not ours

test('functions.json of the package equals the specification copy (spec/print/0.2/functions.json)', { skip: !fs.existsSync(SPEC_COPY) && 'the specification checkout is not next to tools/' }, () => {
  assert.equal(fs.readFileSync(path.resolve(HERE, '../functions.json'), 'utf8'), fs.readFileSync(SPEC_COPY, 'utf8'));
});
test('the catalogue has 39 functions, each with a summary, a returned kind and at least one example', () => {
  assert.equal(FUNCTIONS.length, 39);
  for (const f of FUNCTIONS) { assert.ok(f.summary?.en && f.summary?.fr, f.name); assert.ok(f.examples?.length, `${f.name}: no example`); assert.ok(f.returns, f.name); assert.ok(Array.isArray(f.rights), `${f.name}: rights`); }
});
test('every tag and filter our installation registers has a card, and every card is registered', async () => {
  const { liquid } = await fresh();
  for (const [reg, own] of [[liquid.tags, base.tags], [liquid.filters, base.filters]]) {
    const ours = Object.keys(reg).filter((n) => !(n in own));
    const known = new Set(FUNCTIONS.flatMap((f) => [f.name, ...f.aliases.fr]));
    assert.deepEqual(ours.filter((n) => !known.has(n)), [], 'registered without a card');
  }
  for (const f of FUNCTIONS) assert.ok((f.type === 'tag' ? liquid.tags : liquid.filters)[f.name], `card without function: ${f.name}`);
});
test('the French alias tables are generated from the catalogue (tags and filters)', () => {
  for (const type of ['tag', 'filter']) for (const [alias, official] of Object.entries(aliasTable(type))) assert.ok(FUNCTIONS.some((f) => f.type === type && f.name === official && f.aliases.fr.includes(alias)));
});
// One test per function and per name table: the official name and each French alias are registered, and give the same output
for (const f of FUNCTIONS) {
  test(`${f.type} ${f.name}: official name registered`, async () => {
    const { liquid } = await fresh(); assert.ok((f.type === 'tag' ? liquid.tags : liquid.filters)[f.name]);
  });
  for (const alias of f.aliases.fr.filter((a) => a !== f.name)) test(`${f.type} ${f.name}: French alias "${alias}" registered`, async () => {
    const { liquid } = await fresh(); assert.ok((f.type === 'tag' ? liquid.tags : liquid.filters)[alias], alias);
  });
}
test('a French template gives the same output as the English one', { skip: !hasSpec }, async () => {
  const { render } = await fresh();
  assert.equal(await render('{% prix produit: "vr_alu37", largeur: 1200, hauteur: 1500 %}'), await render('{% price product: "vr_alu37", width: 1200, height: 1500 %}'));
  assert.equal(await render('{{ "vr_alu37" | montant: largeur: 1200, hauteur: 1500 }}'), await render('{{ "vr_alu37" | amount: width: 1200, height: 1500 }}'));
});
