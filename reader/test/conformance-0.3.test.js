// The cases of spec/conformance/0.3 about packages, conditions, agreements and orders (see its README; factory/ and print/ belong to those tools).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkOrder, compareResults, loadTariff, orderItem, tariffContentSha256, validateAgreement, validateConditions, validateTariff } from '../src/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const SUITE = join(here, '..', '..', '..', 'spec', 'conformance', '0.3');
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));

/** The tariff of `package/`, loaded and valid. */
function pkg(dir) {
  const tariff = loadTariff(join(dir, 'package'));
  assert.deepEqual(validateTariff(tariff).errors, []);
  return tariff;
}

/** Each action of the README: throws when it fails; returns what `notes` is read from. */
const ACTIONS = {
  load: (dir) => pkg(dir),
  conditions: (dir) => assert.deepEqual(validateConditions(json(join(dir, 'conditions.json')), json(join(dir, 'tariff.json'))).errors, []),
  agreement: (dir) => assert.deepEqual(validateAgreement(json(join(dir, 'agreement.json')), json(join(dir, 'tariff.json'))).errors, []),
  'check-order': (dir) => {
    const sha256 = createHash('sha256').update(readFileSync(join(dir, 'package', 'manifest.json'))).digest('hex');
    const res = checkOrder(pkg(dir), json(join(dir, 'order.json')), { sha256, contentSha256: tariffContentSha256(join(dir, 'package')) });
    assert.deepEqual(res.issues, []);
    return res;
  },
  'order-item': (dir) => {
    const made = orderItem(pkg(dir), json(join(dir, 'input.json')), { conditions: json(join(dir, 'conditions.json')) });
    if (!existsSync(join(dir, 'item.json'))) return;
    const item = json(join(dir, 'item.json'));
    assert.deepEqual(made.input, item.input);
    assert.deepEqual(compareResults(item.result, made.result), []);
    assert.equal(made.result.currency, item.result.currency);
  },
};

/** Cases whose only fault was a version that this reader now knows. */
const KNOWN_SINCE = ['agreements/refused/version-0.4', 'conditions/refused/version-0.4', 'orders/refused/version-0.4', 'packages/refused/unknown-catalogue-version'];
let count = 0;
for (const kind of ['packages', 'conditions', 'agreements', 'orders']) {
  for (const side of ['valid', 'refused']) {
    const root = join(SUITE, kind, side);
    if (!existsSync(root)) continue;
    for (const name of readdirSync(root).sort()) {
      const dir = join(root, name);
      const expect = json(join(dir, 'expect.json'));
      count++;
      test(`conformance 0.3 ${kind}/${side}/${name}`, () => {
        const run = () => ACTIONS[expect.action](dir);
        // a document marked 0.4 was of an unknown version for a reader of 0.3; a reader of 0.4 reads it (spec/conformance/0.4/README.md)
        if (KNOWN_SINCE.includes(`${kind}/${side}/${name}`)) return assert.doesNotThrow(run);
        if (side === 'refused') return assert.throws(run);
        const res = run();
        if (expect.notes) assert.ok(res.notes.length > 0, 'a note is expected');
        return undefined;
      });
    }
  }
}

test('the suite of 0.3 is there', { skip: !existsSync(SUITE) }, () => assert.ok(count > 0));
