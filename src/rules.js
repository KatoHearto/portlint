/**
 * The rules.
 *
 * Every rule answers one question: *what breaks, on which platform, for
 * somebody who did not write this file?* A rule earns its place only if the
 * failure it predicts is real and specific -- "bad interpreter: /bin/sh^M",
 * "cannot create file", "the wrong one of two files won". Style opinions are
 * not portability problems and are not in here.
 */

const RESERVED_WINDOWS_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

// Windows rejects < > : " | ? * and every control character. Spaces and
// hyphens are perfectly legal and must never be reported: a linter that
// cries wolf about a file called `my report.txt` gets switched off, and
// then it catches nothing at all.
const ILLEGAL_WINDOWS_CHARS = /[<>:"|?*\u0000-\u001f]/;

const SHELL_EXTENSIONS = new Set(['.sh', '.bash', '.zsh', '.ksh', '.command']);

const SHELL_FILENAMES = new Set([
  'Dockerfile', 'Makefile', 'configure', 'entrypoint', 'gradlew',
]);

// portlint-ignore-file: this file IS the rule. The strings below are the
// patterns it searches for, not paths it depends on.
const HOME_PATH_PATTERNS = [
  { pattern: /\/home\/[A-Za-z0-9._-]+\//g, label: 'a Linux home directory' },
  { pattern: /\/Users\/[A-Za-z0-9._-]+\//g, label: 'a macOS home directory' },
  { pattern: /[A-Za-z]:[\\/]Users[\\/][A-Za-z0-9._-]+/g, label: 'a Windows user profile' },
  { pattern: /\/root\/[A-Za-z0-9._-]+/g, label: "the root user's home directory" },
];

export const SEVERITY = { ERROR: 'error', WARN: 'warn' };

export class Finding {
  constructor({ rule, severity, relpath, line = null, message, breaks, fixable = false }) {
    this.rule = rule;
    this.severity = severity;
    this.relpath = relpath;
    this.line = line;
    this.message = message;
    this.breaks = breaks;
    this.fixable = fixable;
  }

  get location() {
    return this.line === null ? this.relpath : `${this.relpath}:${this.line}`;
  }

  toJSON() {
    return {
      rule: this.rule,
      severity: this.severity,
      path: this.relpath,
      line: this.line,
      message: this.message,
      breaks: this.breaks,
      fixable: this.fixable,
    };
  }
}

/** Does this file have to keep LF line endings to work at all? */
export function needsUnixLineEndings(file) {
  if (SHELL_EXTENSIONS.has(file.extension)) return true;
  if (SHELL_FILENAMES.has(file.basename)) return true;
  if (file.basename.startsWith('Dockerfile')) return true;
  const text = file.text();
  return text !== null && text.startsWith('#!');
}

export function lineOfOffset(text, offset) {
  let line = 1;
  for (let index = 0; index < offset && index < text.length; index += 1) {
    if (text[index] === '\n') line += 1;
  }
  return line;
}

// --- per-file rules --------------------------------------------------------

function reservedName(file) {
  const stem = file.basename.split('.')[0].toUpperCase();
  if (!RESERVED_WINDOWS_NAMES.has(stem)) return [];
  return [
    new Finding({
      rule: 'reserved-name',
      severity: SEVERITY.ERROR,
      relpath: file.relpath,
      message: `"${file.basename}" is a reserved device name on Windows`,
      breaks: 'git checkout fails on Windows — the file cannot be created at all',
    }),
  ];
}

function illegalCharacters(file) {
  const findings = [];
  const name = file.basename;
  const match = name.match(ILLEGAL_WINDOWS_CHARS);
  if (match) {
    const shown = match[0].charCodeAt(0) < 32
      ? `\\u${match[0].charCodeAt(0).toString(16).padStart(4, '0')}`
      : match[0];
    findings.push(
      new Finding({
        rule: 'illegal-char',
        severity: SEVERITY.ERROR,
        relpath: file.relpath,
        message: `the filename contains "${shown}", which Windows forbids`,
        breaks: 'git checkout fails on Windows',
      })
    );
  }
  if (/[ .]$/.test(name)) {
    findings.push(
      new Finding({
        rule: 'trailing-space-or-dot',
        severity: SEVERITY.ERROR,
        relpath: file.relpath,
        message: 'the filename ends in a space or a dot',
        breaks: 'Windows silently strips it, so the path no longer matches',
      })
    );
  }
  return findings;
}

function pathTooLong(file, { maxPathLength }) {
  if (file.relpath.length <= maxPathLength) return [];
  return [
    new Finding({
      rule: 'path-too-long',
      severity: SEVERITY.WARN,
      relpath: file.relpath,
      message: `the path is ${file.relpath.length} characters, over the ${maxPathLength} limit`,
      breaks:
        'checkout fails on Windows without long-path support — and the limit counts ' +
        'the clone directory too, so the real budget is smaller than this',
    }),
  ];
}

function symlink(file) {
  if (!file.isSymlink) return [];
  return [
    new Finding({
      rule: 'symlink',
      severity: SEVERITY.WARN,
      relpath: file.relpath,
      message: 'this is a symbolic link',
      breaks:
        'without Developer Mode or elevation, Windows checks it out as a text file ' +
        'containing the target path',
    }),
  ];
}

function lineEndings(file) {
  const text = file.text();
  if (text === null || file.looksBinary()) return [];

  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/(?<!\r)\n/g) || []).length;
  const findings = [];

  if (crlf > 0 && needsUnixLineEndings(file)) {
    findings.push(
      new Finding({
        rule: 'crlf-in-script',
        severity: SEVERITY.ERROR,
        relpath: file.relpath,
        message: `${crlf} CRLF line ending(s) in a file that must be LF`,
        breaks:
          'on Linux and macOS the shell reads the trailing \\r as part of the ' +
          'interpreter path: "bad interpreter: /bin/sh^M: no such file or directory"',
        fixable: true,
      })
    );
  } else if (crlf > 0 && lf > 0) {
    findings.push(
      new Finding({
        rule: 'mixed-eol',
        severity: SEVERITY.WARN,
        relpath: file.relpath,
        message: `mixed line endings: ${crlf} CRLF and ${lf} LF`,
        breaks:
          'every editor that normalises on save rewrites the whole file, burying the ' +
          'real change in a diff nobody can review',
      })
    );
  }
  return findings;
}

function byteOrderMark(file) {
  if (file.content === null || file.content.length < 3) return [];
  const hasBom =
    file.content[0] === 0xef && file.content[1] === 0xbb && file.content[2] === 0xbf;
  if (!hasBom) return [];

  const critical = needsUnixLineEndings(file) || file.extension === '.json';
  return [
    new Finding({
      rule: 'bom',
      severity: critical ? SEVERITY.ERROR : SEVERITY.WARN,
      relpath: file.relpath,
      message: 'the file starts with a UTF-8 byte order mark',
      breaks: critical
        ? 'the shebang is no longer the first thing on the line, and strict JSON ' +
          'parsers reject the file outright'
        : 'some parsers and compilers treat the BOM as content',
      fixable: true,
    }),
  ];
}

/**
 * Where a hardcoded home directory is a defect rather than a sentence.
 *
 * Prose is not code. A README explaining "never write /home/daniel/..." or a
 * test asserting that the rule fires both *contain* the string and are both
 * completely correct. Firing there teaches people to run the linter with the
 * rule disabled, and then it protects nothing.
 */
const CODE_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts',
  '.py', '.rb', '.php', '.go', '.rs', '.java', '.kt', '.scala', '.cs',
  '.c', '.h', '.cc', '.cpp', '.hpp', '.swift', '.dart', '.lua', '.pl',
  '.sh', '.bash', '.zsh', '.ps1', '.bat', '.cmd',
  '.json', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.env', '.properties',
  '.gradle', '.tf', '.hcl',
]);

const SUPPRESSION_MARKER = 'portlint-ignore';
const FILE_SUPPRESSION_MARKER = 'portlint-ignore-file';

/**
 * Two suppression markers, because one is not enough to be honest with.
 *
 * `portlint-ignore` on a line -- or on the line directly above it -- silences
 * that one line. `portlint-ignore-file` anywhere silences the whole file, for
 * the cases where the file *is* the subject: the rule's own source, its tests,
 * a fixture generator. Pretending a line marker could cover a block would
 * quietly under-suppress and leave people confused about why the marker did
 * nothing.
 */
export function fileIsSuppressed(text) {
  return text.includes(FILE_SUPPRESSION_MARKER);
}

/** Lines carrying the marker themselves, or carrying it on the line above. */
export function suppressedLines(text) {
  const suppressed = new Set();
  const lines = text.split('\n');
  lines.forEach((line, index) => {
    if (!line.includes(SUPPRESSION_MARKER)) return;
    if (line.includes(FILE_SUPPRESSION_MARKER)) return;
    suppressed.add(index + 1);
    suppressed.add(index + 2);
  });
  return suppressed;
}

function hardcodedHomePaths(file) {
  const text = file.text();
  if (text === null || file.looksBinary()) return [];
  if (!CODE_EXTENSIONS.has(file.extension) && !needsUnixLineEndings(file)) return [];
  if (fileIsSuppressed(text)) return [];
  const suppressed = suppressedLines(text);

  // Collect every candidate first, then keep only non-overlapping ones.
  // `C:/Users/daniel` is matched both by the Windows pattern and, inside it,
  // by the macOS one. Reporting the same characters twice under two different
  // labels makes one mistake look like two and teaches the reader to distrust
  // the count.
  const candidates = [];
  for (const { pattern, label } of HOME_PATH_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      candidates.push({ start: match.index, end: match.index + match[0].length, text: match[0], label });
    }
  }

  // Longest match first at any given position: the most specific pattern wins.
  candidates.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));

  const findings = [];
  let claimedUntil = -1;
  for (const candidate of candidates) {
    if (candidate.start < claimedUntil) continue;
    claimedUntil = candidate.end;
    const line = lineOfOffset(text, candidate.start);
    if (suppressed.has(line)) continue;
    findings.push(
      new Finding({
        rule: 'absolute-path',
        severity: SEVERITY.WARN,
        relpath: file.relpath,
        line,
        message: `hardcoded ${candidate.label}: ${candidate.text}`,
        breaks: 'this path exists on exactly one machine',
      })
    );
  }
  return findings;
}

// --- whole-tree rules ------------------------------------------------------

function caseCollisions(files) {
  const byLowercase = new Map();
  for (const file of files) {
    const key = file.relpath.toLowerCase();
    if (!byLowercase.has(key)) byLowercase.set(key, []);
    byLowercase.get(key).push(file.relpath);
  }

  const findings = [];
  for (const [, group] of byLowercase) {
    if (group.length < 2) continue;
    const sorted = [...group].sort();
    for (const relpath of sorted) {
      findings.push(
        new Finding({
          rule: 'case-collision',
          severity: SEVERITY.ERROR,
          relpath,
          message: `differs only by case from: ${sorted.filter((p) => p !== relpath).join(', ')}`,
          breaks:
            'on macOS and Windows these are one file — whichever is written last wins, ' +
            'and the other silently disappears',
        })
      );
    }
  }
  return findings;
}

export const FILE_RULES = [
  reservedName,
  illegalCharacters,
  pathTooLong,
  symlink,
  lineEndings,
  byteOrderMark,
  hardcodedHomePaths,
];

export const TREE_RULES = [caseCollisions];

export const ALL_RULE_NAMES = [
  'reserved-name',
  'illegal-char',
  'trailing-space-or-dot',
  'path-too-long',
  'symlink',
  'crlf-in-script',
  'mixed-eol',
  'bom',
  'absolute-path',
  'case-collision',
];

export function analyse(files, options = {}) {
  const settings = { maxPathLength: 200, ...options };
  const findings = [];
  for (const file of files) {
    for (const rule of FILE_RULES) {
      findings.push(...rule(file, settings));
    }
  }
  for (const rule of TREE_RULES) {
    findings.push(...rule(files, settings));
  }

  const disabled = new Set(settings.disable || []);
  const kept = findings.filter((finding) => !disabled.has(finding.rule));
  kept.sort(
    (a, b) =>
      a.relpath.localeCompare(b.relpath) ||
      (a.line ?? 0) - (b.line ?? 0) ||
      a.rule.localeCompare(b.rule)
  );
  return kept;
}
