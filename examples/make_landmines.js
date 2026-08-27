/**
 * Build a small tree containing every landmine portlint knows about.
 *
 *   node examples/make_landmines.js
 *   node bin/portlint.js examples/landmines
 *
 * It has to be *generated* rather than committed, and that is the whole point:
 * a repository holding `aux.txt` or two files differing only by case cannot be
 * checked out on Windows at all. The demo would break the very machines it is
 * meant to warn.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, 'landmines');

const CRLF_SCRIPT = ['#!/bin/sh', 'set -eu', 'echo "deploying"', 'exit 0', ''].join('\r\n');

const BOM_JSON = '\ufeff{\n  "name": "demo"\n}\n';

// portlint-ignore-file: planting these landmines is the demo's whole purpose
const HARDCODED = [
  'import { readFileSync } from "node:fs";',
  '',
  '// works on my machine',
  'const config = readFileSync("/home/daniel/projects/demo/config.json");',
  'const cache = "C:\\\\Users\\\\daniel\\\\AppData\\\\Local\\\\demo";',
  '',
  'export { config, cache };',
  '',
].join('\n');

const files = [
  ['deploy.sh', CRLF_SCRIPT],
  ['package-fixture.json', BOM_JSON],
  ['src/load.js', HARDCODED],
  ['src/README.md', '# readme\n'],
  ['src/Readme.md', '# a second readme, differing only by case\n'],
  ['docs/aux.txt', 'a reserved device name on Windows\n'],
  ['docs/report:draft.md', 'a colon in the filename\n'],
  ['docs/notes.txt ', 'the filename ends in a space\n'],
  ['src/ok.js', 'export const fine = true;\n'],
];

const DEEP = `deep/${Array.from({ length: 12 }, (_, i) => `level-${i}-with-a-long-name`).join('/')}/file.txt`;

async function writeFile(relpath, content) {
  const target = path.join(root, relpath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content, { encoding: 'utf8' });
  return target;
}

async function build() {
  await fs.rm(root, { recursive: true, force: true });

  const written = [];
  for (const [relpath, content] of files) {
    try {
      await writeFile(relpath, content);
      written.push(relpath);
    } catch (error) {
      // Windows refuses some of these outright -- which is exactly the failure
      // portlint predicts. Say so instead of dying.
      console.log(`  (this filesystem refused to create "${relpath}": ${error.code})`);
    }
  }

  try {
    await writeFile(DEEP, 'a very deep path\n');
    written.push(DEEP);
  } catch (error) {
    console.log(`  (this filesystem refused the deep path: ${error.code})`);
  }

  // Now check which landmines this filesystem was actually willing to hold.
  // The ones that did not survive are the strongest demonstration of all: the
  // machine you are on cannot even represent the problem, which is precisely
  // why it ships to somebody else's machine unnoticed.
  const absorbed = [];
  for (const relpath of written) {
    const entries = await fs.readdir(path.join(root, path.dirname(relpath)));
    if (!entries.includes(path.basename(relpath))) {
      absorbed.push(relpath);
    }
  }

  console.log(`built ${written.length} file(s) under ${root}`);
  if (absorbed.length > 0) {
    console.log('');
    console.log('This filesystem silently changed or merged these names:');
    for (const relpath of absorbed) console.log(`  ${relpath}`);
    console.log('');
    console.log(
      'That is the demonstration, not a bug in the demo: portlint cannot report a\n' +
        'landmine your own filesystem refuses to store. Run the same demo on Linux to\n' +
        'see the case-collision and illegal-char findings appear.'
    );
  }
  console.log('');
  console.log('Now run:');
  console.log('  node bin/portlint.js examples/landmines');
}

await build();
