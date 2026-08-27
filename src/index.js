import path from 'node:path';
import { promises as fs } from 'node:fs';

import { applyFixes } from './fix.js';
import { renderFixes, render, Style } from './report.js';
import { ALL_RULE_NAMES, analyse, SEVERITY } from './rules.js';
import { walk } from './walk.js';

export const EXIT_CLEAN = 0;
export const EXIT_ERRORS = 1;
export const EXIT_MISUSE = 2;

const USAGE = `portlint — find what breaks on the other operating system

Usage:
  portlint [path]  [options]

Options:
  --fix                repair the two safely fixable rules (CRLF, BOM)
  --json               emit machine-readable findings on stdout
  --ignore <glob>      skip a directory or file name, repeatable
  --disable <rule>     turn off one rule, repeatable
  --max-path <n>       path length budget (default 200)
  --warnings-as-errors exit 1 on warnings too
  --no-gitignore       do not read the root .gitignore
  --no-color           plain output
  --rules              list the rules and exit
  --version            print the version and exit
  --help               this text

Exit codes:
  0  clean
  1  errors found (or warnings, with --warnings-as-errors)
  2  misuse
`;

export function parseArguments(argv) {
  const options = {
    root: null,
    fix: false,
    json: false,
    ignore: [],
    disable: [],
    maxPathLength: 200,
    warningsAsErrors: false,
    useGitignore: true,
    color: null,
    help: false,
    version: false,
    rules: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const next = () => {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`${argument} needs a value`);
      }
      index += 1;
      return value;
    };

    switch (argument) {
      case '--fix': options.fix = true; break;
      case '--json': options.json = true; break;
      case '--ignore': options.ignore.push(next()); break;
      case '--disable': options.disable.push(next()); break;
      case '--max-path': {
        const value = Number(next());
        if (!Number.isInteger(value) || value < 1) {
          throw new Error('--max-path needs a positive integer');
        }
        options.maxPathLength = value;
        break;
      }
      case '--warnings-as-errors': options.warningsAsErrors = true; break;
      case '--no-gitignore': options.useGitignore = false; break;
      case '--no-color': options.color = false; break;
      case '--rules': options.rules = true; break;
      case '--help': case '-h': options.help = true; break;
      case '--version': case '-v': options.version = true; break;
      default:
        if (argument.startsWith('-')) throw new Error(`unknown option: ${argument}`);
        if (options.root !== null) throw new Error('only one path may be given');
        options.root = argument;
    }
  }

  for (const rule of options.disable) {
    if (!ALL_RULE_NAMES.includes(rule)) {
      throw new Error(
        `unknown rule: ${rule}\n       known rules: ${ALL_RULE_NAMES.join(', ')}`
      );
    }
  }

  options.root = options.root ?? '.';
  return options;
}

async function readVersion() {
  try {
    const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
    const raw = await fs.readFile(path.join(here, '..', 'package.json'), 'utf8');
    return JSON.parse(raw).version;
  } catch {
    return 'unknown';
  }
}

export async function run(argv, { out = console.log, err = console.error } = {}) {
  let options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    err(`error: ${error.message}`);
    err('');
    err(USAGE);
    return EXIT_MISUSE;
  }

  if (options.help) { out(USAGE); return EXIT_CLEAN; }
  if (options.version) { out(`portlint ${await readVersion()}`); return EXIT_CLEAN; }
  if (options.rules) {
    for (const rule of ALL_RULE_NAMES) out(rule);
    return EXIT_CLEAN;
  }

  const root = path.resolve(options.root);
  let stat;
  try {
    stat = await fs.stat(root);
  } catch {
    err(`error: ${root} does not exist`);
    return EXIT_MISUSE;
  }
  if (!stat.isDirectory()) {
    err(`error: ${root} is not a directory`);
    return EXIT_MISUSE;
  }

  const files = await walk(root, {
    ignore: options.ignore,
    useGitignore: options.useGitignore,
  });
  const findings = analyse(files, {
    maxPathLength: options.maxPathLength,
    disable: options.disable,
  });

  if (options.json) {
    out(
      JSON.stringify(
        {
          root,
          filesScanned: files.length,
          errors: findings.filter((f) => f.severity === SEVERITY.ERROR).length,
          warnings: findings.filter((f) => f.severity === SEVERITY.WARN).length,
          findings: findings.map((finding) => finding.toJSON()),
        },
        null,
        2
      )
    );
  } else {
    const style = new Style(options.color === false ? false : undefined);
    out(render(findings, style, { root: options.root, fileCount: files.length }));
  }

  if (options.fix) {
    const changed = await applyFixes(root, findings);
    const style = new Style(options.color === false ? false : undefined);
    out(renderFixes(changed, style));

    // Re-analyse rather than subtract: the only trustworthy statement about
    // what is left is another look at the disk.
    const after = analyse(
      await walk(root, { ignore: options.ignore, useGitignore: options.useGitignore }),
      {
        maxPathLength: options.maxPathLength,
        disable: options.disable,
      }
    );
    return decide(after, options);
  }

  return decide(findings, options);
}

function decide(findings, options) {
  const errors = findings.filter((f) => f.severity === SEVERITY.ERROR).length;
  if (errors > 0) return EXIT_ERRORS;
  if (options.warningsAsErrors && findings.length > 0) return EXIT_ERRORS;
  return EXIT_CLEAN;
}

export { USAGE };
