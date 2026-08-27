import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import { EXIT_CLEAN, EXIT_ERRORS, EXIT_MISUSE, parseArguments, run } from '../src/index.js';
import { crlfToLf, stripBom } from '../src/fix.js';
import { cleanup, makeTree } from './helpers.js';

const trees = [];
async function tree(files) {
  const root = await makeTree(files);
  trees.push(root);
  return root;
}
after(async () => {
  for (const root of trees) await cleanup(root);
});

function capture() {
  const lines = [];
  return { sink: (text = '') => lines.push(String(text)), text: () => lines.join('\n') };
}

describe('argument parsing', () => {
  it('defaults to the current directory', () => {
    assert.equal(parseArguments([]).root, '.');
  });

  it('rejects an unknown rule instead of silently doing nothing', () => {
    assert.throws(() => parseArguments(['--disable', 'no-such-rule']), /unknown rule/);
  });

  it('rejects an option that swallowed the next flag as its value', () => {
    assert.throws(() => parseArguments(['--ignore', '--json']), /needs a value/);
  });

  it('rejects a second path', () => {
    assert.throws(() => parseArguments(['a', 'b']), /only one path/);
  });

  it('rejects a non-numeric path budget', () => {
    assert.throws(() => parseArguments(['--max-path', 'lots']), /positive integer/);
  });
});

describe('exit codes', () => {
  it('is 0 on a clean tree', async () => {
    const root = await tree({ 'src/a.js': 'export const ok = true;\n' });
    const out = capture();
    assert.equal(await run([root, '--no-color'], { out: out.sink }), EXIT_CLEAN);
    assert.match(out.text(), /No portability landmines found/);
  });

  it('is 1 when an error-level rule fires', async () => {
    const root = await tree({ 'deploy.sh': '#!/bin/sh\r\necho hi\r\n' });
    const out = capture();
    assert.equal(await run([root, '--no-color'], { out: out.sink }), EXIT_ERRORS);
  });

  it('is 0 for warnings alone, and 1 with --warnings-as-errors', async () => {
    const root = await tree({ 'notes.txt': 'a\r\nb\nc\r\n' });
    const out = capture();
    assert.equal(await run([root, '--no-color'], { out: out.sink }), EXIT_CLEAN);
    assert.equal(
      await run([root, '--no-color', '--warnings-as-errors'], { out: out.sink }),
      EXIT_ERRORS
    );
  });

  it('is 2 for a path that does not exist', async () => {
    const err = capture();
    assert.equal(await run(['./definitely-not-here'], { err: err.sink }), EXIT_MISUSE);
    assert.match(err.text(), /does not exist/);
  });
});

describe('output', () => {
  it('groups by rule and states the failure once', async () => {
    const root = await tree({
      'a.sh': '#!/bin/sh\r\necho a\r\n',
      'b.sh': '#!/bin/sh\r\necho b\r\n',
    });
    const out = capture();
    await run([root, '--no-color'], { out: out.sink });
    const text = out.text();

    assert.match(text, /crlf-in-script.*× 2/s);
    assert.equal(
      (text.match(/bad interpreter/g) || []).length,
      1,
      'the explanation belongs to the rule, not to every single file'
    );
  });

  it('emits parseable JSON with --json', async () => {
    const root = await tree({ 'deploy.sh': '#!/bin/sh\r\necho hi\r\n' });
    const out = capture();
    await run([root, '--json'], { out: out.sink });

    const payload = JSON.parse(out.text());
    assert.equal(payload.errors, 1);
    assert.equal(payload.findings[0].rule, 'crlf-in-script');
    assert.equal(payload.findings[0].fixable, true);
  });

  it('carries no ANSI escapes with --no-color', async () => {
    const root = await tree({ 'deploy.sh': '#!/bin/sh\r\necho hi\r\n' });
    const out = capture();
    await run([root, '--no-color'], { out: out.sink });
    assert.ok(!out.text().includes('\u001b['), 'no escape sequences in plain mode');
  });
});

describe('--fix', () => {
  it('repairs CRLF and the BOM, and says what it touched', async () => {
    const root = await tree({
      'deploy.sh': Buffer.from('﻿#!/bin/sh\r\necho hi\r\n', 'utf8'),
    });
    const out = capture();

    const code = await run([root, '--no-color', '--fix'], { out: out.sink });

    const bytes = await fs.readFile(path.join(root, 'deploy.sh'));
    assert.equal(bytes.toString('utf8'), '#!/bin/sh\necho hi\n');
    assert.match(out.text(), /fixed.*deploy\.sh/);
    assert.equal(code, EXIT_CLEAN, 'a repaired tree must exit clean');
  });

  it('leaves the findings it cannot safely repair', async () => {
    const root = await tree({
      'deploy.sh': '#!/bin/sh\r\necho hi\r\n',
      'docs/aux.txt': 'reserved\n',
    });
    const out = capture();

    const code = await run([root, '--no-color', '--fix'], { out: out.sink });

    assert.equal(code, EXIT_ERRORS, 'the reserved name is still there');
    assert.match(out.text(), /reserved-name/);
  });

  it('does not rewrite a file whose bytes would not change', async () => {
    const root = await tree({ 'notes.txt': 'a\r\nb\nc\r\n' });
    const before = (await fs.stat(path.join(root, 'notes.txt'))).mtimeMs;
    const out = capture();

    await run([root, '--no-color', '--fix'], { out: out.sink });

    const after = (await fs.stat(path.join(root, 'notes.txt'))).mtimeMs;
    assert.equal(after, before, 'mixed-eol is not fixable — the file must be untouched');
    assert.match(out.text(), /nothing to repair/);
  });
});

describe('the byte-level repairs', () => {
  it('strips a BOM and only a BOM', () => {
    assert.deepEqual(stripBom(Buffer.from('﻿hi', 'utf8')), Buffer.from('hi'));
    assert.deepEqual(stripBom(Buffer.from('hi')), Buffer.from('hi'));
    assert.deepEqual(stripBom(Buffer.from([0xef])), Buffer.from([0xef]));
  });

  it('turns CRLF into LF and leaves a lone CR alone', () => {
    assert.equal(crlfToLf(Buffer.from('a\r\nb\r\n')).toString(), 'a\nb\n');
    assert.equal(
      crlfToLf(Buffer.from('a\rb')).toString(),
      'a\rb',
      'a bare CR is not a line ending and must not be eaten'
    );
  });
});
