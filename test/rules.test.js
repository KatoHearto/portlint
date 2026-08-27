// portlint-ignore-file: these fixtures contain the very paths under test
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

import { cleanup, forRule, lint, makeTree, rulesIn } from './helpers.js';

const trees = [];
async function tree(files) {
  const root = await makeTree(files);
  trees.push(root);
  return root;
}
after(async () => {
  for (const root of trees) await cleanup(root);
});

describe('line endings', () => {
  it('reports CRLF in a file with a shebang', async () => {
    const root = await tree({ 'deploy.sh': '#!/bin/sh\r\necho hi\r\n' });
    const findings = forRule(await lint(root), 'crlf-in-script');

    assert.equal(findings.length, 1);
    assert.equal(findings[0].severity, 'error');
    assert.match(findings[0].breaks, /bad interpreter/);
    assert.equal(findings[0].fixable, true);
  });

  it('reports CRLF in a Dockerfile, which has no extension', async () => {
    const root = await tree({ Dockerfile: 'FROM alpine\r\nRUN true\r\n' });
    assert.equal(forRule(await lint(root), 'crlf-in-script').length, 1);
  });

  it('leaves an ordinary CRLF text file alone', async () => {
    const root = await tree({ 'notes.txt': 'line one\r\nline two\r\n' });
    const findings = await lint(root);

    assert.equal(forRule(findings, 'crlf-in-script').length, 0);
    assert.equal(
      forRule(findings, 'mixed-eol').length,
      0,
      'consistent CRLF is a choice, not a defect'
    );
  });

  it('reports a file that mixes both endings', async () => {
    const root = await tree({ 'notes.txt': 'line one\r\nline two\nline three\r\n' });
    const findings = forRule(await lint(root), 'mixed-eol');

    assert.equal(findings.length, 1);
    assert.equal(findings[0].severity, 'warn');
    assert.match(findings[0].message, /2 CRLF and 1 LF/);
  });

  it('does not report CRLF twice under two different rules', async () => {
    const root = await tree({ 'deploy.sh': '#!/bin/sh\r\necho hi\nexit 0\r\n' });
    const findings = await lint(root);

    assert.equal(forRule(findings, 'crlf-in-script').length, 1);
    assert.equal(forRule(findings, 'mixed-eol').length, 0);
  });
});

describe('file names', () => {
  it('reports a reserved Windows device name, with or without an extension', async () => {
    const root = await tree({ 'docs/aux.txt': 'x\n', 'docs/nul': 'x\n' });
    const findings = forRule(await lint(root), 'reserved-name');

    assert.deepEqual(
      findings.map((finding) => finding.relpath).sort(),
      ['docs/aux.txt', 'docs/nul']
    );
    assert.equal(findings[0].severity, 'error');
  });

  it('does not report a name that merely contains a reserved word', async () => {
    const root = await tree({ 'auxiliary.txt': 'x\n', 'connection.js': 'x\n' });
    assert.equal(forRule(await lint(root), 'reserved-name').length, 0);
  });

  it('reports a character Windows forbids', async () => {
    const root = await tree({ 'report_draft.md': 'x\n' });
    // A colon cannot be created on Windows, so assert on the rule instead of
    // trying to write such a file here.
    const { analyse } = await import('../src/rules.js');
    const { FileRecord } = await import('../src/walk.js');
    const findings = analyse([
      new FileRecord({
        relpath: 'docs/report:draft.md',
        abspath: '/x',
        size: 1,
        isSymlink: false,
        content: Buffer.from('x'),
        mode: 0o644,
      }),
    ]);

    const illegal = forRule(findings, 'illegal-char');
    assert.equal(illegal.length, 1);
    assert.match(illegal[0].message, /":"/);
    assert.ok(root);
  });

  it('accepts spaces and hyphens, which are perfectly legal', async () => {
    const root = await tree({ 'my report - final.txt': 'x\n' });
    const findings = await lint(root);

    assert.equal(forRule(findings, 'illegal-char').length, 0);
    assert.equal(forRule(findings, 'trailing-space-or-dot').length, 0);
  });

  it('reports two files that differ only by case, naming both', async () => {
    const { analyse } = await import('../src/rules.js');
    const { FileRecord } = await import('../src/walk.js');
    const make = (relpath) =>
      new FileRecord({
        relpath,
        abspath: `/x/${relpath}`,
        size: 1,
        isSymlink: false,
        content: Buffer.from('x'),
        mode: 0o644,
      });

    const findings = forRule(
      analyse([make('src/README.md'), make('src/Readme.md')]),
      'case-collision'
    );

    assert.equal(findings.length, 2, 'both sides of a collision must be named');
    const byPath = Object.fromEntries(findings.map((f) => [f.relpath, f.message]));
    assert.match(byPath['src/README.md'], /Readme\.md/);
    assert.match(byPath['src/Readme.md'], /README\.md/);
  });

  it('reports a path over the length budget', async () => {
    const root = await tree({ 'a/b.txt': 'x\n' });
    const findings = forRule(await lint(root, { maxPathLength: 3 }), 'path-too-long');

    assert.equal(findings.length, 1);
    assert.match(findings[0].message, /7 characters/);
  });
});

describe('encoding', () => {
  it('reports a BOM in a shell script as an error', async () => {
    const root = await tree({ 'run.sh': Buffer.from('\ufeff#!/bin/sh\necho hi\n', 'utf8') });
    const findings = forRule(await lint(root), 'bom');

    assert.equal(findings.length, 1);
    assert.equal(findings[0].severity, 'error');
  });

  it('reports a BOM in JSON as an error, because parsers reject it', async () => {
    const root = await tree({ 'data.json': Buffer.from('\ufeff{"a":1}', 'utf8') });
    assert.equal(forRule(await lint(root), 'bom')[0].severity, 'error');
  });

  it('reports a BOM elsewhere only as a warning', async () => {
    const root = await tree({ 'notes.md': Buffer.from('\ufeff# title\n', 'utf8') });
    assert.equal(forRule(await lint(root), 'bom')[0].severity, 'warn');
  });
});

describe('hardcoded paths', () => {
  it('reports a home directory from any of the three platforms', async () => {
    const root = await tree({
      'src/a.js': [
        'const linux = "/home/daniel/project/config.json";',
        'const mac = "/Users/daniel/project/config.json";',
        'const win = "C:/Users/daniel/AppData/demo";',
      ].join('\n'),
    });
    const findings = forRule(await lint(root), 'absolute-path');

    assert.equal(findings.length, 3, 'one finding per path, never one per pattern');
    assert.deepEqual(findings.map((finding) => finding.line), [1, 2, 3]);
    assert.match(findings[2].message, /Windows user profile/,
      'the Windows path must win over the macOS pattern nested inside it');
  });

  it('does not report ordinary absolute paths that exist everywhere', async () => {
    const root = await tree({
      'src/a.js': 'const p = "/usr/bin/env";\nconst q = "/tmp/scratch";\n',
    });
    assert.equal(
      forRule(await lint(root), 'absolute-path').length,
      0,
      '/usr/bin and /tmp are the same on every machine — flagging them is noise'
    );
  });
});

describe('the whole tree', () => {
  it('finds nothing in a clean repository', async () => {
    const root = await tree({
      'src/index.js': 'export const ok = true;\n',
      'README.md': '# clean\n',
      'run.sh': '#!/bin/sh\necho hi\n',
    });
    assert.deepEqual(rulesIn(await lint(root)), []);
  });

  it('ignores the usual generated directories', async () => {
    const root = await tree({
      'node_modules/pkg/deploy.sh': '#!/bin/sh\r\necho vendored\r\n',
      'dist/bundle.sh': '#!/bin/sh\r\necho built\r\n',
      'src/ok.js': 'export const ok = true;\n',
    });
    assert.deepEqual(rulesIn(await lint(root)), []);
  });

  it('honours a disabled rule', async () => {
    const root = await tree({ 'deploy.sh': '#!/bin/sh\r\necho hi\r\n' });
    assert.deepEqual(rulesIn(await lint(root, { disable: ['crlf-in-script'] })), []);
  });
});
