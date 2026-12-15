import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyConditions, codeDigest, evaluate, evaluateBasket, loadTariff, matchCodes, normalizeCode, validateAgreement } from '../src/index.js';
import { doc } from './helpers.js';

const here = dirname(fileURLToPath(import.meta.url));
const EX = join(here, '..', '..', '..', 'spec', 'examples', 'supplier-agreements');
const INVALID = join(here, '..', '..', '..', 'spec', 'conformance', '0.1', 'invalid-agreements');
const BIN = join(here, '..', 'bin', 'oqf.js');
const oqf = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));

// A small tariff of our own: a net line, an eco line, a component, a number property.
function tariff(extra) {
  return doc((d) => {
    d.discountCodes = [{ id: 'std' }, { id: 'net' }, { id: 'eco' }];
    d.tariff.id = 't';
    d.supplier.id = 's';
    d.products.k = { label: 'K', lines: [{ id: 'base', kind: 'base', price: '50.00' }] };
    d.products.p = {
      label: 'P',
      properties: [{ id: 'width', type: 'number', default: 1000 }, { id: 'opt', type: 'boolean', price: '30.00' }],
      components: [{ id: 'kid', accepts: ['k'], max: 3 }],
      lines: [
        { id: 'base', kind: 'base', price: '100.00' },
        { id: 'fixed', kind: 'fee', price: '40.00', net: true, discountCode: 'net' },
        { id: 'eco', kind: 'eco', scheme: 'X-ECO', price: '3.00', discountCode: 'eco' },
      ],
    };
    d.ranges = [{ id: 'r', label: 'R', products: ['p'] }];
    extra?.(d);
  });
}
const agreement = (advantages, extra = {}) => ({
  oqf: '0.1', agreement: { id: 'ag', version: '1' }, supplier: 's', tariff: { id: 't' }, advantages, ...extra,
});
const adv = (id, target, effect, more = {}) => ({ id, target, effect, ...more });
const conditions = { oqf: '0.1', supplier: 's', codes: { std: { discounts: ['10'], coefficient: '2' }, '*': { discounts: [], coefficient: '1' } } };
function price(agreements, input = { product: 'p', values: { opt: true } }, context = {}, c = conditions) {
  const t = tariff();
  return applyConditions(t, evaluate(t, input), c, { agreements, ...context });
}
const line = (r, id) => r.lines.find((l) => l.id === id);

test('13.1 the code digest is the SHA-256 of "<agreement id>:<CODE>", the code written in upper case without surrounding spaces', () => {
  assert.equal(codeDigest('salon-2026', ' automne26 '), createHash('sha256').update('salon-2026:AUTOMNE26').digest('hex'));
  assert.equal(normalizeCode('  aBc '), 'ABC');
  const salon = json(join(EX, 'agreements', 'salon-2026.json'));
  assert.deepEqual(matchCodes([salon], 'automne26'), [{ agreement: 'salon-2026' }]);
  assert.deepEqual(matchCodes([salon], 'nothing'), []);
});

test('13.1 without agreements the result is the one of the conditions alone', () => {
  const t = tariff();
  const r = evaluate(t, { product: 'p' });
  assert.deepEqual(applyConditions(t, r, conditions, { agreements: [] }), applyConditions(t, r, conditions));
  assert.throws(() => applyConditions(t, r, null), /codes/);
});

test('13.1 an agreement adds its discounts to the cascade of the conditions, with one rounding', () => {
  // 100.00 x 0.9 x 0.95 x 0.92 = 78.66 (not 100 x 0.9 = 90.00 rounded, then...): the cascade is exact until the end
  const r = price([agreement([adv('a', { all: true }, { discount: [5, 8] })])]);
  assert.equal(line(r, 'base').purchase, '78.66');
  assert.equal(line(r, 'base').sale, '157.32');
  // the study example: 5 % and 8 % in cascade are 12.6 %: 584.25 -> 510.63
  const t = tariff((d) => { d.products.p.lines[0].price = '1000.00'; });
  const c = { oqf: '0.1', supplier: 's', codes: { std: { discounts: ['38.5', '5'], coefficient: '2' } } };
  const res = applyConditions(t, evaluate(t, { product: 'p' }), c, { agreements: [agreement([adv('x', { all: true }, { discount: [5] }), adv('y', { all: true }, { discount: [8] })])] });
  assert.equal(line(res, 'base').purchase, '510.63');
});

test('13.1 the lines of kind eco are never touched, even by an agreement that names them', () => {
  const r = price([agreement([adv('a', { all: true }, { discount: [50] }), adv('b', { discountCode: 'eco' }, { waive: true })])]);
  assert.equal(line(r, 'eco').purchase, '3.00');
  assert.equal('benefits' in line(r, 'eco'), false);
  assert.equal(validateAgreement(agreement([adv('a', { kind: 'eco' }, { waive: true })])).valid, false);
});

test('13.1 a net line takes no discount; only an advantage that names the line can cancel or replace it', () => {
  const r = price([agreement([adv('d', { kind: 'fee' }, { discount: [50] }), adv('o', { kind: 'fee' }, { amountOff: '5.00' }), adv('w', { kind: 'fee' }, { waive: true })])]);
  const fixed = line(r, 'fixed');
  assert.equal(fixed.purchase, '40.00');
  assert.deepEqual(fixed.benefits.map((b) => `${b.advantage} ${b.reason}`), ['d net-line', 'o net-line', 'w net-line']);
  const named = price([agreement([adv('w', { line: 'fixed' }, { waive: true })])]);
  assert.equal(line(named, 'fixed').purchase, '0.00');
  const replaced = price([agreement([adv('n', { line: 'fixed' }, { netPrice: '25.00' })])]);
  assert.equal(line(replaced, 'fixed').purchase, '25.00');
  assert.equal(line(replaced, 'fixed').sale, '25.00'); // the coefficient of the code 'net' is 1
});

test('13.1 amountOff never goes below zero, and it runs in the order of processing (priority, then the files)', () => {
  const low = price([agreement([adv('a', { line: 'base' }, { amountOff: '500.00' })])]);
  assert.equal(line(low, 'base').purchase, '0.00');
  // base 90.00 after the conditions: -10.00 then -10 % = 72.00, but -10 % then -10.00 = 71.00
  const order = (p1, p2) => price([agreement([adv('off', { line: 'base' }, { amountOff: '10.00' }, { priority: p1 }), adv('pct', { line: 'base' }, { discount: [10] }, { priority: p2 })])]);
  assert.equal(line(order(0, 1), 'base').purchase, '72.00');
  assert.equal(line(order(1, 0), 'base').purchase, '71.00');
  assert.equal(line(order(0, 0), 'base').purchase, '72.00'); // same priority: the order of the file
});

test('13.1 exclusive wins over everything and best keeps the better one only; a net price beats a discount whatever the order', () => {
  const r = price([agreement([
    adv('a', { line: 'base' }, { discount: [5] }),
    adv('net', { line: 'base' }, { netPrice: '60.00' }, { combine: { mode: 'exclusive' } }),
    adv('b', { line: 'base' }, { discount: [20] }, { combine: { mode: 'best', group: 'g' } }),
    adv('c', { line: 'base' }, { amountOff: '3.00' }, { combine: { mode: 'best', group: 'g' } }),
  ])]);
  assert.equal(line(r, 'base').purchase, '60.00');
  assert.deepEqual(line(r, 'base').benefits.map((b) => `${b.advantage} ${b.status} ${b.reason ?? ''}`.trim()), ['a refused exclusive', 'net applied', 'b refused exclusive', 'c refused exclusive']);
  const best = price([agreement([adv('b', { line: 'base' }, { discount: [20] }, { combine: { mode: 'best', group: 'g' } }), adv('c', { line: 'base' }, { amountOff: '30.00' }, { combine: { mode: 'best', group: 'g' } })])]);
  assert.equal(line(best, 'base').purchase, '60.00'); // 90 - 30 beats 90 x 0.8 = 72
  const net = price([agreement([adv('n', { line: 'base' }, { netPrice: '70.00' }, { priority: 5 }), adv('d', { line: 'base' }, { discount: [50] })])]);
  assert.equal(line(net, 'base').purchase, '70.00');
  assert.equal(line(net, 'base').benefits.find((b) => b.advantage === 'd').reason, 'net-price');
});

test('13.1 a message changes no price; it is in the trace of the lines it reaches', () => {
  const r = price([agreement([adv('m', { line: 'base' }, { message: { en: 'Hello', fr: 'Bonjour' } }, { visibility: 'customer' })])], undefined, { language: 'fr' });
  assert.equal(line(r, 'base').purchase, '90.00');
  assert.deepEqual(line(r, 'base').benefits[0], { agreement: 'ag', advantage: 'm', effect: 'message', value: 'Bonjour', visibility: 'customer', status: 'applied' });
});

test('13.1 the targets: product, range, property and value, semantic prefix, discount code, kind, component instances', () => {
  const t = tariff((d) => {
    d.products.p.properties.push({ id: 'drive', type: 'choice', semantic: 'operation', default: 'hand', values: [{ id: 'hand', label: 'Hand' }, { id: 'radio', label: 'Radio', semantic: 'operation.motor.radio', price: '80.00' }] });
  });
  const input = { product: 'p', values: { opt: true, drive: 'radio' }, components: { kid: [{ product: 'k' }] } };
  const run = (target) => {
    const r = applyConditions(t, evaluate(t, input), conditions, { agreements: [agreement([adv('x', target, { discount: [50] })])] });
    const ids = (n) => [...n.lines.filter((l) => l.benefits?.some((b) => b.advantage === 'x' && b.status === 'applied')).map((l) => l.id), ...n.components.flatMap((c) => c.instances.flatMap((i) => ids(i).map((x) => `${c.id}.${x}`)))];
    return ids(r);
  };
  assert.deepEqual(run({ product: 'k' }), ['kid.base']);
  assert.deepEqual(run({ range: 'r' }), ['base', 'opt', 'drive']); // the range holds p, not k: the options of p are lines of p too
  assert.deepEqual(run({ property: 'drive' }), ['drive']);
  assert.deepEqual(run({ property: 'drive', value: 'radio' }), ['drive']);
  assert.deepEqual(run({ property: 'drive', value: 'hand' }), []);
  assert.deepEqual(run({ semantic: 'operation.motor' }), ['drive']);
  assert.deepEqual(run({ semantic: 'operation.mot' }), []); // whole segments only
  assert.deepEqual(run({ kind: 'option' }), ['opt', 'drive']);
  assert.deepEqual(run({ discountCode: 'std', kind: 'base' }), ['base', 'kid.base']);
});

test('13.1 `when` reads the properties, the quantity and the market of the item', () => {
  const t = tariff();
  const run = (cond, input) => applyConditions(t, evaluate(t, input), conditions, { agreements: [agreement([adv('x', { line: 'base' }, { discount: [10] }, { when: cond })])] });
  assert.equal(line(run('width >= 2000', { product: 'p', values: { width: 2500 } }), 'base').purchase, '81.00');
  assert.equal(line(run('width >= 2000', { product: 'p', values: { width: 1500 } }), 'base').purchase, '90.00');
  assert.equal(line(run('quantity > 1', { product: 'p', quantity: 2 }), 'base').purchase, '81.00');
});

test('13.1 a net price from a table that has no cell does not apply: the normal calculation goes on', () => {
  const a = agreement([adv('n', { line: 'base' }, { netPrice: { grid: 'g', at: ['width'] } })], {
    tables: { g: { type: 'grid', axes: [{ id: 'w', values: [500, 1000], lookup: 'exact' }], values: ['70.00', null] } },
  });
  assert.equal(line(price([a], { product: 'p', values: { width: 500 } }), 'base').purchase, '70.00');
  const none = price([a], { product: 'p', values: { width: 1000 } });
  assert.equal(line(none, 'base').purchase, '90.00');
  assert.deepEqual(none.agreements[0].inactive, [{ advantage: 'n', reason: 'no-price' }]);
});

test('13.1 who an agreement is for: dealer, groups, market, tariff and version, activation', () => {
  const run = (head, context) => price([agreement([adv('x', { line: 'base' }, { discount: [10] })], head)], { product: 'p', market: 'BE' }, context).agreements[0];
  assert.equal(run({ for: { dealers: ['D1'] } }, { dealer: 'D1' }).status, 'active');
  assert.equal(run({ for: { dealers: ['D1'] } }, { dealer: 'D2' }).reason, 'not-for-dealer');
  assert.equal(run({ for: { dealers: ['D1'] } }, {}).reason, 'not-for-dealer');
  assert.equal(run({ for: { groups: ['gold', 'silver'] } }, { groups: ['silver'] }).status, 'active');
  assert.equal(run({ for: { groups: ['gold'] } }, { groups: ['bronze'] }).reason, 'not-for-group');
  assert.equal(run({ for: { markets: ['BE', 'LU'] } }, {}).status, 'active');
  assert.equal(run({ for: { markets: ['FR'] } }, {}).reason, 'not-for-market');
  assert.equal(run({ for: { markets: ['BE'] } }, { market: 'FR' }).reason, 'not-for-market');
  assert.equal(run({ tariff: { id: 't', versions: ['1'] } }, {}).status, 'active');
  assert.equal(run({ tariff: { id: 't', versions: ['9'] } }, {}).reason, 'wrong-tariff');
  assert.equal(run({ tariff: { id: 'other' } }, {}).reason, 'wrong-tariff');
  // a code, the choice of the dealer
  const code = { activation: { mode: 'code', codeSha256: codeDigest('ag', 'GO') } };
  assert.equal(run(code, {}).reason, 'code-missing');
  assert.equal(run(code, { codes: ['x', ' go'] }).status, 'active');
  assert.equal(run({ activation: { mode: 'dealer-choice' } }, {}).reason, 'not-chosen');
  assert.equal(run({ activation: { mode: 'dealer-choice' } }, { choices: ['ag'] }).status, 'active');
});

test('13.1 the dates: the period is declared, the date is given by the program, both ends are included', () => {
  const a = agreement([adv('x', { line: 'base' }, { discount: [10] }, { period: { from: '2026-10-01', to: '2026-10-31' } })], { agreement: { id: 'ag', version: '1', validFrom: '2026-09-01', validTo: '2026-12-31' } });
  const on = (date) => price([a], undefined, { date }).agreements[0];
  assert.deepEqual(on('2026-10-01').applied, ['x']);
  assert.deepEqual(on('2026-10-31').applied, ['x']);
  assert.deepEqual(on('2026-11-01').inactive, [{ advantage: 'x', reason: 'out-of-period' }]);
  assert.equal(on('2027-01-01').reason, 'out-of-period');
  assert.equal(on('2026-10-31').appliedOn, '2026-10-31');
  assert.throws(() => price([a]), /date is needed/);
  assert.throws(() => price([a], undefined, { date: '2026-02-30' }), /date of the calendar/);
  // no period anywhere: no date needed
  assert.equal(price([agreement([adv('x', { line: 'base' }, { discount: [10] })])]).agreements[0].status, 'active');
});

test('13.1 an agreement of another supplier, or an invalid one, is refused', () => {
  assert.throws(() => price([agreement([adv('x', { all: true }, { waive: true })], { supplier: 'other' })]), /from supplier 'other', the tariff is from 's'/);
  assert.throws(() => price([{ oqf: '0.1' }]), /invalid agreement/);
});

test('13.1 a basket: lines of the basket are targeted by id, the items by their own lines; `when` reads the basket', () => {
  const t = tariff((d) => { d.basketLines = [{ id: 'carriage', label: 'Carriage', price: '30.00', discountCode: 'std' }]; });
  const basket = evaluateBasket(t, { items: [{ product: 'p' }, { product: 'p' }] });
  const a = agreement([
    adv('free', { basketLine: 'carriage' }, { waive: true }, { when: 'count_of(items, width >= 0) >= 2' }),
    adv('five', { all: true }, { discount: [5] }),
  ]);
  const r = applyConditions(t, basket, conditions, { agreements: [a] });
  assert.equal(r.lines[0].purchase, '0.00');
  assert.deepEqual(r.lines[0].benefits.map((b) => `${b.advantage} ${b.status} ${b.reason ?? ''}`.trim()), ['free applied', 'five refused waived']);
  assert.equal(r.items[0].lines[0].purchase, '85.50');
  assert.deepEqual(r.agreements[0].applied, ['free', 'five']);
  const one = applyConditions(t, evaluateBasket(t, { items: [{ product: 'p' }] }), conditions, { agreements: [a] });
  assert.equal(one.lines[0].purchase, '25.65'); // 30 x 0.9 x 0.95: the condition of 'free' is false, the 5 % of 'five' reaches the carriage too
  assert.deepEqual(one.agreements[0].inactive, [{ advantage: 'free', reason: 'condition-false' }]);
  assert.deepEqual(one.agreements[0].applied, ['five']);
});

test('13.1 every invalid agreement of the conformance suite is refused for the reason in its name', () => {
  const t = loadTariff(join(EX, 'tariff.json'));
  const expected = {
    'rule-12-amount-off-negative.json': /amountOff: an amount above 0/,
    'rule-12-best-without-group.json': /combine\.group: the mode 'best' needs a 'group'/,
    'rule-12-code-without-hash.json': /activation\.codeSha256: a 'code' activation needs/,
    'rule-12-discount-above-100.json': /discount\[0\]: a percentage above 0 and at most 100/,
    'rule-12-duplicate-advantage-id.json': /advantages\[1\]\.id: duplicate advantage id 'a1'/,
    'rule-12-expression-syntax.json': /advantages\[0\]\.when: expression/,
    'rule-12-grid-arity.json': /netPrice\.at: the grid has 2 axis\(es\) but 'at' has 1/,
    'rule-12-group-without-best.json': /combine\.group: a 'group' belongs to the mode 'best'/,
    'rule-12-impossible-date.json': /agreement\.validTo: must be a date of the calendar/,
    'rule-12-no-effect.json': /effect: an effect has exactly one of/,
    'rule-12-other-supplier.json': /supplier: this agreement is from supplier 'other', the tariff is from 'demo'/,
    'rule-12-other-tariff.json': /tariff\.id: this agreement is for the tariff 'other_tariff'/,
    'rule-12-period-from-after-to.json': /period\.from: from \(2026-11-01\) is after to \(2026-10-01\)/,
    'rule-12-target-all-with-other.json': /target: 'all' stands alone/,
    'rule-12-target-basket-line-with-item-member.json': /target\.basketLine: a basket line cannot be combined/,
    'rule-12-target-eco-kind.json': /target\.kind: an agreement never touches an eco line/,
    'rule-12-target-empty.json': /target: a target needs at least one member/,
    'rule-12-target-value-without-property.json': /target\.value: 'value' needs 'property'/,
    'rule-12-two-effects.json': /effect: an effect has exactly one of/,
    'rule-12-unknown-basket-line.json': /target\.basketLine: unknown basket line 'nothing'/,
    'rule-12-unknown-discount-code.json': /target\.discountCode: unknown discount code 'nothing'/,
    'rule-12-unknown-market.json': /for\.markets\[0\].*'UK'/,
    'rule-12-unknown-member.json': /advantages\[0\]\.discount: unknown member 'discount'/,
    'rule-12-unknown-product.json': /target\.product: unknown product 'nothing'/,
    'rule-12-unknown-property-value.json': /target\.value: unknown value 'green'/,
    'rule-12-unknown-range.json': /target\.range: unknown range 'nothing'/,
    'rule-12-unknown-table.json': /netPrice\.grid: unknown table 'nothing'/,
    'rule-12-visibility-value.json': /visibility: must be 'dealer' or 'customer'/,
  };
  assert.deepEqual(readdirSync(INVALID).sort(), Object.keys(expected).sort());
  for (const [name, re] of Object.entries(expected)) {
    const v = validateAgreement(json(join(INVALID, name)), t);
    assert.equal(v.valid, false, name);
    assert.match(v.errors.map((e) => `${e.path}: ${e.message}`).join('\n'), re, name);
  }
  const r = oqf('agreement', join(INVALID, 'rule-12-unknown-product.json'), join(EX, 'tariff.json')); // the command line, once
  assert.equal(r.status, 1);
  assert.match(r.stdout, /INVALID/);
  assert.match(r.stderr, /unknown product 'nothing'/);
});

test('cli: oqf agreement validates, oqf price applies conditions and agreements', () => {
  const ok = oqf('agreement', join(EX, 'agreements', 'be-autumn-2026.json'), join(EX, 'tariff.json'));
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /valid \(0 warning/);
  assert.equal(oqf('agreement').status, 2);
  assert.equal(oqf('price', join(EX, 'tariff.json'), join(EX, 'cases.json')).status, 2); // neither conditions nor agreement: usage
});
