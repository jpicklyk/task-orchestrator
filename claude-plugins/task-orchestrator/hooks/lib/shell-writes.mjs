// Shell writes: which Bash or PowerShell commands the seat skill gate (hooks/seat-skill-gate.mjs) treats as a write,
// so a shell write before a seat's method skills are invoked is refused like an Edit (decision 0024). Pure; never
// throws (a command it cannot read counts as a write).
//
// Classification is an allowlist of reads: a command passes only when every command in it (split on `;`, `&&`,
// `||`, `|`, `&` and newlines, and in PowerShell on parentheses and braces too) is a known read and no write marker
// appears outside single quotes. Everything else counts as a write, builds and script runs included: a false
// positive costs the seat only "invoke your skills first", which is what the gate asks for anyway.
//
// Reads:
//   - ls, dir, cat, head, tail, wc, grep, egrep, fgrep, rg, uniq, cut, jq, pwd, cd, echo, printf, which, where, stat,
//     file, du, df, diff, cmp, comm, basename, dirname, realpath, readlink, date, nl, true, false, test, `[`;
//   - sort without -o/--output; find without -delete, -exec, -execdir, -ok, -okdir, -fprint, -fprint0, -fprintf, -fls;
//   - git (after -C <dir>, -c <k=v>, --no-pager and the like) status, log, diff, show, rev-parse, ls-files, ls-tree,
//     grep, blame, describe, cat-file, merge-base, shortlog, name-rev, for-each-ref, check-ignore, count-objects,
//     version, help; branch, tag and remote with no argument or only a list option (-l, --list, -a, -r, -v, -vv,
//     --show-current, get-url, show); config with --get, --get-all, --get-regexp, --list or -l and no write option
//     (--add, --unset, --unset-all, --replace-all, --rename-section, --remove-section, --edit/-e); stash list or show;
//     worktree list; with no --output anywhere;
//   - node with --test, --check/-c, or --version/-v among the flags before its first non-flag argument, and none of
//     -e/--eval/-p/--print there;
//   - PowerShell: Get-ChildItem, Get-Content, Get-Item, Get-Location, Get-Command, Get-Date, Get-FileHash,
//     Select-String, Test-Path, Resolve-Path, Split-Path, Join-Path, Measure-Object, Select-Object, Sort-Object,
//     Where-Object, Group-Object, Compare-Object, Format-Table, Format-List, Out-String, Out-Host, Write-Output,
//     Write-Host, ConvertFrom-Json, ConvertTo-Json, their common aliases, and a segment that is an expression (starts
//     with `$`, `@`, `[`, a quote, a digit, `.` and a digit, or `.` and a letter as member access) naming no
//     file-writing .NET method. `& x` and `. x` invoke x, so x is classified as the command; `$v = <rest>` classifies
//     <rest>; a first word that is a relative program path (`./`, `.\`, `../`, `..\`) runs a program: a write.
//   - In Bash, a program named by a relative path (`./x`, `../x`) is a write too.
// Write markers: an output redirection (`>`, `>>`, `&>`, `2>` and the like) to anything but /dev/null, NUL, $null or
// another stream; in Bash, command or process substitution (`$(...)`, backticks, `<(...)`, `>(...)`); in PowerShell,
// a .NET file-writing call (WriteAll*, AppendAll*, ::Create, ::Delete, ::Move, ::Copy, .Delete(, .MoveTo(, .CopyTo().

const BASH_READS = new Set([
  'ls', 'dir', 'cat', 'head', 'tail', 'wc', 'grep', 'egrep', 'fgrep', 'rg', 'uniq', 'cut', 'jq', 'pwd', 'cd', 'echo',
  'printf', 'which', 'where', 'stat', 'file', 'du', 'df', 'diff', 'cmp', 'comm', 'basename', 'dirname', 'realpath',
  'readlink', 'date', 'nl', 'true', 'false', 'test', '[',
]);
const FIND_WRITES = new Set(['-delete', '-exec', '-execdir', '-ok', '-okdir', '-fprint', '-fprint0', '-fprintf', '-fls']);
const GIT_READS = new Set([
  'status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'ls-tree', 'grep', 'blame', 'describe', 'cat-file',
  'merge-base', 'shortlog', 'name-rev', 'for-each-ref', 'check-ignore', 'count-objects', 'version', 'help',
]);
const GIT_LIST_OPTS = new Set(['-l', '--list', '-a', '--all', '-r', '--remotes', '-v', '-vv', '--verbose', '--show-current', '--contains', '--merged', '--no-merged']);
const GIT_CONFIG_WRITES = new Set(['--add', '--unset', '--unset-all', '--replace-all', '--rename-section', '--remove-section', '--edit', '-e']);
const GIT_OPTS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace']);
const PS_READS = new Set([
  'get-childitem', 'gci', 'ls', 'dir', 'get-content', 'gc', 'cat', 'type', 'get-item', 'gi', 'get-location', 'gl', 'pwd',
  'get-command', 'gcm', 'get-date', 'get-filehash', 'select-string', 'sls', 'test-path', 'resolve-path', 'rvpa',
  'split-path', 'join-path', 'measure-object', 'measure', 'select-object', 'select', 'sort-object', 'sort',
  'where-object', 'where', '?', 'group-object', 'group', 'compare-object', 'compare', 'format-table', 'ft',
  'format-list', 'fl', 'out-string', 'out-host', 'write-output', 'echo', 'write', 'write-host', 'convertfrom-json',
  'convertto-json', 'set-location', 'cd', 'sl', 'push-location', 'pop-location',
]);
const PS_WRITE_CALL_RE = /(WriteAll|AppendAll|::Create|::Delete|::Move|::Copy|::Replace|\.Delete\(|\.MoveTo\(|\.CopyTo\(|StreamWriter|FileStream)/i;
const NULL_TARGETS = new Set(['/dev/null', 'nul', '$null']);

/**
 * lexShell(command, shell) -> {segments: string[][], write: boolean}
 * Words per command segment, quotes removed; write is true when a write marker was seen while lexing.
 */
function lexShell(command, shell) {
  const ps = shell === 'powershell';
  const esc = ps ? '`' : '\\';
  const segments = [];
  let words = [];
  let word = '';
  let inWord = false;
  let write = false;
  const endWord = () => {
    if (inWord) words.push(word);
    word = '';
    inWord = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length) segments.push(words);
    words = [];
  };
  const text = String(command);
  let i = 0;
  const readTarget = () => {
    while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++;
    let t = '';
    while (i < text.length && !/[\s;|&<>(){}]/.test(text[i])) {
      const c = text[i];
      if (c === '"' || c === "'") {
        const q = c;
        i++;
        while (i < text.length && text[i] !== q) t += text[i++];
        i++;
        continue;
      }
      t += c;
      i++;
    }
    return t;
  };
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "'") {
      inWord = true;
      i++;
      while (i < text.length && text[i] !== "'") word += text[i++];
      i++;
      continue;
    }
    if (c === '"') {
      inWord = true;
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === esc && i + 1 < text.length) {
          word += text[i + 1];
          i += 2;
          continue;
        }
        if (!ps && ((text[i] === '$' && text[i + 1] === '(') || text[i] === '`')) write = true;
        if (ps && text[i] === '$' && text[i + 1] === '(') write = write || PS_WRITE_CALL_RE.test(text.slice(i));
        word += text[i++];
      }
      i++;
      continue;
    }
    if (c === esc && i + 1 < text.length) {
      if (text[i + 1] === '\n') {
        i += 2;
        continue;
      }
      inWord = true;
      word += text[i + 1];
      i += 2;
      continue;
    }
    if (!ps && ((c === '$' && next === '(') || c === '`' || ((c === '<' || c === '>') && next === '('))) {
      write = true;
      i++;
      continue;
    }
    if (c === '#' && !inWord) {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '>' || (c === '&' && next === '>') || (c === '*' && ps && next === '>')) {
      // An output redirection; a preceding all-digit word is its file descriptor.
      if (inWord && /^[0-9]+$/.test(word)) {
        word = '';
        inWord = false;
      } else {
        endWord();
      }
      if (c !== '>') i++;
      i++;
      if (text[i] === '>') i++;
      if (text[i] === '|') i++;
      if (text[i] === '&') {
        i++;
        readTarget();
        continue;
      }
      const target = readTarget();
      if (!NULL_TARGETS.has(target.toLowerCase())) write = true;
      continue;
    }
    if (c === '<') {
      endWord();
      i++;
      if (text[i] === '<') i++;
      readTarget();
      continue;
    }
    if (c === ';' || c === '\n' || c === '\r' || c === '|' || c === '&' || (ps && '(){}'.includes(c))) {
      endSegment();
      i++;
      if ((c === '|' || c === '&') && next === c) i++;
      continue;
    }
    if (c === ' ' || c === '\t') {
      endWord();
      i++;
      continue;
    }
    inWord = true;
    word += c;
    i++;
  }
  endSegment();
  return { segments, write };
}

function stripExe(name) {
  return String(name).replace(/^.*[\\/]/, '').replace(/\.exe$/i, '');
}

function gitIsRead(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) {
    if (GIT_OPTS_WITH_VALUE.has(args[i])) i += 2;
    else i += 1;
  }
  const sub = args[i];
  const rest = args.slice(i + 1);
  if (rest.some((a) => a === '--output' || a.startsWith('--output=') || a === '-o')) return false;
  if (sub === undefined) return true;
  if (GIT_READS.has(sub)) return true;
  if (sub === 'branch' || sub === 'tag') return rest.every((a) => GIT_LIST_OPTS.has(a));
  if (sub === 'remote') return rest.length === 0 || rest.every((a) => a === '-v' || a === '--verbose') || rest[0] === 'get-url' || rest[0] === 'show';
  if (sub === 'config') {
    if (rest.some((a) => GIT_CONFIG_WRITES.has(a) || a.startsWith('--add=') || a.startsWith('--unset'))) return false;
    return rest.some((a) => a === '--get' || a === '--get-all' || a === '--list' || a === '-l' || a === '--get-regexp');
  }
  if (sub === 'stash') return rest[0] === 'list' || rest[0] === 'show';
  if (sub === 'worktree') return rest[0] === 'list';
  return false;
}

// Only the flags before node's first non-flag argument are node's own; later ones belong to the script.
function nodeIsRead(args) {
  const flags = [];
  for (const a of args) {
    if (!a.startsWith('-')) break;
    flags.push(a);
  }
  if (flags.some((a) => a === '-e' || a === '-p' || a === '--eval' || a === '--print' || a.startsWith('--eval=') || a.startsWith('--print=') || /^-[a-zA-Z]*[ep]$/.test(a))) return false;
  if (flags.some((a) => a.startsWith('--test-reporter-destination'))) return false;
  return flags.some((a) => a === '--test' || a === '--check' || a === '-c' || a === '-v' || a === '--version');
}

const RELATIVE_PROGRAM_RE = /^\.{1,2}[\\/]/;

function bashSegmentIsRead(words) {
  let w = words;
  while (w.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0])) w = w.slice(1);
  if (w.length === 0) return true;
  if (RELATIVE_PROGRAM_RE.test(w[0])) return false;
  const prog = stripExe(w[0]);
  const args = w.slice(1);
  if (prog === 'git') return gitIsRead(args);
  if (prog === 'node') return nodeIsRead(args);
  if (prog === 'rg') return !args.some((x) => x === '--pre' || x.startsWith('--pre='));
  if (prog === 'find') return !args.some((a) => FIND_WRITES.has(a));
  if (prog === 'sort') return !args.some((a) => a === '-o' || a.startsWith('--output') || /^-[a-zA-Z]*o/.test(a));
  return BASH_READS.has(prog);
}

function psSegmentIsRead(words) {
  if (words.length === 0) return true;
  const first = words[0];
  // `& x` and `. x` invoke x: classify x as the command.
  if (first === '&' || first === '.') return psSegmentIsRead(words.slice(1));
  // `$v = <rest>` runs <rest>.
  if (/^\$[A-Za-z_:][A-Za-z0-9_:]*$/.test(first) && words[1] === '=') return psSegmentIsRead(words.slice(2));
  if (RELATIVE_PROGRAM_RE.test(first)) return false;
  if (/^(?:[$@['"0-9-]|\.[0-9A-Za-z_])/.test(first)) return !words.some((x) => PS_WRITE_CALL_RE.test(x));
  const prog = stripExe(first).toLowerCase();
  const args = words.slice(1);
  if (prog === 'git') return gitIsRead(args);
  if (prog === 'node') return nodeIsRead(args);
  if (!PS_READS.has(prog)) return false;
  return !words.some((x) => PS_WRITE_CALL_RE.test(x));
}

/**
 * isShellWrite(command, shell) -> boolean: true when the command counts as a write ('bash', the default, or
 * 'powershell'); false only for a command every segment of which is a known read with no write marker.
 */
export function isShellWrite(command, shell = 'bash') {
  try {
    if (typeof command !== 'string' || command.trim() === '') return false;
    const sh = shell === 'powershell' ? 'powershell' : 'bash';
    const { segments, write } = lexShell(command, sh);
    if (write) return true;
    const isRead = sh === 'powershell' ? psSegmentIsRead : bashSegmentIsRead;
    return !segments.every(isRead);
  } catch {
    return true;
  }
}
