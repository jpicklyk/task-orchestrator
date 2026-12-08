#!/usr/bin/env node
// post-merge-cleanup.mjs --inputs <step inputs json> --runs <other runs json>
// Removes what a shipped run created; the judgement is lib/post-merge-cleanup.mjs. Prints
// {removed, left:[{thing, reason}], absent, deletedIgnored}. Exit 0: judged, even when things are left. Exit 1: nothing could be
// judged (no repository, or the merge commit is not available). Exit 2: wrong arguments.

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { cleanup, CleanupError } from './lib/post-merge-cleanup.mjs'

const ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1' }

function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: ENV, timeout: 60000, maxBuffer: 64 * 1024 * 1024 })
  return { status: r.status === null ? 1 : r.status, stdout: r.stdout || '', stderr: r.stderr || (r.error ? r.error.message : '') }
}

function readJson(flag) {
  const i = process.argv.indexOf(flag)
  const path = i === -1 ? undefined : process.argv[i + 1]
  if (!path) throw new CleanupError(2, 'usage: post-merge-cleanup.mjs --inputs <file> --runs <file>')
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  } catch (e) {
    throw new CleanupError(2, `${flag} ${path}: ${e.message}`)
  }
}

try {
  const report = cleanup({ inputs: readJson('--inputs'), runs: readJson('--runs'), cwd: process.cwd(), git })
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
} catch (e) {
  process.stderr.write(`post-merge-cleanup: ${e.message}\n`)
  process.exitCode = e instanceof CleanupError ? e.code : 1
}
