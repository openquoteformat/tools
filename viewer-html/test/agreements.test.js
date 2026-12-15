import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { assemblePackage } from '../src/package.js';
import { evaluate, applyConditions } from '../../reader/src/browser.js';
import { agreementDocs, conditionRowsOf, rowsFromConditions, plannedDate, addDays, todayIso, showDate, contextOf, enabledDocs, tryCode, endingBefore, readAgreement, benefitValue, pickLabel } from '../src/agreements.js';
import { conditionsFrom } from '../src/model.js';
import { encodeState, decodeState } from '../src/state.js';
import { SPEC, folder } from './helpers.js';

const files = folder(join(SPEC, 'examples', 'supplier-agreements'));
const pkg = await assemblePackage(files);
const tariff = pkg.tariff;
const docs = agreementDocs(pkg.files).map((x) => ({ ...x, on: true }));
const agr = (more = {}) => ({ docs, codes: [], dealer: '', groups: '', choices: [], delay: 30, date: '', customer: false, ...more });
const item = (market = 'BE', product = 'screen_zip') => evaluate(tariff, { product, market });

test('agreements: the documents of a package are found, and conditions.json fills the form', () => {
  assert.deepEqual(docs.map((d) => d.file), ['agreements/be-autumn-2026.json', 'agreements/client-d0042.json', 'agreements/gold-2026.json', 'agreements/loyalty-2026.json', 'agreements/salon-2026.json']);
  const rows = conditionRowsOf(pkg.files);
  assert.deepEqual(rows.std, { discount: '38.5 + 5', coefficient: '2' });
  assert.deepEqual(conditionsFrom('demo', rows).codes.std, { discounts: ['38.5', '5'], coefficient: '2' });
  assert.deepEqual(rowsFromConditions(null), {});
  assert.equal(conditionRowsOf(new Map()), null);
});

test('agreements: the conditions form reads several discounts in cascade', () => {
  assert.deepEqual(conditionsFrom('s', { a: { discount: '38,5 + 5', coefficient: '2' } }).codes.a, { discounts: ['38.5', '5'], coefficient: '2' });
  assert.equal(conditionsFrom('s', { a: { discount: '0 + 0', coefficient: '1' } }), null);
});

test('agreements: the planned order date is today plus the delay, or the date the visitor chose', () => {
  assert.equal(addDays('2026-10-02', 30), '2026-11-01');
  assert.equal(addDays('2026-12-15', 30), '2027-01-14');
  assert.equal(plannedDate({ today: '2026-10-02', delay: 30 }), '2026-11-01');
  assert.equal(plannedDate({ today: '2026-10-02', delay: 0 }), '2026-10-02');
  assert.equal(plannedDate({ today: '2026-10-02', delay: 30, date: '2026-10-20' }), '2026-10-20');
  assert.equal(plannedDate({ today: '2026-10-02', delay: 'x' }), '2026-11-01');
  assert.equal(todayIso(new Date(2026, 9, 2)), '2026-10-02');
  assert.equal(showDate('2026-10-31', 'en'), '31 Oct 2026');
});

test('agreements: the price follows the planned order date, not today', () => {
  const price = (date) => applyConditions(tariff, item(), conditionsFrom('demo', conditionRowsOf(pkg.files)), { ...contextOf(agr(), { date, market: 'BE' }), agreements: enabledDocs(agr()) });
  assert.equal(price('2026-10-02').lines[0].purchase, '537.51'); // 5 % and 8 % of the same group: the better one, 8 %
  assert.equal(price('2026-11-10').lines[0].purchase, '537.51');
  assert.equal(price('2027-01-10').lines[0].purchase, '584.25'); // every agreement is over
});

test('agreements: a code is accepted, or refused with the reason (unknown, expired, wrong product, wrong dealer)', () => {
  const a = agr();
  const run = (code, ctx, result = item(), as = a) => tryCode(tariff, result, as, code, contextOf(as, ctx));
  const ok = run('automne26', { date: '2026-10-15' });
  assert.equal(ok.status, 'accepted');
  assert.equal(ok.code, 'AUTOMNE26');
  assert.equal(ok.names.length, 1);
  assert.deepEqual(run('AUTOMNE27', { date: '2026-10-15' }), { status: 'refused', reason: 'unknown', code: 'AUTOMNE27' });
  assert.equal(run('AUTOMNE26', { date: '2026-11-02' }).reason, 'out-of-period'); // the offer ended on 31 October
  assert.equal(run('  ', { date: '2026-10-15' }).status, 'empty');
  // another product: the salon offer is on everything, so use the gold agreement's code-free advantage: a dealer-choice one is not a code
  const only = { ...a, docs: docs.filter((d) => d.doc.agreement.id === 'salon-2026') };
  assert.equal(run('AUTOMNE26', { date: '2026-10-15' }, evaluate(tariff, { product: 'awning', market: 'BE' }), only).status, 'accepted');
});

test('agreements: a code for a market, a dealer or a product that does not match is refused for that reason', () => {
  const doc = JSON.parse(JSON.stringify(docs.find((d) => d.doc.agreement.id === 'salon-2026').doc));
  const mk = (patch) => ({ ...agr(), docs: [{ file: 'x.json', on: true, doc: { ...doc, ...patch } }] });
  const run = (as, ctx = {}) => tryCode(tariff, item(), as, 'AUTOMNE26', contextOf(as, { date: '2026-10-15', ...ctx }));
  assert.equal(run(mk({ for: { dealers: ['D-1'] } })).reason, 'not-for-dealer');
  assert.equal(run(mk({ for: { markets: ['FR'] } })).reason, 'not-for-market');
  assert.equal(run(mk({ advantages: [{ ...doc.advantages[0], target: { product: 'awning' } }] })).reason, 'no-target');
  assert.equal(run(mk({ tariff: { id: 'other' } })).reason, 'wrong-tariff');
});

test('agreements: the warning for a promotion that ends before the planned order date', () => {
  const a = agr();
  const day = { today: '2026-10-02', planned: '2026-11-01', market: 'BE' };
  const al = endingBefore(tariff, item(), a, day, 'en');
  assert.deepEqual(al.map((x) => [x.advantage, x.end]), [['autumn-screens', '2026-10-31']]);
  assert.equal(al[0].name, 'Autumn promotion: screens');
  assert.deepEqual(endingBefore(tariff, item(), a, { ...day, planned: '2026-10-20' }, 'en'), []); // the order is launched in time
  assert.deepEqual(endingBefore(tariff, item(), a, { ...day, planned: '2026-10-02' }, 'en'), []); // today
  assert.deepEqual(endingBefore(tariff, item(), agr({ docs: [] }), day, 'en'), []);
  // a promotion that is already over today is not announced as ending
  assert.deepEqual(endingBefore(tariff, item(), a, { today: '2026-11-10', planned: '2026-12-10', market: 'BE' }, 'en').map((x) => x.advantage), []);
});

test('agreements: an agreement loaded by the visitor is checked against the tariff', () => {
  const good = readAgreement('x.json', JSON.stringify(docs[0].doc), tariff);
  assert.equal(good.entry.on, true);
  assert.match(readAgreement('x.json', '{nope', tariff).error, /not JSON/);
  assert.match(readAgreement('x.json', JSON.stringify({ ...docs[0].doc, supplier: 'other' }), tariff).error, /supplier/);
  assert.match(readAgreement('x.json', JSON.stringify({ ...docs[0].doc, advantages: [{ id: 'a', target: { product: 'nothing' }, effect: { waive: true } }] }), tariff).error, /unknown product/);
});

test('agreements: the address keeps the codes, the dealer, the groups, the date and the view', () => {
  const state = { example: 'supplier-agreements', agr: { codes: ['AUTOMNE26'], dealer: 'D-0042', groups: 'gold, silver', choices: ['bonus-box'], date: '2026-10-02', delay: 30, customer: true } };
  const hash = encodeState(state);
  assert.match(hash, /code=AUTOMNE26&dealer=D-0042&group=gold&group=silver&choice=bonus-box&odate=2026-10-02&cview=1/);
  assert.deepEqual(decodeState(hash).agr, { codes: ['AUTOMNE26'], dealer: 'D-0042', groups: 'gold, silver', choices: ['bonus-box'], date: '2026-10-02', customer: true });
  assert.equal(decodeState('#example=window').agr, undefined);
  assert.match(encodeState({ example: 'x', agr: { codes: [], delay: 10 } }), /delay=10/);
  assert.doesNotMatch(encodeState({ example: 'x', agr: { codes: [], delay: 30 } }), /delay/);
});

test('agreements: labels and the value of a benefit', () => {
  assert.equal(pickLabel({ en: 'A', fr: 'B' }, 'fr'), 'B');
  assert.equal(pickLabel({ en: 'A' }, 'fr-BE'), 'A');
  assert.equal(pickLabel('X', 'fr'), 'X');
  assert.equal(pickLabel(undefined, 'fr', 'id'), 'id');
  assert.equal(benefitValue({ effect: 'discount', value: [5] }), '−5 %');
  assert.equal(benefitValue({ effect: 'discount', value: [38.5, 5] }), '−38.5 − 5 %');
  assert.equal(benefitValue({ effect: 'amountOff', value: '50.00' }), '−50.00');
  assert.equal(benefitValue({ effect: 'netPrice', value: '740.00' }), '= 740.00');
  assert.equal(benefitValue({ effect: 'waive', value: true }), '');
});
