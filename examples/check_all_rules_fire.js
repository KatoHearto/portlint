/**
 * CI check: every rule must actually fire on the landmine tree.
 *
 * This exists as a file rather than a `node -e` one-liner inside the workflow
 * for one reason: when it failed in CI, its own error message never reached
 * the log, so the failure said nothing but "exit code 1". A check you cannot
 * read the output of is not much better than no check.
 *
 * It also has to say WHICH rules are missing and WHY that is expected on some
 * platforms: `case-collision` and `illegal-char` cannot fire on Windows or
 * macOS, because those filesystems refuse to store the landmines in the first
 * place. That is the demo's whole point, so it must not read as a bug here.
 *
 *   node examples/check_all_rules_fire.js
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { analyse } from '../src/rules.js';
import { walk } from '../src/walk.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const tree = path.join(here, 'landmines');

/** Rules that only a case-sensitive filesystem can demonstrate. */
const CASE_SENSITIVE_ONLY = new Set(['case-collision', 'illegal-char']);

const EXPECTED = [
  'bom',
  'crlf-in-script',
  'reserved-name',
  'trailing-space-or-dot',
  'case-collision',
  'illegal-char',
  'absolute-path',
  'path-too-long',
];

const files = await walk(tree, { useGitignore: false });
const fired = new Set(analyse(files).map((finding) => finding.rule));

console.log(`scanned ${files.length} file(s) under ${path.relative(process.cwd(), tree)}`);
console.log(`rules that fired: ${[...fired].sort().join(', ') || '(none)'}`);

const missing = EXPECTED.filter((rule) => !fired.has(rule));
const expectedMissing = missing.filter((rule) => CASE_SENSITIVE_ONLY.has(rule));
const realMissing = missing.filter((rule) => !CASE_SENSITIVE_ONLY.has(rule));

if (expectedMissing.length > 0) {
  console.log(
    `\nnot fired, and correctly so on ${process.platform}: ${expectedMissing.join(', ')}` +
      '\n  this filesystem cannot store those landmines — that IS the demonstration'
  );
}

if (realMissing.length > 0) {
  console.error(`\nrules that should have fired here and did not: ${realMissing.join(', ')}`);
  console.error('the linter has gone blind to something it claims to catch');
  process.exit(1);
}

const onLinux = process.platform === 'linux';
if (onLinux && expectedMissing.length > 0) {
  console.error(
    `\non Linux every rule must fire, but these did not: ${expectedMissing.join(', ')}`
  );
  console.error('the landmine tree was not built as expected');
  process.exit(1);
}

console.log(`\nall ${EXPECTED.length - expectedMissing.length} applicable rules fired`);
