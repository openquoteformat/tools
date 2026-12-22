// conformance.test.js: replays the suite spec/conformance/0.3/factory/ (valid and invalid cases) against the planner and the check.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFactoryPackage, createPlanner, canonicalJson, planHash } from '../src/index.js';
import { validateFactory } from '../src/rules.js';
import { checkFactory } from '../src/check.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'spec', 'conformance', '0.3', 'factory');
const dirs = (d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((n) => fs.statSync(path.join(d, n)).isDirectory()).sort() : []);
const read = (d, f) => fs.readFileSync(path.join(d, f), 'utf8');
let planner;
before(async () => { planner = await createPlanner(); });

test('the suite has valid cases and a case for each rule F1 to F14', () => {
  assert.ok(dirs(path.join(ROOT, 'valid')).length >= 4);
  const rules = new Set(dirs(path.join(ROOT, 'invalid')).map((n) => JSON.parse(read(path.join(ROOT, 'invalid', n), 'expect.json')).rule));
  for (let i = 1; i <= 14; i++) assert.ok(rules.has(`F${i}`), `no invalid case for F${i}`);
});

for (const name of dirs(path.join(ROOT, 'valid'))) {
  test(`valid/${name}: the replayed plan is the expected plan, byte for byte and by hash`, async () => {
    const dir = path.join(ROOT, 'valid', name);
    const pkg = loadFactoryPackage(path.join(dir, 'package'));
    const order = JSON.parse(read(dir, 'order.json'));
    const request = JSON.parse(read(dir, 'request.json'));
    const plan = planner.makePlan(order, pkg, request);
    assert.equal(canonicalJson(plan) + '\n', read(dir, 'plan.json'));
    assert.equal(planHash(plan), read(dir, 'plan.sha256').trim());
    const report = await checkFactory({ order, pkg, request, plan: read(dir, 'plan.json').trimEnd(), validate: true });
    assert.deepEqual(report.violations, [], JSON.stringify(report.violations));
    assert.equal(report.ok, true);
  });
}

for (const name of dirs(path.join(ROOT, 'invalid'))) {
  test(`invalid/${name}: the rule is reported`, async () => {
    const dir = path.join(ROOT, 'invalid', name);
    const expect = JSON.parse(read(dir, 'expect.json'));
    const wanted = [expect.rule, ...(expect.also ?? [])];
    let found;
    if (expect.mode === 'validate') {
      const r = await validateFactory(path.join(dir, 'package'), { overflow: false });
      assert.equal(r.ok, false);
      found = new Set(r.violations.map((v) => v.rule));
    } else {
      const pkg = loadFactoryPackage(path.join(dir, 'package'));
      const order = JSON.parse(read(dir, 'order.json'));
      const request = JSON.parse(read(dir, 'request.json'));
      const given = fs.existsSync(path.join(dir, 'plan.json')) ? read(dir, 'plan.json') : undefined;
      const r = await checkFactory({ order, pkg, request, ...(given !== undefined ? { plan: given } : {}) });
      assert.equal(r.ok, false);
      found = new Set(r.violations.map((v) => v.rule));
    }
    // exactly the rule of the case and the ones it declares in `also`: a case that breaks one rule breaks only that rule
    assert.deepEqual([...found].sort(), [...new Set(wanted)].sort(), `${name}: expected ${wanted.join(', ')}, found ${[...found].join(', ')}`);
  });
}
