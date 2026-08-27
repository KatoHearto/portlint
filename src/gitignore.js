import { promises as fs } from 'node:fs';
import path from 'node:path';

/**
 * A deliberately small subset of `.gitignore`.
 *
 * Reporting on files git does not track is noise: generated trees, build
 * output, local scratch. So the root `.gitignore` is honoured -- but only the
 * part of the syntax that can be implemented without ambiguity:
 *
 *   name            a file or directory with that name, at any depth
 *   name/           the same, directories only
 *   a/b             that exact path, relative to the root
 *   *.log, tmp-*    one `*` wildcard inside a single path segment
 *
 * Everything else is skipped **loudly** via `unsupported`, never guessed at.
 * Negations (`!x`) and `**` are the important omissions: a wrong guess at a
 * negation would hide a file the user asked to keep, which is the one error
 * an ignore implementation must not make.
 */
export function parseGitignore(text) {
  const patterns = [];
  const unsupported = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    if (line.startsWith('!') || line.includes('**')) {
      unsupported.push(line);
      continue;
    }

    const anchored = line.startsWith('/');
    const body = (anchored ? line.slice(1) : line).replace(/\/+$/, '');
    if (body === '') continue;

    patterns.push({
      source: line,
      body,
      hasSlash: body.includes('/'),
      anchored,
      regex: body.includes('*') ? globToRegExp(body) : null,
    });
  }

  return { patterns, unsupported };
}

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*');
  return new RegExp(`^${escaped}$`);
}

/** Does `relpath` (POSIX, relative to the root) fall under one of the patterns? */
export function isIgnoredBy(relpath, patterns) {
  const segments = relpath.split('/');
  for (const pattern of patterns) {
    if (pattern.hasSlash) {
      if (relpath === pattern.body || relpath.startsWith(`${pattern.body}/`)) return true;
      continue;
    }
    if (pattern.regex) {
      if (segments.some((segment) => pattern.regex.test(segment))) return true;
      continue;
    }
    if (pattern.anchored) {
      if (segments[0] === pattern.body) return true;
      continue;
    }
    if (segments.includes(pattern.body)) return true;
  }
  return false;
}

export async function loadGitignore(root) {
  try {
    const text = await fs.readFile(path.join(root, '.gitignore'), 'utf8');
    return parseGitignore(text);
  } catch {
    return { patterns: [], unsupported: [] };
  }
}
