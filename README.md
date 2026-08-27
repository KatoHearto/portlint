# portlint

[![CI](https://github.com/KatoHearto/portlint/actions/workflows/ci.yml/badge.svg)](https://github.com/KatoHearto/portlint/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](package.json)

**"Works on my machine" is a statement about one machine.**

`portlint` finds the things in a repository that break on somebody else's
operating system — the ones your own machine cannot even show you, because it
is the machine where they work.

No dependencies. One command.

---

## Use it

```bash
npx portlint
npx portlint path/to/repo --fix
```

Node 18+.

## What it finds

| Rule | Level | What actually breaks |
|---|---|---|
| `crlf-in-script` | error | `bad interpreter: /bin/sh^M: no such file or directory` |
| `reserved-name` | error | `git checkout` fails on Windows — `aux.txt`, `nul`, `com1` cannot be created |
| `illegal-char` | error | `< > : " \| ? *` and control characters are rejected by Windows |
| `trailing-space-or-dot` | error | Windows silently strips it; the path stops matching |
| `case-collision` | error | `README.md` and `Readme.md` are one file on macOS and Windows — one silently disappears |
| `bom` | error / warn | the shebang is no longer first on the line; strict JSON parsers reject the file |
| `path-too-long` | warn | checkout fails on Windows without long-path support |
| `mixed-eol` | warn | the next save rewrites the whole file and buries the real diff |
| `symlink` | warn | Windows checks it out as a text file containing the target path |
| `absolute-path` | warn | `/home/daniel/...` exists on exactly one machine |

Every rule predicts a **specific failure on a named platform**. Style opinions
are not portability problems and are not in here.

## What it looks like

The repository ships a generator for a tree containing every landmine:

```console
$ node examples/make_landmines.js
$ npx portlint examples/landmines --no-color

portlint  examples/landmines  9 files scanned

error  bom  × 1  [--fix can repair this]
       the shebang is no longer the first thing on the line, and strict JSON parsers reject the file outright
       package-fixture.json  the file starts with a UTF-8 byte order mark

error  crlf-in-script  × 1  [--fix can repair this]
       on Linux and macOS the shell reads the trailing \r as part of the interpreter path: "bad interpreter: /bin/sh^M: no such file or directory"
       deploy.sh  4 CRLF line ending(s) in a file that must be LF

error  reserved-name  × 1
       git checkout fails on Windows — the file cannot be created at all
       docs/aux.txt  "aux.txt" is a reserved device name on Windows

error  trailing-space-or-dot  × 1
       Windows silently strips it, so the path no longer matches
       docs/notes.txt   the filename ends in a space or a dot

warn   absolute-path  × 1
       this path exists on exactly one machine
       src/load.js:4  hardcoded a Linux home directory: /home/daniel/

warn   path-too-long  × 1
       checkout fails on Windows without long-path support — and the limit counts the clone directory too, so the real budget is smaller than this
       deep/level-0-with-a-long-name/.../file.txt  the path is 315 characters, over the 200 limit

4 error(s), 2 warning(s) across 6 file(s)
```

Findings are grouped **by rule, not by file**. One bad `.gitattributes`
produces forty CRLF findings, and forty file names tell you nothing that the
single sentence *"your shell scripts are CRLF"* does not.

### The demo demonstrates itself

The example tree has to be *generated*, never committed — a repository holding
`aux.txt`, or two files differing only by case, could not be checked out on
Windows at all. The demo would break the very machines it warns about.

Run the generator on Windows and it says so:

```console
$ node examples/make_landmines.js
built 10 file(s) under ...\examples\landmines

This filesystem silently changed or merged these names:
  src/Readme.md
  docs/report:draft.md

That is the demonstration, not a bug in the demo: portlint cannot report a
landmine your own filesystem refuses to store. Run the same demo on Linux to
see the case-collision and illegal-char findings appear.
```

Windows merged `README.md` and `Readme.md` into one file and turned the colon
into an NTFS alternate data stream. **That is the entire problem in one
paragraph**: the machine that creates these landmines is never the machine that
trips over them — which is why this belongs in CI, on an OS you do not use.

## `--fix`

Repairs exactly two rules: `crlf-in-script` and `bom`. Both are byte-level and
change how a file *runs*, never what it says.

Everything else needs a human decision — renaming a file, choosing which of two
case-colliding files survives, replacing a hardcoded path with a configurable
one — so `--fix` refuses to guess. After fixing, the tree is **re-analysed from
disk** rather than the findings subtracted: the only trustworthy statement about
what is left is another look.

```console
$ npx portlint . --fix
--fix rewrote:
  fixed  deploy.sh  bom, crlf-in-script, -7 bytes
```

## Staying quiet where it should

**The root `.gitignore` is honoured.** Reporting on files git does not track is
noise. Only the unambiguous part of the syntax is implemented — plain names,
`dir/`, `a/b`, and a single `*` inside one segment. Negations (`!x`) and `**`
are **skipped and listed as unsupported**, never guessed at: a wrong guess at a
negation would hide a file you explicitly asked to keep, which is the one
mistake an ignore implementation must not make. `--no-gitignore` turns it off.

**Two suppression markers**, because one is not honest enough:

```js
// portlint-ignore: this path is the documented example
const example = '/home/daniel/example';

// portlint-ignore-file: this file IS the rule
```

`portlint-ignore` silences the line it sits on and the line below it.
`portlint-ignore-file` silences the whole file, for the cases where the file
*is* the subject — the rule's own source, its tests, a fixture generator.

**`absolute-path` is a code rule, not a prose rule.** A README explaining
*"never hardcode `/home/you/...`"* contains the string and is entirely correct.
Firing there teaches people to disable the rule, and then it protects nothing.

## Options

| Flag | Meaning |
|---|---|
| `--fix` | repair the two safely fixable rules |
| `--json` | machine-readable findings on stdout |
| `--ignore <name>` | skip a directory or file name; repeatable |
| `--disable <rule>` | turn off one rule; repeatable |
| `--max-path <n>` | path length budget (default 200) |
| `--warnings-as-errors` | exit 1 on warnings too |
| `--no-gitignore` | do not read the root `.gitignore` |
| `--no-color` | plain output |
| `--rules` | list the rule names |

### Exit codes

| Code | Meaning |
|---|---|
| `0` | clean (or warnings only, without `--warnings-as-errors`) |
| `1` | errors found |
| `2` | misuse |

## In CI

```yaml
- run: npx portlint . --warnings-as-errors
```

The default path budget is **200**, not 260. Windows counts the whole absolute
path, and your CI runner's checkout directory is part of it — a 259-character
repo path still fails once somebody clones into
`C:\Users\a.longish.name\projects\`.

## Design notes

**No rule fires on something that merely looks untidy.** `auxiliary.txt` is not
`aux.txt`. A space in a filename is legal on every platform. `/usr/bin/env` and
`/tmp` are the same everywhere. A linter that cries wolf gets switched off, and
then it catches nothing at all.

**One finding per problem.** `C:/Users/daniel` matches both the Windows pattern
and the macOS pattern nested inside it. Overlapping matches are resolved
most-specific-first, so one mistake is reported once — otherwise the count
teaches you to distrust the count.

**Unread files are unknown, not clean.** Binaries and files over 2 MB are not
read. Rules see `content === null` and stay silent rather than passing, because
a green report about files nobody opened is worse than no report.

**Symlinks are detected without being followed.** Following them would duplicate
work and hang on a loop — and a symlink is itself one of the things reported.

## Honest limits

- **It cannot see what your filesystem cannot store.** Run it in CI on Linux to
  catch case collisions and illegal characters; those are invisible from
  Windows and macOS, as the demo above shows.
- **It reads the working tree, not the git index.** It cannot tell you that a
  file lost its executable bit in a commit, or that `core.autocrlf` will
  translate on checkout. `git ls-files --eol` is the tool for that.
- **`absolute-path` is deliberately narrow.** Only user home directories are
  flagged, because those are the ones that are never right. A hardcoded
  `/opt/myapp` may well be correct in your deployment, and guessing would make
  the rule noise.
- **Ten rules, not a hundred.** Each one earns its place by predicting a real,
  named failure. If you hit a portability bug this misses, that is a good issue
  to open.

## License

MIT — see [LICENSE](LICENSE).
