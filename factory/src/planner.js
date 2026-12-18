// planner.js: the planner with the script sandbox. `makePlan` (plan.js) is synchronous and knows no interpreter; QuickJS is created
// asynchronously, so it is loaded here, once, on demand, and injected.

import { makePlan } from './plan.js';
import { applyOps } from './ops.js';

let sandbox = null;

/**
 * @param {{ runScript?: Function, applyOps?: Function, limits?: object }} [options] replace the sandbox runner or the application of operations; `limits` as `runScript`
 * @returns {Promise<{ makePlan: (order: object, pkg: object, request?: object, options?: object) => object }>}
 */
export async function createPlanner(options = {}) {
  const run = options.runScript ?? (await (sandbox ??= import('./sandbox.js'))).runScript;
  const runScript = options.limits ? (s, i, a) => run(s, i, a, { limits: options.limits }) : run;
  return { makePlan: (order, pkg, request = {}, opts = {}) => makePlan(order, pkg, request, { runScript, applyOps: options.applyOps ?? applyOps, ...opts }) };
}
