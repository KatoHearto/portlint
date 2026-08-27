import { promises as fs } from 'node:fs';
import path from 'node:path';

/**
 * The only two repairs that are safe to make without asking.
 *
 * Both are byte-level and reversible in meaning: stripping a byte order mark
 * and turning CRLF into LF change how the file *runs*, never what it says.
 * Every other finding needs a human decision -- renaming a file, choosing
 * which of two case-colliding files survives, replacing a hardcoded path with
 * a configurable one -- so `--fix` deliberately refuses to guess at those.
 */
const FIXABLE_RULES = new Set(['crlf-in-script', 'bom']);

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

export function stripBom(buffer) {
  if (buffer.length >= 3 && buffer.subarray(0, 3).equals(BOM)) {
    return buffer.subarray(3);
  }
  return buffer;
}

export function crlfToLf(buffer) {
  const out = Buffer.alloc(buffer.length);
  let written = 0;
  for (let index = 0; index < buffer.length; index += 1) {
    const byte = buffer[index];
    if (byte === 0x0d && buffer[index + 1] === 0x0a) continue; // drop the CR
    out[written] = byte;
    written += 1;
  }
  return out.subarray(0, written);
}

/**
 * Apply the safe repairs and report exactly what changed.
 *
 * Returns one entry per file actually rewritten. A file whose bytes come out
 * identical is not rewritten at all: touching it would produce a diff that
 * claims a change nobody made.
 */
export async function applyFixes(root, findings) {
  const byPath = new Map();
  for (const finding of findings) {
    if (!FIXABLE_RULES.has(finding.rule)) continue;
    if (!byPath.has(finding.relpath)) byPath.set(finding.relpath, new Set());
    byPath.get(finding.relpath).add(finding.rule);
  }

  const changed = [];
  for (const [relpath, rules] of [...byPath].sort()) {
    const abspath = path.join(root, relpath);
    let buffer;
    try {
      buffer = await fs.readFile(abspath);
    } catch (error) {
      changed.push({ relpath, rules: [...rules], ok: false, error: String(error.message) });
      continue;
    }

    const before = buffer;
    if (rules.has('bom')) buffer = stripBom(buffer);
    if (rules.has('crlf-in-script')) buffer = crlfToLf(buffer);

    if (buffer.equals(before)) continue;

    try {
      await fs.writeFile(abspath, buffer);
      changed.push({
        relpath,
        rules: [...rules].sort(),
        ok: true,
        bytesRemoved: before.length - buffer.length,
      });
    } catch (error) {
      changed.push({ relpath, rules: [...rules], ok: false, error: String(error.message) });
    }
  }
  return changed;
}

export { FIXABLE_RULES };
