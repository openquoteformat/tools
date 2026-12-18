#!/usr/bin/env node
// oqf-print: same commands as `oqf print`.
import { run } from '../src/cli.js';
const code = await run(process.argv.slice(2));
if (code >= 0) process.exitCode = code; // a negative code means a server keeps running (preview)
