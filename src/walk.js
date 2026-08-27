import { promises as fs } from 'node:fs';
import path from 'node:path';

import { isIgnoredBy, loadGitignore } from './gitignore.js';

const DEFAULT_IGNORES = [
  '.git',
  'node_modules',
  '__pycache__',
  '.venv',
  'venv',
  'dist',
  'build',
  'coverage',
  '.next',
  '.cache',
  'vendor',
  'target',
];

/** Text-ish files we are willing to read for content rules. */
const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tiff',
  '.pdf', '.zip', '.gz', '.bz2', '.xz', '.7z', '.rar', '.tar',
  '.mp3', '.mp4', '.mov', '.avi', '.mkv', '.wav', '.flac', '.ogg',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.so', '.dll', '.dylib', '.exe', '.bin', '.o', '.a', '.class',
  '.pyc', '.pyd', '.wasm', '.db', '.sqlite', '.sqlite3',
]);

const MAX_CONTENT_BYTES = 2 * 1024 * 1024;

/**
 * One file, as the rules see it.
 *
 * `content` is null for anything we decided not to read: binaries, files over
 * the size cap, and unreadable entries. Rules must treat null as "unknown",
 * never as "clean" -- a rule that silently passes on unread files reports a
 * green repo it never looked at.
 */
export class FileRecord {
  constructor({ relpath, abspath, size, isSymlink, content, mode }) {
    this.relpath = relpath;
    this.abspath = abspath;
    this.size = size;
    this.isSymlink = isSymlink;
    this.content = content;
    this.mode = mode;
  }

  get extension() {
    return path.extname(this.relpath).toLowerCase();
  }

  get basename() {
    return path.basename(this.relpath);
  }

  /** Decoded text, or null when there is no readable content. */
  text() {
    if (this.content === null) return null;
    if (this._text === undefined) {
      this._text = this.content.toString('utf8');
    }
    return this._text;
  }

  /** True when the bytes contain a NUL, the usual "this is binary" signal. */
  looksBinary() {
    if (this.content === null) return false;
    return this.content.includes(0);
  }
}

function isIgnored(relpath, ignores) {
  const parts = relpath.split('/');
  return ignores.some(
    (pattern) => parts.includes(pattern) || relpath === pattern
  );
}

/**
 * Collect every file under `root`.
 *
 * Directory entries are read with `withFileTypes` so a symlink is recognised
 * *without* following it. Following symlinks here would both duplicate work
 * and hang on a loop -- and a symlink is itself one of the things we report.
 */
export async function walk(
  root,
  { ignore = [], maxBytes = MAX_CONTENT_BYTES, useGitignore = true } = {}
) {
  const ignores = [...DEFAULT_IGNORES, ...ignore];
  const gitignore = useGitignore
    ? await loadGitignore(root)
    : { patterns: [], unsupported: [] };
  const files = [];

  async function visit(directory, prefix) {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relpath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (isIgnored(relpath, ignores)) continue;
      if (isIgnoredBy(relpath, gitignore.patterns)) continue;
      const abspath = path.join(directory, entry.name);

      if (entry.isSymbolicLink()) {
        let stat = null;
        try {
          stat = await fs.lstat(abspath);
        } catch {
          /* keep going: an unreadable link is still a link */
        }
        files.push(
          new FileRecord({
            relpath,
            abspath,
            size: stat ? stat.size : 0,
            isSymlink: true,
            content: null,
            mode: stat ? stat.mode : 0,
          })
        );
        continue;
      }

      if (entry.isDirectory()) {
        await visit(abspath, relpath);
        continue;
      }

      if (!entry.isFile()) continue;

      let stat;
      try {
        stat = await fs.lstat(abspath);
      } catch {
        continue;
      }

      let content = null;
      const extension = path.extname(entry.name).toLowerCase();
      if (!BINARY_EXTENSIONS.has(extension) && stat.size <= maxBytes) {
        try {
          content = await fs.readFile(abspath);
        } catch {
          content = null;
        }
      }

      files.push(
        new FileRecord({
          relpath,
          abspath,
          size: stat.size,
          isSymlink: false,
          content,
          mode: stat.mode,
        })
      );
    }
  }

  await visit(root, '');
  files.sort((a, b) => a.relpath.localeCompare(b.relpath));
  files.gitignoreUnsupported = gitignore.unsupported;
  return files;
}
