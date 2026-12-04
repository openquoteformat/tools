#!/usr/bin/env node
// Command line of the viewer: node bin/oqf-view.js <tariff file or package directory> [options]

import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { createViewerServer } from '../src/server.js';

const usage = 'usage: oqf-view <tariff file or package directory> [--port 4173] [--bench <file>] [--tolerance <n>]';

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: { port: { type: 'string', default: '4173' }, bench: { type: 'string', default: 'bench.json' }, tolerance: { type: 'string', default: '0' } },
  });
} catch (e) {
  console.error(`${e.message}\n${usage}`);
  process.exit(2);
}
const { values, positionals } = parsed;
const port = Number(values.port);
if (positionals.length !== 1 || !Number.isInteger(port) || port < 0 || port > 65535 || !/^\d+(\.\d+)?$/.test(values.tolerance)) {
  console.error(usage);
  process.exit(2);
}

const server = createViewerServer({ tariffPath: resolve(positionals[0]), benchPath: resolve(values.bench), tolerance: values.tolerance });
server.on('error', (e) => {
  console.error(`cannot listen on port ${port}: ${e.message}`);
  process.exit(1);
});
// Bound to the loopback address only: the viewer is never reachable from another machine.
server.listen(port, '127.0.0.1', () => {
  console.log(`OpenQuote Format viewer: http://127.0.0.1:${server.address().port}/`);
  console.log(`bench file: ${resolve(values.bench)}`);
});
