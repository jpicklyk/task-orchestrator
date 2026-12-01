// Item d6282659 (P12 A1): the text of the two commit rules and the manifest history. Scenarios S14 and S15 of the frozen test-plan.
//
// Oracles: task-scope change 4 and AC4/AC5. protocol.commit gives the Seat trailer as two lines standing alone in a fenced block,
// exactly `Seat: <seat>` and `Seat: <seat>-a<n>`, the line form hasSeatLine reads (exported by scripts/run-exec-lib.mjs; its
// accepted forms are pinned in scripts/tests/verify-sweep-scenarios.test.mjs S1 and S5). commit-message holds the Co-Authored-By
// trailer and none of the mechanical commit form. commit-discipline stays a pointer naming both keys, with no git command.
// Manifest: each new key has one hash, the sha256 of the LF-normalized rule file (normalizeForFingerprint, as the parity test);
// commit-discipline keeps its three shipped hashes and appends one.
// BLIND test author: only the rule files' text is read here, as the data under test, never an implementation file.
//
// Fixture condition for each absence assertion: the same check against the protocol.commit text finds the string, so a check
// that could not match fails there.
// Forbidden-construct declaration: none.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { hasSeatLine } from '../../scripts/run-exec-lib.mjs'
import { normalizeForFingerprint } from '../config-sync.mjs'

const PLUGIN = fileURLToPath(new URL('../../', import.meta.url)).replace(/[/\\]$/, '')
const BUNDLED = join(PLUGIN, 'bundled-rules')
const MANIFEST = JSON.parse(readFileSync(join(BUNDLED, 'manifest.json'), 'utf8'))
const NL = String.fromCharCode(10)
const CR = String.fromCharCode(13)
const FENCE = String.fromCharCode(96).repeat(3)

const rawOf = (key) => readFileSync(join(BUNDLED, `${key}.md`), 'utf8')
const lf = (s) => s.split(CR + NL).join(NL)
const textOf = (key) => lf(rawOf(key))
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const sectionOf = (text, name) => {
  const at = text.split(NL).findIndex((l) => l === `## ${name}`)
  if (at === -1) return null
  const rest = text.split(NL).slice(at + 1)
  const end = rest.findIndex((l) => l.startsWith('## '))
  return (end === -1 ? rest : rest.slice(0, end)).join(NL)
}

const PC = textOf('protocol.commit')
const CM = textOf('commit-message')
const CD = textOf('commit-discipline')

/** The lines of `text` that are exactly the template, and whether each sits inside a fenced block. */
function standaloneLines(text, template) {
  const lines = text.split(NL)
  let fenced = false
  const hits = []
  for (const line of lines) {
    if (line.startsWith(FENCE)) fenced = !fenced
    else if (line === template) hits.push({ line, fenced })
  }
  return hits
}

test('S14: each rule file starts with its own heading', () => {
  assert.equal(PC.split(NL)[0], '# protocol.commit')
  assert.equal(CM.split(NL)[0], '# commit-message')
  assert.equal(CD.split(NL)[0], '# commit-discipline')
})

test('S14: protocol.commit gives two standalone Seat lines in a fenced block; a seat name, and a seat name with 1, substituted into them pass hasSeatLine', () => {
  const plain = standaloneLines(PC, 'Seat: <seat>')
  const suffixed = standaloneLines(PC, 'Seat: <seat>-a<n>')
  assert.equal(plain.length, 1, 'exactly one bare Seat line')
  assert.equal(suffixed.length, 1, 'exactly one suffixed Seat line')
  assert.equal(plain[0].fenced, true, 'the bare line is inside a fenced block')
  assert.equal(suffixed[0].fenced, true, 'the suffixed line is inside a fenced block')
  for (const seat of ['implementer', 'test-author', 'reviewer.docs']) {
    assert.equal(hasSeatLine(`why${NL}${NL}${plain[0].line.replace('<seat>', seat)}`, seat), true, `bare form for ${seat}`)
    const withN = suffixed[0].line.replace('<seat>', seat).replace('<n>', '1')
    assert.equal(hasSeatLine(`why${NL}${NL}${withN}`, seat), true, `suffixed form for ${seat}`)
  }
  // probes: n = 0 and n = 01 are not a reseat suffix, so the template must be read with a real n (twin of the passes above)
  assert.equal(hasSeatLine(`x${NL}${suffixed[0].line.replace('<seat>', 'implementer').replace('<n>', '0')}`, 'implementer'), false, 'a0')
  assert.equal(hasSeatLine(`x${NL}${suffixed[0].line.replace('<seat>', 'implementer').replace('<n>', '01')}`, 'implementer'), false, 'a01')
  assert.equal(hasSeatLine(`x${NL}${suffixed[0].line.replace('<seat>', 'implementer').replace('<n>', '12')}`, 'implementer'), true, 'a12')
})

test('S14 probe: the same text read with CRLF line endings gives the same standalone lines and the same accepted forms', () => {
  const crlf = PC.split(NL).join(CR + NL)
  assert.deepEqual(standaloneLines(lf(crlf), 'Seat: <seat>').length, 1)
  assert.equal(hasSeatLine(`why${CR}${NL}Seat: implementer${CR}${NL}`, 'implementer'), true)
  // the file itself is read LF-normalized for these checks; a stored CRLF file would normalize to the same text
  assert.equal(lf(rawOf('protocol.commit')), PC)
})

test('S14: protocol.commit holds the path-scoped form and the subject tag; its claude section holds the git forms', () => {
  assert.ok(PC.includes('--only'))
  assert.ok(PC.includes('[<short'))
  const claude = sectionOf(PC, 'claude:')
  assert.notEqual(claude, null, 'a "## claude:" section')
  for (const form of ['git ', 'add', 'commit --only', 'show --stat', 'reset --soft', 'checkout']) assert.ok(claude.includes(form), `claude section holds ${form}`)
})

test('S14: commit-message holds Co-Authored-By and none of the Seat line, --only, "-- <" or the subject tag; its claude section shows the -m parts', () => {
  assert.ok(CM.includes('Co-Authored-By'))
  for (const forbidden of ['Seat:', '--only', '-- <', '[<short']) {
    assert.equal(CM.includes(forbidden), false, `commit-message holds ${forbidden}`)
  }
  for (const present of ['Seat:', '--only', '[<short']) assert.ok(PC.includes(present), `fixture: protocol.commit holds ${present}, so the scan above can match`)
  const claude = sectionOf(CM, 'claude:')
  assert.notEqual(claude, null, 'a "## claude:" section')
  assert.ok(claude.includes('-m'), 'the claude section shows the -m message parts')
  // Ambiguity self-resolved from the rule text's public wording (task-scope: "says they go into the commit form"): the key name is not required.
  assert.ok(claude.includes('commit form'), 'and says they go into the commit form')
})

test('S14: commit-discipline names both keys and holds no git command', () => {
  assert.ok(CD.includes('protocol.commit'))
  assert.ok(CD.includes('commit-message'))
  assert.equal(CD.includes('git '), false, 'no git command in the pointer')
  assert.equal(PC.includes('git '), true, 'fixture: the git forms live in protocol.commit')
})

test('S15: the manifest ends the append-only history of each new key at its current normalized sha256 and holds the three shipped hashes plus one for commit-discipline', () => {
  const hashOf = (key) => sha(normalizeForFingerprint(readFileSync(join(BUNDLED, `${key}.md`))))
  for (const key of ['protocol.commit', 'commit-message']) {
    assert.ok(Array.isArray(MANIFEST[key]), `${key} is in the manifest`)
    const hashes = MANIFEST[key]
    assert.ok(hashes.length >= 1, key)
    assert.equal(new Set(hashes).size, hashes.length, `${key} history is append-only, no repeated hash`)
    assert.equal(hashes[hashes.length - 1], hashOf(key), key)
  }
  const history = MANIFEST['commit-discipline']
  assert.equal(history.length, 4)
  assert.deepEqual(history.slice(0, 3), [
    '7f0235ee3031df777d915245d5bb72c2ee73c2d61665b64a82b9f808183566cd',
    'a99549664ae6ff2bb3deca22f92a18f949e42e2da141e54cec52032fb43dd39b',
    '7ae8e863e5fcda4798bb40a57ff5799fb1226642141a172d6246f650f8912686',
  ])
  assert.equal(history[3], hashOf('commit-discipline'))
  assert.notEqual(history[3], history[2], 'the pointer text is a new hash')
  // CRLF probe: the stored bytes with CRLF endings hash the same after normalization
  const crlf = Buffer.from(textOf('protocol.commit').split(NL).join(CR + NL))
  assert.equal(sha(normalizeForFingerprint(crlf)), MANIFEST['protocol.commit'].at(-1))
})
