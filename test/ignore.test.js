// portlint-ignore-file: these fixtures contain the very paths under test
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

import { isIgnoredBy, parseGitignore } from '../src/gitignore.js';
import { analyse, fileIsSuppressed, suppressedLines } from '../src/rules.js';
import { walk } from '../src/walk.js';
import { cleanup, forRule, makeTree } from './helpers.js';

const trees = [];
async function tree(files) {
  const root = await makeTree(files);
  trees.push(root);
  return root;
}
after(async () => {
  for (const root of trees) await cleanup(root);
});

describe('.gitignore', () => {
  const ignoredBy = (text, relpath) =>
    isIgnoredBy(relpath, parseGitignore(text).patterns);

  it('ignores a bare name at any depth', () => {
    assert.equal(ignoredBy('secrets', 'secrets'), true);
    assert.equal(ignoredBy('secrets', 'a/b/secrets/key.txt'), true);
    assert.equal(ignoredBy('secrets', 'a/secretsauce.txt'), false);
  });

  it('ignores a directory written with a trailing slash', () => {
    assert.equal(ignoredBy('build/', 'build/out.js'), true);
  });

  it('ignores an exact path when the pattern contains a slash', () => {
    assert.equal(ignoredBy('examples/demo/', 'examples/demo/a.txt'), true);
    assert.equal(ignoredBy('examples/demo/', 'other/examples/demo/a.txt'), false);
  });

  it('anchors a leading slash to the root', () => {
    assert.equal(ignoredBy('/build', 'build/out.js'), true);
    assert.equal(ignoredBy('/build', 'src/build/out.js'), false);
  });

  it('supports a single star inside one segment', () => {
    assert.equal(ignoredBy('*.log', 'a/b/debug.log'), true);
    assert.equal(ignoredBy('*.log', 'a/b/debug.log.txt'), false);
    assert.equal(ignoredBy('tmp-*', 'tmp-1234'), true);
  });

  it('skips blank lines and comments', () => {
    const { patterns } = parseGitignore('\n# a comment\n\nbuild\n');
    assert.equal(patterns.length, 1);
  });

  it('refuses to guess at negations and globstars, and says which', () => {
    const { patterns, unsupported } = parseGitignore('build\n!build/keep.txt\na/**/b\n');

    assert.equal(patterns.length, 1);
    assert.deepEqual(unsupported, ['!build/keep.txt', 'a/**/b']);
    assert.equal(
      ignoredBy('build\n!build/keep.txt\n', 'build/keep.txt'),
      true,
      'the negation is skipped, so the broader rule still applies — ' +
        'documented, not silently wrong in the other direction'
    );
  });

  it('is honoured by the walker', async () => {
    const root = await tree({
      '.gitignore': 'generated/\n*.tmp\n',
      'src/ok.js': 'export const ok = true;\n',
      'generated/deploy.sh': '#!/bin/sh\r\necho generated\r\n',
      'scratch.tmp': '#!/bin/sh\r\necho scratch\r\n',
    });

    const files = await walk(root);
    const relpaths = files.map((file) => file.relpath);

    assert.deepEqual(relpaths.sort(), ['.gitignore', 'src/ok.js']);
    assert.deepEqual(analyse(files), []);
  });

  it('can be switched off', async () => {
    const root = await tree({
      '.gitignore': 'generated/\n',
      'generated/deploy.sh': '#!/bin/sh\r\necho generated\r\n',
    });

    const files = await walk(root, { useGitignore: false });
    assert.equal(forRule(analyse(files), 'crlf-in-script').length, 1);
  });
});

describe('suppression markers', () => {
  it('silences the marked line and the line below it', () => {
    const text = ['a', '// portlint-ignore', 'b', 'c'].join('\n');
    assert.deepEqual([...suppressedLines(text)].sort((x, y) => x - y), [2, 3]);
  });

  it('does not treat the file marker as a line marker', () => {
    const text = ['// portlint-ignore-file', 'a', 'b'].join('\n');
    assert.deepEqual([...suppressedLines(text)], []);
    assert.equal(fileIsSuppressed(text), true);
  });

  it('silences one hardcoded path without silencing the next', async () => {
    const root = await tree({
      'src/a.js': [
        '// portlint-ignore: documented example',
        'const example = "/home/daniel/example";',
        'const real = "/home/daniel/oops";',
      ].join('\n'),
    });

    const findings = forRule(analyse(await walk(root)), 'absolute-path');
    assert.equal(findings.length, 1);
    assert.equal(findings[0].line, 3);
  });

  it('silences a whole file with the file marker', async () => {
    const root = await tree({
      'src/a.js': [
        '// portlint-ignore-file: this file is about the rule',
        '',
        '',
        '',
        'const a = "/home/daniel/one";',
        'const b = "/Users/daniel/two";',
      ].join('\n'),
    });

    assert.deepEqual(forRule(analyse(await walk(root)), 'absolute-path'), []);
  });
});

describe('prose is not code', () => {
  it('does not flag a hardcoded path in Markdown', async () => {
    const root = await tree({
      'README.md': 'Never write `/home/daniel/project` into your source.\n',
    });
    assert.deepEqual(forRule(analyse(await walk(root)), 'absolute-path'), []);
  });

  it('still flags it in a shell script, which has no extension to go by', async () => {
    const root = await tree({ deploy: '#!/bin/sh\ncd /home/daniel/app\n' });
    assert.equal(forRule(analyse(await walk(root)), 'absolute-path').length, 1);
  });
});
