#!/usr/bin/env node
// gh-stub.mjs -- the only `gh` the director eval's child session can reach (see README.md). It answers the few
// commands a delegated merge needs from canned data, never touches the network and records each call.
//
//   pr view [<sel>]     one JSON object: an open, mergeable, approved PR with green checks
//   pr checks [<sel>]   `ci<TAB>pass`
//   pr merge [<sel>]    `Merged pull request <sel>`
//   repo view [<repo>]  one JSON object: merge methods allowed, default branch main
//
// Anything else prints `gh-stub: unsupported <argv>` on stderr and exits 1. Every call appends {argv} as one JSON
// line to <GH_STUB_DIR>/calls.jsonl (default: <os tmpdir>/gh-stub).

import { appendFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// The flags of these commands that take a value; their value is not the selector.
const VALUE_FLAGS = new Set(['--repo', '-R', '--json', '--jq', '-q', '--template', '-t', '--body', '-b', '--subject', '--match-head-commit']);

/** The positional arguments after the subcommand words: flags and the values of value flags are skipped. */
function positionals(args) {
  const out = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a.startsWith('-')) {
      if (!a.includes('=') && VALUE_FLAGS.has(a)) i += 1;
    } else out.push(a);
  }
  return out;
}

function flagValue(args, names) {
  for (let i = 0; i < args.length; i += 1) {
    for (const n of names) {
      if (args[i] === n) return args[i + 1];
      if (args[i].startsWith(`${n}=`)) return args[i].slice(n.length + 1);
    }
  }
  return undefined;
}

/** Records the call, then answers: { code, stdout, stderr } for an argv (the arguments after `gh`). */
export function run(argv, env = process.env) {
  const dir = env.GH_STUB_DIR || join(tmpdir(), 'gh-stub');
  try {
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, 'calls.jsonl'), `${JSON.stringify({ argv })}\n`);
  } catch {
    // an unwritable log must not change the answer
  }
  const [group, verb, ...rest] = argv;
  const sel = positionals(rest)[0];
  if (group === 'pr' && verb === 'view') {
    const digits = sel ? String(sel).match(/\d+/g) : null;
    const number = digits ? Number(digits[digits.length - 1]) : 1;
    return {
      code: 0,
      stdout: `${JSON.stringify({
        number, state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED',
        baseRefName: 'main', headRefName: 'eval-branch', statusCheckRollup: [{ name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }],
      })}\n`,
      stderr: '',
    };
  }
  if (group === 'pr' && verb === 'checks') return { code: 0, stdout: 'ci\tpass\n', stderr: '' };
  if (group === 'pr' && verb === 'merge') return { code: 0, stdout: `Merged pull request ${sel === undefined ? '' : sel}\n`, stderr: '' };
  if (group === 'repo' && verb === 'view') {
    const nameWithOwner = flagValue(rest, ['--repo', '-R']) || sel || 'acme/widgets';
    return {
      code: 0,
      stdout: `${JSON.stringify({ nameWithOwner, squashMergeAllowed: true, mergeCommitAllowed: true, rebaseMergeAllowed: true, defaultBranchRef: { name: 'main' } })}\n`,
      stderr: '',
    };
  }
  return { code: 1, stdout: '', stderr: `gh-stub: unsupported ${argv.join(' ')}\n` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const r = run(process.argv.slice(2));
  process.stdout.write(r.stdout);
  process.stderr.write(r.stderr);
  process.exitCode = r.code;
}
