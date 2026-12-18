// The planner is pure JavaScript (Part 4 section 1.2, principle 7): no DOM, no file system, no clock, no random, no network. Only package.js reads files.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
// sandbox.js is outside the clock check: it holds the host deadline of a script (the time limit) and the source text that poisons `Math.random` in the interpreter.
// Its own test is below. render.js is the renderer (Node: files, Chrome): it reads the plan and writes the PDF, it plans nothing.
// check.js, rules.js and cli.js are the check, the validator and the command line (Node: files, PDF, Poppler): they read, they plan nothing.
const pure = fs.readdirSync(src).filter((f) => f.endsWith('.js') && !['package.js', 'index.js', 'sandbox.js', 'render.js', 'check.js', 'rules.js', 'cli.js'].includes(f));

test('the modules of the planner import nothing from node: and use no clock, no random, no DOM, no network', () => {
  assert.ok(pure.length >= 8);
  for (const f of pure) {
    const code = fs.readFileSync(path.join(src, f), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(code, /from\s+['"]node:|require\(|\bprocess\.|\bBuffer\b/, `${f} must not use Node`);
    assert.doesNotMatch(code, /\bnew Date\b|Date\.now|Math\.random|performance\.now|\bfetch\(|(?<![\w.])document\.|(?<![\w.])window\./, `${f} must not read the time, a random number, the DOM or the network`);
    assert.doesNotMatch(code, /from\s+['"]@openquoteformat\/reader['"]/, `${f} must import the reader through its browser entry`);
  }
});

test('the planner has no second expression language: it evaluates through the reader', () => {
  const code = fs.readFileSync(path.join(src, 'cells.js'), 'utf8');
  assert.match(code, /evaluateExpression/);
  assert.doesNotMatch(code, /new Function|\beval\(/);
});

test('the sandbox reads the host clock for the deadline of a script only, and nothing else of the host', () => {
  const code = fs.readFileSync(path.join(src, 'sandbox.js'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.deepEqual(code.match(/Date\.now\(\)/g)?.length, 2, 'one deadline, one test of it');
  assert.doesNotMatch(code, /from\s+['"]node:|require\(|\bprocess\.|\bBuffer\b|\bfetch\(|(?<![\w.])document\.|(?<![\w.])window\./);
  assert.doesNotMatch(code.replace(/`[\s\S]*?`/g, ''), /Math\.random|performance\.now|new Date/, 'outside the interpreter sources the sandbox uses no random and no other clock');
  assert.doesNotMatch(fs.readFileSync(path.join(src, 'ops.js'), 'utf8').replace(/\/\/.*$/gm, ''), /Date|Math\.random|performance|\bfetch\(|node:/, 'ops.js is pure');
});

test('plan.js does not import the sandbox or quickjs: only planner.js loads it, on demand', () => {
  const read = (f) => fs.readFileSync(path.join(src, f), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const f of pure.filter((x) => x !== 'planner.js')) assert.doesNotMatch(read(f), /sandbox|quickjs/i, `${f} must not know the sandbox`);
  assert.match(read('planner.js'), /import\('\.\/sandbox\.js'\)/);
  assert.doesNotMatch(read('planner.js'), /^import .*sandbox/m);
  assert.doesNotMatch(read('index.js'), /sandbox/);
});
