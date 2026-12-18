// sandbox.js: runs one factory script (Part 4 section 7) in a QuickJS interpreter compiled to WebAssembly (quickjs-emscripten).
// The same realm runs in Node and in a browser, so the same script gives the same operations in both (determinism, section 7.4).
// The planner is synchronous, and QuickJS is created asynchronously: the module is created once, here, with a top-level await.
//
// The only host clock of the planner is the deadline of a script below (the time limit of section 7.4). The script itself has
// no clock: `Date` is removed and `Math.random` raises, before its code is loaded.

import { newQuickJSWASMModule } from 'quickjs-emscripten';

const QuickJS = await newQuickJSWASMModule();

/** Default limits of section 7.4 (recommended there; a caller may raise them). */
export const DEFAULT_LIMITS = Object.freeze({
  timeMs: 5000,
  memoryBytes: 64 * 1024 * 1024,
  stackBytes: 256 * 1024,
  ops: 10000,
  outputBytes: 1024 * 1024,
  logLines: 100,
  logChars: 1000,
  depth: 64, // nesting of the output; deeper objects cannot be freed by the interpreter
});

const MAX_JOBS = 1000;

/** Globals that section 7.4 forbids: a script that reaches one fails with `script-forbidden`. */
const FORBIDDEN = new Set([
  'Date', 'performance', 'crypto', 'Intl', 'eval', 'Function', 'fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts',
  'setTimeout', 'setInterval', 'queueMicrotask', 'process', 'require', 'document', 'window', 'self', 'navigator', 'localStorage', 'WeakRef', 'FinalizationRegistry',
]);

// Step A, before any script code: remove or poison what depends on the host or reaches outside. Written as source text for the interpreter.
const LOCKDOWN = `(function () {
  const forbid = (name) => function () { throw new Error('OQF_FORBIDDEN ' + name); };
  for (const n of ['Date', 'Intl', 'performance', 'crypto', 'fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts', 'setTimeout',
                   'setInterval', 'queueMicrotask', 'process', 'require', 'document', 'window', 'self', 'navigator', 'localStorage',
                   'WeakRef', 'FinalizationRegistry']) {
    try { delete globalThis[n]; } catch (e) { /* not defined */ }
  }
  Math.random = forbid('Math.random');
  globalThis.eval = forbid('eval');
  globalThis.Function = forbid('Function');
  for (const fn of [function () {}, function* () {}, async function () {}, async function* () {}]) {
    Object.defineProperty(Object.getPrototypeOf(fn), 'constructor', { value: forbid('Function'), configurable: true, writable: true });
  }
  for (const proto of [Object.prototype, Array.prototype, Number.prototype, String.prototype, BigInt.prototype]) {
    for (const m of ['toLocaleString', 'localeCompare']) if (m in proto) proto[m] = forbid(m);
  }
})();`;

// Step C, after the module is loaded: build the frozen input and the api, call the default export, give back the JSON of its result.
// \`__host\`, \`__input\` and \`__fn\` are read and removed first: the script never sees them.
const CALL = `(function () {
  const host = globalThis.__host, text = globalThis.__input, fn = globalThis.__fn;
  delete globalThis.__host; delete globalThis.__input; delete globalThis.__fn;
  const freeze = (v) => { if (v !== null && typeof v === 'object') { for (const k of Object.keys(v)) freeze(v[k]); Object.freeze(v); } return v; };
  const input = freeze(JSON.parse(text));
  const call = (name, args) => JSON.parse(host(name, JSON.stringify(args)));
  const api = Object.freeze({
    table: (id, key, column) => call('table', [id, key, column === undefined ? null : column]),
    expr: (expression, unit) => call('expr', [expression, unit]),
    label: (id, locale) => call('label', [id, locale === undefined ? null : locale]),
  });
  const out = fn(input, api);
  const stack = [[out, 0]]; // the output is no deeper than \`depth\` (an explicit stack: no recursion on a hostile object)
  while (stack.length > 0) {
    const [v, d] = stack.pop();
    if (v !== null && typeof v === 'object') {
      if (d > __DEPTH__) throw new Error('OQF_LIMIT depth');
      for (const k of Object.keys(v)) stack.push([v[k], d + 1]);
    }
  }
  return JSON.stringify(out === undefined ? null : out);
})()`;

/**
 * Run a script of a package.
 * @param {string|{source: string, rights?: string[]}} script the source of an ES2022 module with one default export `(input, api) => { ops, log? }`,
 *   or the script of the manifest with its `source`
 * @param {object} input what section 7.2 gives (deeply frozen in the interpreter)
 * @param {{ table: Function, expr: Function, label: Function }} api the functions of section 7.2, run by the host
 * @param {{ rights?: string[], limits?: Partial<typeof DEFAULT_LIMITS> }} [options] `rights` (default: those of the script) decides whether `order` and `tariff` are given
 * @returns {{ ops: object[], log: string[], error?: 'script-failed'|'script-timeout'|'script-limit'|'script-forbidden' }}
 *   Never throws for a script's failure: the failure is `error`, the declarative plan is kept (section 7.4).
 */
export function runScript(script, input, api, options = {}) {
  const source = typeof script === 'string' ? script : script?.source;
  const rights = options.rights ?? (typeof script === 'object' ? script?.rights : undefined) ?? [];
  const limits = { ...DEFAULT_LIMITS, ...(options.limits ?? {}) };
  const fail = (error, message) => ({ ops: [], log: [String(message).slice(0, limits.logChars)], error });
  if (typeof source !== 'string') return fail('script-failed', 'the script has no source');

  // the input only holds what the rights of the script allow
  const given = { ...input };
  if (!rights.includes('order.read')) delete given.order;
  if (!rights.includes('tariff.read')) delete given.tariff;

  const runtime = QuickJS.newRuntime();
  const context = runtime.newContext();
  let timedOut = false;
  let importAttempted = false; // a static or a dynamic import: there is no module to give (section 7.1, 7.4)
  const handles = [];
  try {
    runtime.setMemoryLimit(limits.memoryBytes);
    runtime.setMaxStackSize(limits.stackBytes);
    const deadline = Date.now() + limits.timeMs; // host clock: the time limit only, never visible to the script
    runtime.setInterruptHandler(() => {
      if (Date.now() > deadline) timedOut = true;
      return timedOut;
    });

    runtime.setModuleLoader(() => {
      importAttempted = true;
      return { error: new Error('OQF_FORBIDDEN import') };
    });

    const failure = (dumped) => {
      const name = dumped?.name ?? 'Error';
      const message = String(dumped?.message ?? dumped);
      let code = 'script-failed';
      if (timedOut) code = 'script-timeout';
      else if (message.includes('OQF_LIMIT')) code = 'script-limit';
      else if (importAttempted || message.includes('OQF_FORBIDDEN')) code = 'script-forbidden';
      else if (name === 'ReferenceError' && (/could not load module/.test(message) || FORBIDDEN.has(/^'?([\w$]+)'? is not defined/.exec(message)?.[1]))) code = 'script-forbidden';
      else if (/out of memory|stack overflow|too much recursion/i.test(message)) code = 'script-limit';
      return fail(code, `${name}: ${message}`);
    };
    const evaluate = (code, file, evalOptions) => {
      const r = context.evalCode(code, file, evalOptions);
      if (r.error) {
        const dumped = context.dump(r.error);
        r.error.dispose();
        return { failed: failure(dumped) };
      }
      handles.push(r.value);
      return { value: r.value };
    };

    // A. the realm
    const a = evaluate(LOCKDOWN, 'oqf-lockdown.js');
    if (a.failed) return a.failed;

    // B. the module of the script: no import, one default export (a loaded module is the only way to reach it)
    const b = evaluate(source, 'script.js', { type: 'module' });
    if (b.failed) return b.failed;
    const main = context.getProp(b.value, 'default');
    handles.push(main);
    if (context.typeof(main) !== 'function') return fail('script-failed', 'the script has no default export that is a function');

    // C. the call
    const host = context.newFunction('host', (nameHandle, argsHandle) => {
      const name = context.getString(nameHandle);
      const args = JSON.parse(context.getString(argsHandle));
      let result = null;
      try {
        if (name === 'table') result = api.table(args[0], args[1], args[2] ?? undefined);
        else if (name === 'expr') result = api.expr(args[0], args[1]);
        else if (name === 'label') result = api.label(args[0], args[1] ?? undefined);
      } catch {
        result = null;
      }
      return context.newString(JSON.stringify(result ?? null));
    });
    handles.push(host);
    const text = context.newString(JSON.stringify(given));
    handles.push(text);
    context.setProp(context.global, '__host', host);
    context.setProp(context.global, '__input', text);
    context.setProp(context.global, '__fn', main);
    const c = evaluate(CALL.replace('__DEPTH__', String(limits.depth)), 'oqf-call.js');
    if (c.failed) return c.failed;
    const json = context.getString(c.value);
    // jobs the script queued (a dynamic import() is one): run them so that a forbidden import shows
    // (bounded: an interpreter that is stopped in the middle of an endless chain of jobs cannot be freed, and aborts)
    const jobs = runtime.executePendingJobs(MAX_JOBS);
    if (jobs.error) jobs.error.dispose();
    if (timedOut) return fail('script-timeout', 'InternalError: interrupted (queued jobs)');
    if (runtime.hasPendingJob()) return fail('script-limit', `the script queued more than ${MAX_JOBS} jobs`);
    if (importAttempted) return fail('script-forbidden', 'ReferenceError: the script tried to import a module (import() is forbidden)');

    // the output
    if (json.length > limits.outputBytes || new TextEncoder().encode(json).length > limits.outputBytes) return fail('script-limit', `the output is larger than ${limits.outputBytes} bytes`);
    const out = JSON.parse(json);
    if (out === null || typeof out !== 'object' || Array.isArray(out) || !Array.isArray(out.ops)) return fail('script-failed', 'the script must return an object { ops: [...], log?: [...] }');
    if (out.ops.length > limits.ops) return fail('script-limit', `the script returned ${out.ops.length} operations, the limit is ${limits.ops}`);
    const log = (Array.isArray(out.log) ? out.log : []).slice(0, limits.logLines).map((l) => String(l).slice(0, limits.logChars));
    return { ops: out.ops, log };
  } catch (e) {
    return fail(timedOut ? 'script-timeout' : 'script-failed', `the interpreter failed: ${String(e?.message ?? e)}`);
  } finally {
    // The interpreter may refuse to be freed (an object it cannot release). That is a failure of the script, never an exception of the planner;
    // a `return` here replaces the result of the script.
    try {
      for (const h of handles) if (h.alive) h.dispose();
      context.dispose();
      runtime.dispose();
    } catch (e) {
      return fail('script-limit', `the interpreter could not free the script: ${String(e?.message ?? e)}`);
    }
  }
}
