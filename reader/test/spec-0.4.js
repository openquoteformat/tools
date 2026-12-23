// Where the specification of 0.4 is: the sibling `spec` once its draft is merged, else its working copy `spec-0.4`. Not a test file.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const SPEC_04 = ['spec', 'spec-0.4'].map((d) => join(root, d)).find((d) => existsSync(join(d, 'conformance/0.4'))) ?? null;
