#!/usr/bin/env node
// oqf-factory: same commands as `oqf factory`.
import { run } from '../src/cli.js';
const code = await run(process.argv.slice(2));
if (code >= 0) process.exitCode = code;
