import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { analyse } from '../src/rules.js';
import { walk } from '../src/walk.js';

/** Create a throwaway tree from a { relpath: string | Buffer } map. */
export async function makeTree(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'portlint-'));
  for (const [relpath, content] of Object.entries(files)) {
    const target = path.join(root, relpath);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
  }
  return root;
}

export async function lint(root, options = {}) {
  const files = await walk(root, { ignore: options.ignore ?? [] });
  return analyse(files, options);
}

export function rulesIn(findings) {
  return [...new Set(findings.map((finding) => finding.rule))].sort();
}

export function forRule(findings, rule) {
  return findings.filter((finding) => finding.rule === rule);
}

export async function cleanup(root) {
  await fs.rm(root, { recursive: true, force: true });
}
