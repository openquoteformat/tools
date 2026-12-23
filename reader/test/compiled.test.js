// The compiled mode gives exactly the results of the interpreter: the conformance suite, the examples, random configurations,
// a compiled tariff written and read back, catalogues, languages and markets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadTariff, evaluate, describe, compileTariff, serializeCompiled, loadCompiled, peekCompiled, isCompiledCurrent, packageHash, COMPILE_PHASES, catalogueFor, listForMarket } from '../src/index.js';
import { baseDoc } from './helpers.js';
import { conformanceSuites, exampleSuites, randomInput, rng, SPEC } from './compiled-helpers.js';

/** What a call gives: its value, or the error it raises (class, message and issues). */
function outcome(fn) {
  try {
    return { value: fn() };
  } catch (e) {
    return { error: { name: e.name, message: e.message, issues: e.issues ?? e.errors } };
  }
}

/** Same outcome from the interpreter, the compiled tariff and the tariff written and read back. */
function sameEverywhere(label, tariff, compiled, reloaded, input, options) {
  const expected = outcome(() => evaluate(tariff, input, options));
  assert.deepStrictEqual(outcome(() => compiled.evaluate(input, options)), expected, `${label}: compiled`);
  assert.deepStrictEqual(outcome(() => reloaded.evaluate(input, options)), expected, `${label}: reloaded`);
  return expected;
}

async function prepare(path) {
  const tariff = loadTariff(path);
  const compiled = await compileTariff(tariff);
  const reloaded = loadCompiled(serializeCompiled(compiled));
  return { tariff, compiled, reloaded };
}

let conformanceCount = 0;
let exampleCount = 0;

for (const suite of conformanceSuites()) {
  test(`conformance ${suite.name}: compiled = interpreter on every case`, async () => {
    const { tariff, compiled, reloaded } = await prepare(suite.path);
    assert.ok(suite.cases.length > 0);
    for (const c of suite.cases) {
      const e = sameEverywhere(`${suite.name}/${c.id}`, tariff, compiled, reloaded, c.input, { catalogues: c.catalogues });
      assert.ok(e.value || e.error);
      conformanceCount++;
    }
  });
}

for (const suite of exampleSuites()) {
  test(`example ${suite.name}: compiled = interpreter on the cases and on 200 random configurations`, async () => {
    const { tariff, compiled, reloaded } = await prepare(suite.path);
    for (const c of suite.cases) {
      sameEverywhere(`${suite.name}/${c.id}`, tariff, compiled, reloaded, c.input, { catalogues: c.catalogues });
      exampleCount++;
    }
    const r = rng(20261204);
    const products = Object.keys(tariff.document.products);
    let errors = 0;
    for (let i = 0; i < 200; i++) {
      const input = randomInput(tariff, r, r.pick(products));
      const e = sameEverywhere(`${suite.name} random #${i} ${JSON.stringify(input)}`, tariff, compiled, reloaded, input);
      if (e.error) errors++;
    }
    assert.ok(errors < 100, `too many refused inputs (${errors}): the generator is not producing configurations`);
  });
}

test('the same compiled tariff answers many different inputs in a row (no state leaks from one evaluation to the next)', async () => {
  const { tariff, compiled } = await prepare(join(SPEC, 'examples', 'pergola', 'tariff.json'));
  const r = rng(7);
  const products = Object.keys(tariff.document.products);
  const inputs = Array.from({ length: 60 }, () => randomInput(tariff, r, r.pick(products)));
  const first = inputs.map((i) => outcome(() => compiled.evaluate(i)));
  const again = [...inputs].reverse().map((i) => outcome(() => compiled.evaluate(i))).reverse();
  assert.deepStrictEqual(again, first);
  assert.deepStrictEqual(first, inputs.map((i) => outcome(() => evaluate(tariff, i))));
});

test('results do not share objects with the compiled tariff: changing one result changes nothing else', async () => {
  const { compiled } = await prepare(join(SPEC, 'examples', 'bicycle', 'tariff.json'));
  const input = { product: Object.keys(compiled.tariff.document.products)[0] };
  const a = compiled.evaluate(input);
  a.lines.length = 0;
  a.properties[0].value = 'changed';
  a.messages.push({ code: 'x' });
  assert.deepStrictEqual(compiled.evaluate(input), evaluate(compiled.tariff, input));
});

test('errors: an invalid input is refused with the same error as the interpreter', async () => {
  const { tariff, compiled, reloaded } = await prepare(join(SPEC, 'examples', 'window', 'tariff.json'));
  const product = Object.keys(tariff.document.products)[0];
  for (const input of [undefined, null, 3, {}, { product: 3 }, { product: 'nope' }, { product, stage: 'x' }, { product, quantity: 0 }, { product, quantity: -1 }, { product, language: 'fr_BE' }, { product, market: 'EU' }, { product, market: null }]) {
    const e = sameEverywhere(`input ${JSON.stringify(input)}`, tariff, compiled, reloaded, input);
    if (input?.market !== null) assert.ok(e.error, JSON.stringify(input));
  }
});

test('an invalid tariff compiles, and is refused at evaluation with the interpreter error', async () => {
  const doc = JSON.parse(readFileSync(join(SPEC, 'examples', 'bicycle', 'tariff.json'), 'utf8'));
  doc.products[Object.keys(doc.products)[0]].computed = [{ id: 'broken', expr: 'nonexistent_name + 1' }];
  const tariff = loadTariff(doc);
  const compiled = await compileTariff(tariff);
  assert.equal(compiled.valid, false);
  const reloaded = loadCompiled(serializeCompiled(compiled));
  const input = { product: Object.keys(doc.products)[0] };
  const e = sameEverywhere('invalid', tariff, compiled, reloaded, input);
  assert.match(e.error.message, /the tariff is invalid/);
});

test('catalogue layers: same texts as the interpreter, layers checked the same way, remembered per layer', async () => {
  const { tariff, compiled } = await prepare(join(SPEC, 'examples', 'window', 'tariff.json'));
  const product = Object.keys(tariff.document.products)[0];
  const layer = { oqf: '0.1', language: 'fr-BE', messages: { [`products.${product}.label`]: 'Produit de test' } };
  const bad = { oqf: '0.1', language: 'fr-BE', messages: { 'no.such.key': 'x' } };
  const input = { product, language: 'fr-BE' };
  const opts = { catalogues: [layer] };
  assert.deepStrictEqual(compiled.evaluate(input, opts), evaluate(tariff, input, opts));
  assert.deepStrictEqual(compiled.evaluate(input, opts), evaluate(tariff, input, opts)); // second time: from the remembered layer
  assert.deepStrictEqual(outcome(() => compiled.evaluate(input, { catalogues: [bad] })), outcome(() => evaluate(tariff, input, { catalogues: [bad] })));
  assert.deepStrictEqual(outcome(() => compiled.evaluate(input, { catalogues: ['text'] })), outcome(() => evaluate(tariff, input, { catalogues: ['text'] })));
});

test('catalogue: listCatalogue = catalogueFor, over markets and languages; description = describe', async () => {
  for (const suite of [...exampleSuites(), ...conformanceSuites().filter((s) => ['market-restrictions', 'translation-catalogues', 'ranges-descriptions-visual'].includes(s.name))]) {
    const { tariff, compiled, reloaded } = await prepare(suite.path);
    const doc = tariff.document;
    const markets = [undefined, null, 'BE', 'FR', 'XX', ...(doc.tariff.markets ?? [])];
    const languages = [undefined, 'en', 'fr-BE', 'nl-BE', 'de', ...(doc.tariff.languages ?? [])];
    for (const m of markets) {
      for (const l of languages) {
        const expected = catalogueFor(tariff, m, l);
        assert.deepStrictEqual(compiled.listCatalogue(m, l), expected, `${suite.name} ${m} ${l}`);
        assert.deepStrictEqual(reloaded.listCatalogue(m, l), expected, `${suite.name} ${m} ${l} (reloaded)`);
      }
    }
    // the same entries as listForMarket
    const flat = (e) => [e.id, e.available, e.mode];
    const walk = (rs) => rs.flatMap((r) => [flat(r), ...(r.products ?? []).map(flat), ...walk(r.ranges ?? [])]);
    const dm = doc.tariff.defaultMarket ?? null;
    assert.deepStrictEqual([...walk(compiled.listCatalogue(dm).ranges), ...compiled.listCatalogue(dm).products.map(flat)], [...walk(listForMarket(tariff, dm).ranges), ...listForMarket(tariff, dm).products.map(flat)]);
    for (const p of Object.values(doc.products)) {
      for (const v of ['default', 'simple', 'detailed', 'factory']) {
        for (const l of [undefined, 'fr-BE', 'nl-BE']) {
          assert.equal(compiled.describe(p, v, l), describe(p, v, l, tariff));
          assert.equal(compiled.describe(p, v, l), describe(p, v, l, tariff)); // remembered
        }
      }
    }
  }
});

test('translations: the languages of the tariff give the same texts, with and without the extra layer', async () => {
  const { tariff, compiled, reloaded } = await prepare(join(SPEC, 'conformance', '0.1', 'valid', 'translation-catalogues'));
  const r = rng(99);
  const products = Object.keys(tariff.document.products);
  const langs = [undefined, ...(tariff.document.tariff.languages ?? []), 'fr-BE', 'nl', 'it'];
  for (let i = 0; i < 120; i++) {
    const input = { ...randomInput(tariff, r, r.pick(products)), language: r.pick(langs) };
    if (input.language === undefined) delete input.language;
    sameEverywhere(`translations #${i}`, tariff, compiled, reloaded, input);
  }
});

test('serialisation: header, hash, version check, invalidation', async () => {
  const { tariff, compiled } = await prepare(join(SPEC, 'examples', 'entrance-door', 'tariff.json'));
  const bytes = serializeCompiled(compiled);
  assert.ok(bytes instanceof Uint8Array);
  const header = peekCompiled(bytes);
  assert.equal(header.format, 'oqf-compiled');
  assert.equal(header.packageHash, compiled.packageHash);
  assert.equal(header.packageHash, await packageHash(tariff));
  assert.match(header.packageHash, /^[0-9a-f]{64}$/);
  assert.equal(isCompiledCurrent(bytes, await packageHash(tariff)), true);
  assert.equal(isCompiledCurrent(bytes, 'f'.repeat(64)), false);
  assert.equal(isCompiledCurrent(new Uint8Array([1, 2, 3]), 'x'), false);
  // another version of the reader: refused, to be compiled again
  const other = new TextDecoder().decode(bytes).replace('"readerVersion":"0.4.0-draft"', '"readerVersion":"9.9.9"');
  assert.throws(() => loadCompiled(other), /compile the tariff again/);
  assert.equal(isCompiledCurrent(other, compiled.packageHash), false);
  // a modified tariff has another hash
  const changed = structuredClone(tariff.document);
  changed.tariff.version = `${changed.tariff.version}-x`;
  assert.notEqual(await packageHash(loadTariff(changed)), compiled.packageHash);
  // a string is read as bytes are
  assert.deepStrictEqual(loadCompiled(new TextDecoder().decode(bytes)).evaluate({ product: Object.keys(tariff.document.products)[0] }), compiled.evaluate({ product: Object.keys(tariff.document.products)[0] }));
  assert.throws(() => loadCompiled(new TextEncoder().encode('{"a":1}\n{}')), /not a compiled tariff/);
});

test('the SHA-256 written here gives the same digest as Web Crypto', async () => {
  const { sha256Hex, sha256HexSync } = await import('../src/sha256.js');
  const { createHash } = await import('node:crypto');
  for (const s of ['', 'abc', 'é€😀'.repeat(50), 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'x'.repeat(10000)]) {
    const want = createHash('sha256').update(s).digest('hex');
    assert.equal(sha256HexSync(new TextEncoder().encode(s)), want);
    assert.equal(await sha256Hex(s), want);
  }
});

test('progress: every phase is reported in order, the fraction only grows, the event loop is given back', async () => {
  const tariff = loadTariff(join(SPEC, 'examples', 'window', 'tariff.json'));
  const events = [];
  let loopTurns = 0;
  const timer = setInterval(() => loopTurns++, 0);
  const compiled = await compileTariff(tariff, { onProgress: (p) => events.push(p) });
  clearInterval(timer);
  const phases = [...new Set(events.map((e) => e.phase))];
  assert.deepStrictEqual(phases, [...COMPILE_PHASES.map((p) => p.id), 'done']);
  for (let i = 1; i < events.length; i++) assert.ok(events[i].fraction >= events[i - 1].fraction, `fraction goes back at ${i}`);
  assert.equal(events.at(-1).fraction, 1);
  assert.equal(events[0].fraction, 0);
  assert.ok(loopTurns >= COMPILE_PHASES.length - 1, 'the event loop turned between phases');
  assert.ok(compiled.timings.total >= 0);
  assert.deepStrictEqual(Object.keys(compiled.timings).filter((k) => k !== 'total'), COMPILE_PHASES.map((p) => p.id));
});

test('no eval and no Function: the compiled path builds closures only', () => {
  for (const f of ['compile.js', 'compile-expr.js', 'compiled-io.js', 'fast-tables.js', 'deps.js', 'ast-serialize.js', 'sha256.js']) {
    const src = readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''); // code only
    assert.doesNotMatch(src, /\beval\s*\(|new Function|Function\s*\(|from 'node:|require\(/, f);
  }
});

test('the dependency graph: what each property reads (through computed values too), dynamic properties are marked, results stay equal', async () => {
  const doc = baseDoc();
  doc.products.p = {
    label: 'P',
    properties: [
      { id: 'a', type: 'number', default: 5 },
      { id: 'b', type: 'number', visibleWhen: 'a > 1', default: { expr: 'a * 2' } },
      { id: 'c', type: 'boolean', visibleWhen: 'twice_b > 4' },
      { id: 'd', type: 'choice', values: [{ id: 'x' }, { id: 'y', allowedWhen: 'b > 20' }], default: { first: true } },
      { id: 'e', type: 'number', visibleWhen: 'count(sub) > 0', default: 1 },
      { id: 'f', type: 'number', default: { expr: 'later + 1' } },
      { id: 'later', type: 'number', default: { expr: 'a + 1' } },
    ],
    computed: [{ id: 'twice_b', expr: 'b * 2' }],
    components: [{ id: 'sub', accepts: ['q'], max: 2 }],
    lines: [{ id: 'base', kind: 'base', price: '10' }],
  };
  doc.products.q = { label: 'Q', properties: [], lines: [{ id: 'base', kind: 'base', price: '1' }] };
  const tariff = loadTariff(doc);
  const compiled = await compileTariff(tariff);
  assert.deepEqual(compiled.dependencies('p'), { a: [], b: ['a'], c: ['b'], d: ['b'], e: null, f: ['later'], later: ['a'] });
  const reloaded = loadCompiled(serializeCompiled(compiled));
  assert.deepEqual(reloaded.dependencies('p'), compiled.dependencies('p'));
  const r = rng(5);
  for (let i = 0; i < 300; i++) sameEverywhere(`graph #${i}`, tariff, compiled, reloaded, randomInput(tariff, r, 'p'));
});

test('the reader version of the compiled format is the one of package.json', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  return import('../src/compile.js').then((m) => assert.equal(m.READER_VERSION, pkg.version));
});

test('bench/compile-bench.mjs runs on an example and reports no difference', () => {
  const bench = new URL('../bench/compile-bench.mjs', import.meta.url).pathname;
  const run = spawnSync(process.execPath, [bench, join(SPEC, 'examples', 'bicycle', 'tariff.json'), '--changes', '15', '--products', '2', '--json'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const [row] = JSON.parse(run.stdout);
  assert.equal(row.differences, 0);
  assert.ok(row.evaluations >= 30 && row.compiled.median > 0 && row.interpreter.median > 0);
  assert.deepEqual(Object.keys(row.phases), COMPILE_PHASES.map((p) => p.id));
  assert.equal(spawnSync(process.execPath, [bench], { encoding: 'utf8' }).status, 2); // usage
});

test('counts', () => {
  console.log(`# compiled-equivalence: ${conformanceCount} conformance cases, ${exampleCount} example cases (each also from the reloaded form)`);
});
