import { SEVERITY } from './rules.js';

export class Style {
  constructor(enabled) {
    this.enabled =
      enabled ??
      (process.stdout.isTTY === true &&
        !process.env.NO_COLOR &&
        process.env.TERM !== 'dumb');
  }

  wrap(code, text) {
    return this.enabled ? `\u001b[${code}m${text}\u001b[0m` : text;
  }

  bold(text) { return this.wrap('1', text); }
  dim(text) { return this.wrap('2', text); }
  red(text) { return this.wrap('31', text); }
  green(text) { return this.wrap('32', text); }
  yellow(text) { return this.wrap('33', text); }
  cyan(text) { return this.wrap('36', text); }
}

/**
 * Group by rule, not by file.
 *
 * A portability problem is a *class* of problem: one greedy `.gitattributes`
 * produces forty CRLF findings, and forty file names tell you nothing that the
 * one sentence "your shell scripts are CRLF" does not. Each group therefore
 * states the failure once, then lists where it happens.
 */
export function render(findings, style, { root, fileCount, showBreaks = true } = {}) {
  const lines = [];
  lines.push('');
  lines.push(
    `${style.bold('portlint')}  ${root}  ${style.dim(`${fileCount} files scanned`)}`
  );
  lines.push('');

  if (findings.length === 0) {
    lines.push(
      style.green(style.bold('No portability landmines found.')) +
        style.dim(' This tree should survive a checkout on Linux, macOS and Windows.')
    );
    lines.push('');
    return lines.join('\n');
  }

  const groups = new Map();
  for (const finding of findings) {
    if (!groups.has(finding.rule)) groups.set(finding.rule, []);
    groups.get(finding.rule).push(finding);
  }

  const ordered = [...groups.entries()].sort((a, b) => {
    const severityOf = (group) =>
      group[1].some((f) => f.severity === SEVERITY.ERROR) ? 0 : 1;
    return severityOf(a) - severityOf(b) || a[0].localeCompare(b[0]);
  });

  for (const [rule, group] of ordered) {
    const isError = group.some((finding) => finding.severity === SEVERITY.ERROR);
    const badge = isError ? style.red('error') : style.yellow('warn ');
    const fixable = group.some((finding) => finding.fixable);
    const tail = fixable ? style.dim('  [--fix can repair this]') : '';
    lines.push(`${badge}  ${style.bold(rule)}  ${style.dim(`× ${group.length}`)}${tail}`);
    if (showBreaks) {
      lines.push(`       ${style.dim(group[0].breaks)}`);
    }
    for (const finding of group.slice(0, 8)) {
      lines.push(`       ${style.cyan(finding.location)}  ${finding.message}`);
    }
    if (group.length > 8) {
      lines.push(style.dim(`       ... and ${group.length - 8} more`));
    }
    lines.push('');
  }

  const errors = findings.filter((f) => f.severity === SEVERITY.ERROR).length;
  const warnings = findings.length - errors;
  lines.push(
    `${errors} error(s), ${warnings} warning(s) across ${
      new Set(findings.map((f) => f.relpath)).size
    } file(s)`
  );
  lines.push('');
  return lines.join('\n');
}

export function renderFixes(changed, style) {
  if (changed.length === 0) {
    return style.dim('--fix: nothing to repair.');
  }
  const lines = [style.bold('--fix rewrote:')];
  for (const entry of changed) {
    if (entry.ok) {
      lines.push(
        `  ${style.green('fixed')}  ${entry.relpath}  ${style.dim(
          `${entry.rules.join(', ')}, -${entry.bytesRemoved} bytes`
        )}`
      );
    } else {
      lines.push(`  ${style.red('failed')} ${entry.relpath}  ${entry.error}`);
    }
  }
  return lines.join('\n');
}
