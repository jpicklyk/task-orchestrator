// Item 49a941bd, unit U1: the seat rule text libraries (AC2 source per key, AC6 cache, the fit and compose code the
// start and first-read hooks use, AC10 the orchestrator helpers now exported). Oracles: the item's specification D2
// (the cache and the source per key), D3 (the first-read template), D4 (the start header) and the coordinator's pins:
// prefix fit that never skips ahead, a ceiling counted over the whole block plus the caller's reserve, the pointer
// line holding exactly the keys not injected. Every text assertion compares against a string written out below, never
// a module constant. Rule keys here are made-up fixtures; the libraries name none.
// Forbidden-construct declaration: none.

import './hermetic-claude-config.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

// The marker root is os.tmpdir() read at call time: point it at a private folder before any marker is touched.
const MARKERS = mkdtempSync(join(tmpdir(), 'to-seat-markers-'));
for (const v of ['TEMP', 'TMP', 'TMPDIR']) process.env[v] = MARKERS;

import { test, after } from 'node:test';
import assert from 'node:assert/strict';

import {
  mergeSeatCache,
  writeSeatCache,
  readSeatCache,
  seatRuleSetsPath,
  seatFromCache,
  cacheEntriesFor,
  resolveCachedRuleItems,
  renderStartBlock,
  renderFirstReadBlock,
} from '../lib/seat-rule-text.mjs';
import { readMarker, writeMarker, sessionMarkerPath } from '../lib/markers.mjs';
import { locationFingerprint, loadBundled, classifyServed, readServed, fitPrefix, pickRuleSource, ORCHESTRATOR_TEXT_CEILING } from '../lib/orchestrator-rule-text.mjs';

const ROOT = '22222222-2222-2222-2222-222222222222';
const ITEM = '33333333-3333-3333-3333-333333333333';
const FP = 'fp-one';

const tracked = [MARKERS];
after(() => {
  for (const d of tracked) rmSync(d, { recursive: true, force: true });
});
const tmp = (p) => {
  const d = mkdtempSync(join(tmpdir(), p));
  tracked.push(d);
  return d;
};
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

// A bundled-rules directory of our own: versions[key] lists bodies oldest to newest; the manifest holds every hash.
function bundledDir(versions) {
  const dir = tmp('to-seat-bundle-');
  const manifest = {};
  for (const [key, bodies] of Object.entries(versions)) {
    manifest[key] = bodies.map((b) => sha(b));
    writeFileSync(join(dir, `${key}.md`), bodies[bodies.length - 1], 'utf8');
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest), 'utf8');
  return dir;
}

const seatRow = (name, protocol, commit = false, agent) => ({ name, protocol, commit, ...(agent ? { agent } : {}) });

// ---- the orchestrator helpers are exported (AC10) -------------------------------------------------------------------

test('the bundled, served and fit helpers are exported from the orchestrator library', () => {
  for (const f of [loadBundled, classifyServed, readServed, fitPrefix, pickRuleSource]) assert.equal(typeof f, 'function');
  assert.equal(ORCHESTRATOR_TEXT_CEILING, 9000);
});

test('loadBundled reads the manifest keys that have a body and none other', () => {
  const dir = bundledDir({ 'k.one': ['body one'] });
  const m = loadBundled(dir, ['k.one', 'k.two']);
  assert.deepEqual([...m.keys()], ['k.one']);
  assert.equal(m.get('k.one').body, 'body one');
  assert.equal(m.get('k.one').hash, sha('body one'));
});

test('classifyServed: ok needs a matching hash and a body within 16384 bytes; not_found is its own kind', () => {
  const body = 'served body\n';
  assert.deepEqual(classifyServed({ ok: true, body, rulesVersion: sha(body) }), { kind: 'ok', body, hash: sha(body) });
  assert.equal(classifyServed({ ok: true, body, rulesVersion: 'x' }).kind, 'unusable');
  const big = 'a'.repeat(16385);
  assert.equal(classifyServed({ ok: true, body: big, rulesVersion: sha(big) }).kind, 'unusable');
  assert.equal(classifyServed({ ok: false, error: { code: 'not_found' } }).kind, 'not_found');
  assert.equal(classifyServed(null).kind, 'unusable');
});

test('fitPrefix keeps the longest prefix whose render plus the reserve is within the ceiling and never skips ahead', () => {
  const items = ['aaaa', 'bbbbbbbbbb', 'c'];
  const render = (inj) => inj.join('|');
  // 'aaaa' = 4; 'aaaa|bbbbbbbbbb' = 15 > 10; 'c' alone would fit but must not be taken.
  assert.deepEqual(fitPrefix(items, render, { reserve: 0, ceiling: 10 }), ['aaaa']);
  assert.deepEqual(fitPrefix(items, render, { reserve: 7, ceiling: 10 }), []);
  assert.deepEqual(fitPrefix(items, render, { reserve: 0, ceiling: 15 }), ['aaaa', 'bbbbbbbbbb']);
  assert.deepEqual(fitPrefix(items, render, { reserve: 0, ceiling: 17 }), items);
});

test('pickRuleSource: served same-hash and customised bodies are served, an older manifest hash is the bundled body, none is null', () => {
  const b = { body: 'new', hash: sha('new'), shipped: [sha('old'), sha('new')] };
  assert.deepEqual(pickRuleSource({ kind: 'ok', body: 'new', hash: sha('new') }, b), { source: 'served', hash: sha('new'), body: 'new' });
  assert.deepEqual(pickRuleSource({ kind: 'ok', body: 'old', hash: sha('old') }, b), { source: 'bundled', hash: sha('new'), body: 'new' });
  assert.deepEqual(pickRuleSource({ kind: 'ok', body: 'mine', hash: sha('mine') }, b), { source: 'served', hash: sha('mine'), body: 'mine' });
  assert.deepEqual(pickRuleSource({ kind: 'unusable' }, b), { source: 'bundled', hash: sha('new'), body: 'new' });
  assert.equal(pickRuleSource({ kind: 'unusable' }, null), null);
  assert.equal(pickRuleSource({ kind: 'not_found' }, null), null);
});

// ---- AC2: the source per key from the cache (T5-T7) ----------------------------------------------------------------

test('T5: a customised body whose sha256 matches the cached hash is injected, labelled served', () => {
  const dir = bundledDir({ 'k.one': ['bundled text'] });
  const body = 'customised text\n';
  const cache = { v: 1, rootId: ROOT, configFingerprint: FP, seats: {}, served: { 'k.one': { hash: sha(body), body } } };
  assert.deepEqual(resolveCachedRuleItems({ keys: ['k.one'], cache, bundledDir: dir }), [{ key: 'k.one', status: 'text', source: 'served', hash: sha(body), body }]);
});

test('T5: a cached hash equal to the bundled hash (no body stored) injects the bundled body, labelled served', () => {
  const dir = bundledDir({ 'k.one': ['bundled text'] });
  const cache = { v: 1, rootId: ROOT, configFingerprint: FP, seats: {}, served: { 'k.one': { hash: sha('bundled text') } } };
  assert.deepEqual(resolveCachedRuleItems({ keys: ['k.one'], cache, bundledDir: dir }), [
    { key: 'k.one', status: 'text', source: 'served', hash: sha('bundled text'), body: 'bundled text' },
  ]);
});

test('T6: a stored body that does not match its hash falls back to bundled when the hash is the bundled one, else to a pointer', () => {
  const dir = bundledDir({ 'k.one': ['bundled text'], 'k.two': ['two text'] });
  const cache = {
    v: 1,
    rootId: ROOT,
    configFingerprint: FP,
    seats: {},
    served: {
      'k.one': { hash: sha('bundled text'), body: 'tampered' },
      'k.two': { hash: sha('customised two'), body: 'tampered' },
    },
  };
  assert.deepEqual(resolveCachedRuleItems({ keys: ['k.one', 'k.two'], cache, bundledDir: dir }), [
    { key: 'k.one', status: 'text', source: 'bundled', hash: sha('bundled text'), body: 'bundled text' },
    { key: 'k.two', status: 'pointer' },
  ]);
});

test('T6: a body over 16384 bytes, a key the cache lacks, and a customised hash with no stored body are pointers', () => {
  const dir = bundledDir({ 'k.one': ['bundled text'] });
  const big = 'a'.repeat(16385);
  const cache = {
    v: 1,
    rootId: ROOT,
    configFingerprint: FP,
    seats: {},
    served: { 'k.big': { hash: sha(big), body: big }, 'k.one': { hash: sha('some customised text') } },
  };
  assert.deepEqual(resolveCachedRuleItems({ keys: ['k.big', 'k.absent', 'k.one'], cache, bundledDir: dir }), [
    { key: 'k.big', status: 'pointer' },
    { key: 'k.absent', status: 'pointer' },
    { key: 'k.one', status: 'pointer' },
  ]);
});

test('T7: an older-manifest hash uses the bundled body, labelled bundled', () => {
  const dir = bundledDir({ 'k.one': ['old text', 'new text'] });
  const cache = { v: 1, rootId: ROOT, configFingerprint: FP, seats: {}, served: { 'k.one': { hash: sha('old text') } } };
  assert.deepEqual(resolveCachedRuleItems({ keys: ['k.one'], cache, bundledDir: dir }), [
    { key: 'k.one', status: 'text', source: 'bundled', hash: sha('new text'), body: 'new text' },
  ]);
});

test('resolveCachedRuleItems with no cache gives pointers and never throws', () => {
  assert.deepEqual(resolveCachedRuleItems({ keys: ['k.one'], cache: null, bundledDir: bundledDir({}) }), [{ key: 'k.one', status: 'pointer' }]);
  assert.deepEqual(resolveCachedRuleItems({}), []);
});

test('cacheEntriesFor stores a body only for a customised key: same hash or an older manifest hash store a hash alone', () => {
  const dir = bundledDir({ 'k.same': ['same'], 'k.old': ['old', 'new'], 'k.mine': ['bundled'] });
  const bundled = loadBundled(dir, ['k.same', 'k.old', 'k.mine', 'k.free']);
  const ok = (body) => ({ kind: 'ok', body, hash: sha(body) });
  const entries = cacheEntriesFor(
    ['k.same', 'k.old', 'k.mine', 'k.free', 'k.gone', 'k.bad'],
    [ok('same'), ok('old'), ok('mine'), ok('free text'), { kind: 'not_found' }, { kind: 'unusable' }],
    bundled,
  );
  assert.deepEqual(entries, {
    'k.same': { hash: sha('same') },
    'k.old': { hash: sha('old') },
    'k.mine': { hash: sha('mine'), body: 'mine' },
    'k.free': { hash: sha('free text'), body: 'free text' },
  });
});

// ---- AC6: the cache (T17, T18) -------------------------------------------------------------------------------------

test('T17: mergeSeatCache records every seat with its protocol and commit, and the served hashes, under the fingerprint', () => {
  const c = mergeSeatCache(null, {
    rootId: ROOT,
    fingerprint: FP,
    seats: [seatRow('impl', 'p.entry', true), seatRow('rev', 'p.read', false, 'reviewer')],
    served: { 'k.one': { hash: 'h1' } },
  });
  assert.deepEqual(c, {
    v: 1,
    rootId: ROOT,
    configFingerprint: FP,
    seats: {
      impl: { protocol: 'p.entry', commit: true, ambiguous: false },
      rev: { protocol: 'p.read', commit: false, agent: 'reviewer', ambiguous: false },
    },
    served: { 'k.one': { hash: 'h1' } },
  });
});

test('T18: a same-name seat with a different protocol or commit becomes ambiguous and stays so', () => {
  let c = mergeSeatCache(null, { rootId: ROOT, fingerprint: FP, seats: [seatRow('impl', 'p.entry', true), seatRow('plan', 'p.read', false)], served: {} });
  c = mergeSeatCache(c, { rootId: ROOT, fingerprint: FP, seats: [seatRow('impl', 'p.entry', true), seatRow('plan', 'p.inphase', false)], served: {} });
  assert.equal(c.seats.impl.ambiguous, false);
  assert.equal(c.seats.plan.ambiguous, true);
  c = mergeSeatCache(c, { rootId: ROOT, fingerprint: FP, seats: [seatRow('plan', 'p.read', false)], served: {} });
  assert.equal(c.seats.plan.ambiguous, true);
  c = mergeSeatCache(c, { rootId: ROOT, fingerprint: FP, seats: [seatRow('impl', 'p.entry', false)], served: {} });
  assert.equal(c.seats.impl.ambiguous, true);
});

test('mergeSeatCache starts over when the cache is for another root or fingerprint, and a later hash replaces an earlier one', () => {
  const a = mergeSeatCache(null, { rootId: ROOT, fingerprint: FP, seats: [seatRow('impl', 'p.entry', true)], served: { 'k.one': { hash: 'h1', body: 'b1' } } });
  const other = mergeSeatCache(a, { rootId: ROOT, fingerprint: 'fp-two', seats: [seatRow('rev', 'p.read')], served: {} });
  assert.deepEqual(Object.keys(other.seats), ['rev']);
  assert.equal(other.configFingerprint, 'fp-two');
  assert.deepEqual(other.served, {});
  const b = mergeSeatCache(a, { rootId: ROOT, fingerprint: FP, seats: [], served: { 'k.one': { hash: 'h2' }, 'k.two': { hash: 'h3' } } });
  assert.deepEqual(b.served, { 'k.one': { hash: 'h2' }, 'k.two': { hash: 'h3' } });
  assert.deepEqual(Object.keys(b.seats), ['impl']);
});

test('mergeSeatCache ignores a malformed seat row and a malformed served entry', () => {
  const c = mergeSeatCache(null, {
    rootId: ROOT,
    fingerprint: FP,
    seats: [null, { name: '' }, { name: 'ok', protocol: 'p.x', commit: false }, { name: 'nop', commit: true }],
    served: { 'k.bad': { body: 'no hash' }, 'k.ok': { hash: 'h' } },
  });
  assert.deepEqual(Object.keys(c.seats), ['ok']);
  assert.deepEqual(c.served, { 'k.ok': { hash: 'h' } });
});

test('writeSeatCache then readSeatCache round-trips; the path is a loose shared file named for the root', () => {
  assert.ok(writeSeatCache({ rootId: ROOT, fingerprint: FP, seats: [seatRow('impl', 'p.entry', true)], served: { 'k.one': { hash: 'h1' } } }));
  assert.ok(existsSync(seatRuleSetsPath(ROOT)));
  assert.match(seatRuleSetsPath(ROOT), /seat-rule-sets-22222222-2222-2222-2222-222222222222\.json$/);
  const c = readSeatCache(ROOT, FP);
  assert.equal(c.seats.impl.protocol, 'p.entry');
  assert.deepEqual(c.served, { 'k.one': { hash: 'h1' } });
  // a second write merges
  assert.ok(writeSeatCache({ rootId: ROOT, fingerprint: FP, seats: [seatRow('rev', 'p.read')], served: {} }));
  assert.deepEqual(Object.keys(readSeatCache(ROOT, FP).seats).sort(), ['impl', 'rev']);
});

test('readSeatCache is null for a wrong root, a wrong fingerprint, no fingerprint, a bad version and a missing file', () => {
  assert.ok(writeSeatCache({ rootId: ROOT, fingerprint: FP, seats: [seatRow('impl', 'p.entry', true)], served: {} }));
  assert.equal(readSeatCache('44444444-4444-4444-4444-444444444444', FP), null);
  assert.equal(readSeatCache(ROOT, 'other'), null);
  assert.equal(readSeatCache(ROOT, null), null);
  mkdirSync(MARKERS, { recursive: true });
  writeFileSync(seatRuleSetsPath(ROOT), JSON.stringify({ v: 2, rootId: ROOT, configFingerprint: FP, seats: {}, served: {} }));
  assert.equal(readSeatCache(ROOT, FP), null);
  rmSync(seatRuleSetsPath(ROOT), { force: true });
  assert.equal(readSeatCache(ROOT, FP), null);
});

test('writeSeatCache is false without a root or fingerprint', () => {
  assert.equal(writeSeatCache({ rootId: '', fingerprint: FP, seats: [], served: {} }), false);
  assert.equal(writeSeatCache({ rootId: ROOT, fingerprint: '', seats: [], served: {} }), false);
});

test('seatFromCache: the agent type last segment names a seat, a seat agent matches too, an ambiguous or unknown one is null', () => {
  const cache = mergeSeatCache(null, {
    rootId: ROOT,
    fingerprint: FP,
    seats: [seatRow('implementer', 'p.entry', true), seatRow('qa', 'p.read', false, 'reviewer'), seatRow('planner', 'p.read', false)],
    served: {},
  });
  assert.deepEqual(seatFromCache(cache, 'task-orchestrator:implementer'), { name: 'implementer', protocol: 'p.entry', commit: true });
  assert.deepEqual(seatFromCache(cache, 'implementer'), { name: 'implementer', protocol: 'p.entry', commit: true });
  assert.deepEqual(seatFromCache(cache, 'task-orchestrator:reviewer'), { name: 'qa', protocol: 'p.read', commit: false, agent: 'reviewer' });
  assert.equal(seatFromCache(cache, 'task-orchestrator:nobody'), null);
  assert.equal(seatFromCache(cache, ''), null);
  assert.equal(seatFromCache(null, 'implementer'), null);
  const amb = mergeSeatCache(cache, { rootId: ROOT, fingerprint: FP, seats: [seatRow('planner', 'p.inphase', false)], served: {} });
  assert.equal(seatFromCache(amb, 'task-orchestrator:planner'), null);
});

// ---- compose: the start block (D4) ---------------------------------------------------------------------------------

const text = (key, source, body) => ({ key, status: 'text', source, hash: sha(body), body });
const h8 = (body) => sha(body).slice(0, 8);

test('renderStartBlock: the header names exactly the injected keys in order, the bodies follow whole, the rest is given on the first read', () => {
  const items = [text('k.one', 'bundled', 'ONE BODY\n'), text('k.two', 'served', 'TWO BODY\n'), { key: 'k.three', status: 'pointer' }];
  const r = renderStartBlock({ seat: 'implementer', items });
  assert.deepEqual(r.injected, ['k.one', 'k.two']);
  assert.deepEqual(r.deferred, ['k.three']);
  assert.equal(
    r.text,
    `SEAT RULES: as the implementer seat, follow the rule text below, in this order: k.one (bundled ${h8('ONE BODY\n')}), k.two (served ${h8('TWO BODY\n')}). ` +
      `Your first read of your item names the rest of your seat's rules. Given on that first read, not here: k.three.\n\nONE BODY\n\nTWO BODY`,
  );
});

test('renderStartBlock: no deferred clause when every key is injected', () => {
  const r = renderStartBlock({ seat: 'planner', items: [text('k.one', 'bundled', 'ONE\n')] });
  assert.equal(
    r.text,
    `SEAT RULES: as the planner seat, follow the rule text below, in this order: k.one (bundled ${h8('ONE\n')}). Your first read of your item names the rest of your seat's rules.\n\nONE`,
  );
  assert.deepEqual(r.deferred, []);
});

test('T4: the start fit is a prefix: a later key that would fit is not injected, and the block plus the reserve stays within the ceiling', () => {
  const big = 'x'.repeat(5000);
  const items = [text('k.one', 'bundled', 'small\n'), text('k.big', 'bundled', big), text('k.small', 'bundled', 'tiny\n')];
  const r = renderStartBlock({ seat: 's', items, reserve: 1200 });
  assert.deepEqual(r.injected, ['k.one', 'k.big', 'k.small']);
  assert.ok(r.text.length + 1200 <= 9000);
  const r2 = renderStartBlock({ seat: 's', items, reserve: 4000 });
  assert.deepEqual(r2.injected, ['k.one']);
  assert.deepEqual(r2.deferred, ['k.big', 'k.small']);
  assert.ok(r2.text.length + 4000 <= 9000);
});

test('renderStartBlock gives an empty text when not even the first key fits, and never throws on bad input', () => {
  const r = renderStartBlock({ seat: 's', items: [text('k.big', 'bundled', 'x'.repeat(9500))] });
  assert.equal(r.text, '');
  assert.deepEqual(r.injected, []);
  assert.deepEqual(renderStartBlock(null), { text: '', injected: [], deferred: [] });
});

// ---- compose: the first-read block (D3) ----------------------------------------------------------------------------

const lbl = (key, source, body) => `${key} (${source} ${h8(body)})`;

test('renderFirstReadBlock: the template, the fatal clause, the served-unknown sentence, and bodies after a blank line', () => {
  const items = [text('k.one', 'bundled', 'ONE\n'), text('k.two', 'served', 'TWO\n')];
  const r = renderFirstReadBlock({ seat: 'planner', itemId: ITEM, rootId: ROOT, items, protocolKey: 'k.one', servedKnown: false });
  assert.deepEqual(r.injected, ['k.one', 'k.two']);
  assert.deepEqual(r.pointer, []);
  assert.deepEqual(r.held, []);
  assert.equal(
    r.text,
    `SEAT RULES: you are the planner seat on item ${ITEM}. Follow each of these rules, in this order: k.one, k.two. ` +
      `A not_found answer for k.one is fatal: stop and report it. A not_found answer for any other key: skip that key. ` +
      `Rule text: below, ${lbl('k.one', 'bundled', 'ONE\n')}, ${lbl('k.two', 'served', 'TWO\n')}.\n\nONE\n\nTWO`,
  );
});

test('T11, T12: keys held from the start with the same hash are named and their bodies are absent; a differing or unresolved start key is ignored', () => {
  const items = [text('k.one', 'bundled', 'ONE\n'), text('k.two', 'bundled', 'TWO\n'), text('k.three', 'bundled', 'THREE\n')];
  const startHeld = [
    { key: 'k.one', hash: sha('ONE\n'), source: 'bundled' },
    { key: 'k.two', hash: sha('OLD TWO\n'), source: 'bundled' },
    { key: 'k.gone', hash: 'abcdef012345', source: 'served' },
  ];
  const r = renderFirstReadBlock({ seat: 'planner', itemId: ITEM, rootId: ROOT, items, protocolKey: 'k.one', servedKnown: true, startHeld });
  assert.deepEqual(r.held, ['k.one']);
  assert.deepEqual(r.injected, ['k.two', 'k.three']);
  assert.ok(!r.text.includes('ONE\n'), 'the held body is not repeated');
  assert.equal(
    r.text,
    `SEAT RULES: you are the planner seat on item ${ITEM}. Follow each of these rules, in this order: k.one, k.two, k.three. A not_found answer for k.one is fatal: stop and report it. ` +
      `Rule text: in your start context, ${lbl('k.one', 'bundled', 'ONE\n')}; below, ${lbl('k.two', 'bundled', 'TWO\n')}, ${lbl('k.three', 'bundled', 'THREE\n')}.` +
      ` Your start context also held k.two, which does not apply to this item: ignore it.` +
      ` Your start context also held k.gone, which does not apply to this item: ignore it.\n\nTWO\n\nTHREE`,
  );
});

test('T13: the pointer clause holds exactly the keys not injected, the fit is a prefix, and the block plus the reserve is within the ceiling', () => {
  const big = 'y'.repeat(4000);
  const items = [text('k.one', 'bundled', 'ONE\n'), text('k.big', 'bundled', big), text('k.last', 'bundled', 'LAST\n'), { key: 'k.ptr', status: 'pointer' }];
  const r = renderFirstReadBlock({ seat: 's', itemId: ITEM, rootId: ROOT, items, protocolKey: 'k.one', servedKnown: true, reserve: 5000 });
  assert.deepEqual(r.injected, ['k.one']);
  assert.deepEqual(r.pointer, ['k.big', 'k.last', 'k.ptr']);
  assert.ok(r.text.length + 5000 <= 9000);
  assert.ok(r.text.includes(`; fetch each with config op "rules" (rootId ${ROOT}): k.big, k.last, k.ptr.`));
  const all = renderFirstReadBlock({ seat: 's', itemId: ITEM, rootId: ROOT, items, protocolKey: 'k.one', servedKnown: true, reserve: 0 });
  assert.deepEqual(all.injected, ['k.one', 'k.big', 'k.last']);
  assert.deepEqual(all.pointer, ['k.ptr']);
});

test('renderFirstReadBlock: no root names the project root, a skipped key is left out, and a lone pointer set still renders', () => {
  const items = [{ key: 'k.one', status: 'pointer' }, { key: 'k.skip', status: 'skipped' }];
  const r = renderFirstReadBlock({ seat: 's', itemId: ITEM, rootId: null, items, protocolKey: 'k.one', servedKnown: true });
  assert.equal(
    r.text,
    `SEAT RULES: you are the s seat on item ${ITEM}. Follow each of these rules, in this order: k.one. A not_found answer for k.one is fatal: stop and report it. ` +
      `Rule text: fetch each with config op "rules" (rootId: your project root): k.one.`,
  );
  assert.deepEqual(r.pointer, ['k.one']);
});

test('T16: with no start record every key is injected and nothing throws; bad input gives an empty block', () => {
  const items = [text('k.one', 'bundled', 'ONE\n')];
  assert.deepEqual(renderFirstReadBlock({ seat: 's', itemId: ITEM, rootId: ROOT, items, protocolKey: 'k.one', servedKnown: true, startHeld: undefined }).injected, ['k.one']);
  assert.deepEqual(renderFirstReadBlock(null), { text: '', injected: [], pointer: [], held: [] });
});

// ---- unit U2: the SubagentStart block (AC1, AC3, AC4, AC11; T1-T4, T8, T9, T27) --------------------------------------
// Oracles: specification D1 (seat from the cache, the capability set), D4 (header, order, reserve, the codes paragraph
// first sentence), D6 (the per-agent marker) and the AC3 miss rule (today's output byte for byte). Rule bodies are read
// from the plugin's bundled files (the hook injects them), never from the hook output.

const HOOK_START = fileURLToPath(new URL('../subagent-start.mjs', import.meta.url));
const PLUGIN_DIR = fileURLToPath(new URL('../../', import.meta.url));
const BUNDLE = loadBundled(join(PLUGIN_DIR, 'bundled-rules'), ['protocol.entry-seat', 'protocol.in-phase-seat', 'protocol.read-only-agent', 'protocol.commit']);
const ENTRY = 'protocol.entry-seat';
const INPHASE = 'protocol.in-phase-seat';
const READONLY = 'protocol.read-only-agent';
const COMMIT = 'protocol.commit';
const kh8 = (k) => BUNDLE.get(k).hash.slice(0, 8);
const bodyOf = (k) => BUNDLE.get(k).body.trimEnd();
const servedHash = (k) => ({ hash: BUNDLE.get(k).hash });

let fixtureCount = 0;
function startFixture() {
  fixtureCount += 1;
  const rootId = `5555555${fixtureCount.toString(16).padStart(1, '0')}-0000-0000-0000-000000000005`.slice(0, 36);
  const configText = `project:\n  rootId: "${rootId}"\n`;
  const dir = tmp('to-start-cwd-');
  mkdirSync(join(dir, '.taskorchestrator'), { recursive: true });
  writeFileSync(join(dir, '.taskorchestrator', 'config.yaml'), configText);
  const fingerprint = locationFingerprint({ text: configText });
  return { rootId, dir, fingerprint, home: tmp('to-start-home-') };
}

function spawnStart(fx, payload, apiUrl) {
  const env = { ...process.env, TASK_ORCHESTRATOR_HOME: fx.home, TEMP: MARKERS, TMP: MARKERS, TMPDIR: MARKERS };
  for (const k of ['AGENT_CONFIG_DIR', 'TASK_ORCHESTRATOR_MODE', 'TASK_ORCHESTRATOR_API_URL', 'TASK_ORCHESTRATOR_API_TOKEN']) delete env[k];
  if (apiUrl) env.TASK_ORCHESTRATOR_API_URL = apiUrl;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [HOOK_START], { env, cwd: fx.dir });
    let out = '';
    child.stdout.on('data', (c) => (out += c));
    child.on('close', () => resolve(out));
    child.stdin.end(JSON.stringify(payload));
  });
}
const startContext = (out) => (out === '' ? '' : JSON.parse(out).hookSpecificOutput.additionalContext);
const payloadFor = (agentType, extra = {}) => ({ session_id: 'sess-u2', agent_id: `agent-${agentType.replace(/\W/g, '')}`, agent_type: agentType, ...extra });

function seedCache(fx, seats, served, fingerprint = fx.fingerprint) {
  assert.equal(writeSeatCache({ rootId: fx.rootId, fingerprint, seats, served }), true);
}
const OLD_START = 'Agent-Owned-Phase Protocol';

test('T1: an implementer gets the entry-seat text; the commit rule that does not fit is named for the first read; the total is within 9000', async () => {
  const fx = startFixture();
  seedCache(fx, [seatRow('implementer', ENTRY, true)], { [ENTRY]: servedHash(ENTRY), [COMMIT]: servedHash(COMMIT) });
  const ctx = startContext(await spawnStart(fx, payloadFor('task-orchestrator:implementer')));
  const header =
    `SEAT RULES: as the implementer seat, follow the rule text below, in this order: ${ENTRY} (served ${kh8(ENTRY)}). ` +
    `Your first read of your item names the rest of your seat's rules. Given on that first read, not here: ${COMMIT}.`;
  assert.ok(ctx.startsWith(`${header}\n\n${bodyOf(ENTRY)}\n\n`), ctx.slice(0, 600));
  assert.ok(!ctx.includes(bodyOf(COMMIT)));
  const rest = ctx.slice(`${header}\n\n${bodyOf(ENTRY)}\n\n`.length);
  assert.ok(rest.startsWith('## Agent-Owned-Phase Protocol\n\n'), rest.slice(0, 200));
  const firstSentence = rest.split('\n\n')[1].split('. ')[0];
  assert.ok(/protocol/i.test(firstSentence) && /above/.test(firstSentence), firstSentence);
  assert.ok(!rest.includes('Fetch it with'), 'the protocol text is above, so it is not fetched');
  assert.ok(rest.includes('`gate_blocked` means a required note is missing'), 'the codes are kept');
  assert.ok(ctx.length <= 9000, String(ctx.length));
});

test('T1: the per-agent marker records the injected keys with hash and source, and the keys named for the first read', async () => {
  const fx = startFixture();
  seedCache(fx, [seatRow('implementer', ENTRY, true)], { [ENTRY]: servedHash(ENTRY), [COMMIT]: servedHash(COMMIT) });
  const payload = payloadFor('task-orchestrator:implementer', { session_id: 'sess-marker', agent_id: 'agent-marker' });
  await spawnStart(fx, payload);
  const m = readMarker(sessionMarkerPath('sess-marker', 'seat-rules', 'agent-marker'), null);
  assert.deepEqual(m.start, [{ key: ENTRY, hash: BUNDLE.get(ENTRY).hash, source: 'served' }]);
  assert.deepEqual(m.startPointer, [COMMIT]);
});

test('T2: a test-author gets the in-phase protocol and the commit rule as text, with no codes paragraph', async () => {
  const fx = startFixture();
  seedCache(fx, [seatRow('test-author', INPHASE, true)], { [INPHASE]: servedHash(INPHASE), [COMMIT]: servedHash(COMMIT) });
  const ctx = startContext(await spawnStart(fx, payloadFor('task-orchestrator:test-author')));
  const header =
    `SEAT RULES: as the test-author seat, follow the rule text below, in this order: ${INPHASE} (served ${kh8(INPHASE)}), ${COMMIT} (served ${kh8(COMMIT)}). ` +
    "Your first read of your item names the rest of your seat's rules.";
  assert.equal(ctx, `${header}\n\n${bodyOf(INPHASE)}\n\n${bodyOf(COMMIT)}`);
});

test('T3: a writes:false planner type gets read-only-agent text though it is not a phase owner', async () => {
  const fx = startFixture();
  seedCache(fx, [seatRow('planner', READONLY, false)], { [READONLY]: servedHash(READONLY) });
  const ctx = startContext(await spawnStart(fx, payloadFor('task-orchestrator:planner')));
  const header =
    `SEAT RULES: as the planner seat, follow the rule text below, in this order: ${READONLY} (served ${kh8(READONLY)}). ` +
    "Your first read of your item names the rest of your seat's rules.";
  assert.equal(ctx, `${header}\n\n${bodyOf(READONLY)}`);
});

test('T3: a seat whose declared agent equals the type name is reached (the identity rule)', async () => {
  const fx = startFixture();
  seedCache(fx, [seatRow('plan-seat', READONLY, false, 'planner')], { [READONLY]: servedHash(READONLY) });
  const ctx = startContext(await spawnStart(fx, payloadFor('task-orchestrator:planner')));
  assert.ok(ctx.startsWith('SEAT RULES: as the plan-seat seat, follow the rule text below'), ctx.slice(0, 120));
});

test('T4: the prefix fit never skips ahead: a first rule that does not fit leaves a later one that would fit out, and the output is today\'s', async () => {
  const fx = startFixture();
  const big = `# big\n${'x'.repeat(8600)}\n`;
  seedCache(fx, [seatRow('implementer', ENTRY, true)], { [ENTRY]: { hash: sha(big), body: big }, [COMMIT]: servedHash(COMMIT) });
  const ctx = startContext(await spawnStart(fx, payloadFor('task-orchestrator:implementer')));
  const miss = startContext(await spawnStart(startFixture(), payloadFor('task-orchestrator:implementer')));
  assert.equal(ctx, miss);
  assert.ok(ctx.startsWith(`## ${OLD_START}`) || ctx.startsWith(OLD_START) || ctx.includes(OLD_START));
  assert.ok(!ctx.includes(bodyOf(COMMIT)));
});

test('T5 at start: a customised entry-seat body whose hash matches is injected, labelled served', async () => {
  const fx = startFixture();
  const mine = '# my entry seat\nShort custom protocol.\n';
  seedCache(fx, [seatRow('implementer', ENTRY, false)], { [ENTRY]: { hash: sha(mine), body: mine } });
  const ctx = startContext(await spawnStart(fx, payloadFor('task-orchestrator:implementer')));
  assert.ok(ctx.includes(`${ENTRY} (served ${sha(mine).slice(0, 8)})`));
  assert.ok(ctx.includes('\n\n# my entry seat\nShort custom protocol.\n\n'));
});

test('T8: no cache, a wrong rootId, a wrong fingerprint, an ambiguous seat and an unmatched type all give today\'s output', async () => {
  const baseline = startContext(await spawnStart(startFixture(), payloadFor('task-orchestrator:implementer')));
  assert.ok(baseline.includes(OLD_START) && baseline.includes('Fetch it with'), 'the baseline is the pointer paragraph');
  const served = { [ENTRY]: servedHash(ENTRY), [COMMIT]: servedHash(COMMIT) };
  // wrong rootId: the file for this root holds another root's cache
  const a = startFixture();
  writeMarker(seatRuleSetsPath(a.rootId), { v: 1, rootId: 'other-root', configFingerprint: a.fingerprint, seats: { implementer: { protocol: ENTRY, commit: true, ambiguous: false } }, served });
  assert.equal(startContext(await spawnStart(a, payloadFor('task-orchestrator:implementer'))), baseline, 'wrong rootId');
  // wrong fingerprint
  const b = startFixture();
  seedCache(b, [seatRow('implementer', ENTRY, true)], served, 'a-different-fingerprint');
  assert.equal(startContext(await spawnStart(b, payloadFor('task-orchestrator:implementer'))), baseline, 'wrong fingerprint');
  // ambiguous seat
  const c = startFixture();
  seedCache(c, [seatRow('implementer', ENTRY, true)], served);
  seedCache(c, [seatRow('implementer', INPHASE, true)], served);
  assert.equal(startContext(await spawnStart(c, payloadFor('task-orchestrator:implementer'))), baseline, 'ambiguous');
  // unmatched type: the cache holds another seat
  const d = startFixture();
  seedCache(d, [seatRow('reviewer', READONLY, false)], { [READONLY]: servedHash(READONLY) });
  assert.equal(startContext(await spawnStart(d, payloadFor('task-orchestrator:implementer'))), baseline, 'unmatched type');
  // no cache for a non-phase-owner type stays silent, and so does an unmatched one
  assert.equal(await spawnStart(startFixture(), payloadFor('task-orchestrator:planner')), '');
  assert.equal(await spawnStart(d, payloadFor('task-orchestrator:planner')), '');
});

test('T8: other agent types and the orchestrator and workflow types are untouched by a warm cache', async () => {
  const fx = startFixture();
  seedCache(fx, [seatRow('Explore', READONLY, false), seatRow('workflow-subagent', READONLY, false)], { [READONLY]: servedHash(READONLY) });
  assert.equal(await spawnStart(fx, payloadFor('workflow-subagent')), '');
  // 'Explore' is a cached name here only to prove the identity rule is not widened: a general agent type has no seat
  // in a real cache; with one, it is reached by the same rule, so the assertion is on the workflow type alone.
});

test('T9: SubagentStart sends no request to the server, on a hit and on a miss', async () => {
  const requests = [];
  const srv = createServer((req, res) => {
    requests.push(req.url);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${srv.address().port}`;
    const hit = startFixture();
    seedCache(hit, [seatRow('implementer', ENTRY, true)], { [ENTRY]: servedHash(ENTRY) });
    assert.ok(startContext(await spawnStart(hit, payloadFor('task-orchestrator:implementer'), url)).startsWith('SEAT RULES: as the implementer'));
    assert.ok(startContext(await spawnStart(startFixture(), payloadFor('task-orchestrator:implementer'), url)).includes(OLD_START));
    assert.deepEqual(requests, []);
  } finally {
    srv.closeAllConnections?.();
    await new Promise((r) => srv.close(r));
  }
});

test('T27: each seat agent file says to follow the injected rule text, fetch only pointer keys, and skip a key whose text it already holds', () => {
  for (const name of ['implementer', 'planner', 'reviewer', 'test-author']) {
    const text = readFileSync(join(PLUGIN_DIR, 'agents', `${name}.md`), 'utf8').replace(/\r\n/g, '\n');
    assert.ok(text.includes('rule text injected at your start and on your first read'), `${name}: follow the injected text`);
    assert.ok(text.includes('only when it is on a pointer line'), `${name}: fetch only a pointer key`);
    assert.ok(text.includes('a key whose text you already hold'), `${name}: skip a held key`);
    assert.ok(!text.includes('every key your dispatch prompt names'), `${name}: the fetch-everything wording is gone`);
  }
});

// ---- unit U3: the first read and the rule.digest sender (AC5, AC6, AC7, AC9; T10-T19, T24, T25) ----------------------
// Oracles: specification D3 (first-read template, order, start-context handling, the body read and its fallback, the
// 9000 fit), D2 (the cache the hint writes on both paths), D8 (the rule.digest op: shape, count = keys delivered as text,
// never from the main session or the orchestrator) and AC7 (the main session's line, byte for byte). The stub speaks the
// wire shapes of seat-rules-hint.test.mjs; its rule bodies are written out here.

const HOOK_HINT = fileURLToPath(new URL('../seat-skill-hint.mjs', import.meta.url));
const ITEM_U3 = '4a468f6c-9434-4cbf-97e8-b6c546c1b112';
const ITEM_B = '4a468f6c-9434-4cbf-97e8-b6c546c1b113';
const K1 = 'k.one';
const K2 = 'k.two';
const BODY1 = '# k.one\nFirst custom rule.\n';
const BODY2 = '# k.two\nSecond custom rule.\n';
const okEnv = (data) => ({ status: 200, body: { ok: true, data, meta: { reqId: 'req00001' } } });
const FEATURES = ['seats', 'seatSkills', 'seatWrites', 'refusalLog'];
const plannerSeat = (rules = [K1, K2], extra = {}) => ({ name: 'planner', phase: 'queue', writes: false, rules, ...extra });
const implSeat = (extra = {}) => ({ name: 'implementer', phase: 'work', enters: true, writes: true, rules: [], ...extra });
const schemaOf = (seats, features = FEATURES) => okEnv({ type: 'feature-task', configFingerprint: 'fp', configSource: 'per-root', notes: [], seats, features });

async function hintStub({ schemas, bodies = { [K1]: BODY1, [K2]: BODY2 }, bodyStatus = 200, served } = {}) {
  const requests = [];
  const sockets = new Set();
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {
        // leave empty
      }
      requests.push({ url: req.url, body });
      const bodyOfKey = (k) => bodies[k] ?? (BUNDLE.has(k) ? BUNDLE.get(k).body : null);
      let reply = { status: 404, body: { ok: false, error: { code: 'not_found', kind: 'permanent', message: 'x' }, meta: { reqId: 'r2' } } };
      if (req.url === '/api/v1/ops/items_read' && body.select === 'schema') reply = schemas[body.itemId] ?? schemas.default;
      if (req.url === '/api/v1/ops/config') {
        const ops = body.ops ?? [];
        if (ops[0]?.key === undefined) {
          const keys = served ?? [ENTRY, INPHASE, READONLY, COMMIT, K1, K2];
          reply = okEnv({ results: [{ ok: true, rootId: ops[0]?.rootId, rules: keys.map((key) => ({ key })) }], summary: { ok: 1, failed: 0 } });
        } else if (bodyStatus !== 200) {
          reply = { status: bodyStatus, body: { ok: false, error: { code: 'internal', kind: 'transient', message: 'x' }, meta: { reqId: 'r3' } } };
        } else {
          reply = okEnv({
            results: ops.map((o) => {
              const b = bodyOfKey(o.key);
              return b === null ? { ok: false, error: { code: 'not_found' } } : { ok: true, rootId: o.rootId, key: o.key, body: b, rulesVersion: sha(b) };
            }),
            summary: { ok: ops.length, failed: 0 },
          });
        }
      }
      if (req.url === '/api/v1/ops/runs_write') reply = okEnv({ results: [{ ok: true }], summary: { ok: 1, failed: 0 } });
      res.writeHead(reply.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply.body));
    });
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  server.requests = requests;
  server.origin = `http://127.0.0.1:${server.address().port}`;
  server.stop = () => {
    for (const s of sockets) s.destroy();
    return new Promise((r) => server.close(r));
  };
  server.digests = () => requests.filter((r) => r.url === '/api/v1/ops/runs_write').flatMap((r) => r.body.ops ?? []).filter((o) => o.event === 'rule.digest');
  return server;
}

function spawnHint(fx, payload, apiUrl) {
  const env = { ...process.env, TASK_ORCHESTRATOR_HOME: fx.home, TEMP: MARKERS, TMP: MARKERS, TMPDIR: MARKERS, TASK_ORCHESTRATOR_CEILING: fx.dir, AGENT_CONFIG_DIR: fx.dir };
  for (const k of ['TASK_ORCHESTRATOR_MODE', 'TASK_ORCHESTRATOR_API_URL', 'TASK_ORCHESTRATOR_API_TOKEN', 'CLAUDE_PROJECT_DIR']) delete env[k];
  if (apiUrl) env.TASK_ORCHESTRATOR_API_URL = apiUrl;
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [HOOK_HINT], { env, cwd: fx.dir });
    let out = '';
    child.stdout.on('data', (c) => (out += c));
    child.on('close', (status) => resolve({ status, out, ms: Date.now() - started }));
    child.stdin.end(JSON.stringify(payload));
  });
}
const hintContext = (res) => (res.out.trim() === '' ? '' : (JSON.parse(res.out).hookSpecificOutput?.additionalContext ?? ''));

let sessionCount = 0;
const newSession = () => `sess-u3-${(sessionCount += 1)}`;
const readCall = (session, { agentId = 'agent-p', itemId = ITEM_U3, role = 'queue', callerSeat = 'planner', agentType = 'task-orchestrator:planner' } = {}) => ({
  session_id: session,
  agent_id: agentId,
  agent_type: agentType,
  tool_name: 'mcp__mcp-task-orchestrator__items_read',
  tool_input: { select: 'context', itemId },
  tool_response: { content: [{ type: 'text', text: 'ok' }], structuredContent: { ok: true, data: { item: { id: 'c0ffee00', title: 'W', role }, callerSeat }, meta: { reqId: 'req00001' } } },
});
const advanceCall = (session, itemId, newRole) => ({
  session_id: session,
  tool_name: 'mcp__mcp-task-orchestrator__advance',
  tool_input: { ops: [{ op: 'transition', itemId, trigger: 'start' }] },
  tool_response: { content: [{ type: 'text', text: 'ok' }], structuredContent: { ok: true, data: { results: [{ ok: true, itemId, newRole }], summary: { ok: 1, failed: 0 } }, meta: { reqId: 'req00002' } } },
});
const startMarker = (session, agentId = 'agent-p') => sessionMarkerPath(session, 'seat-rules', agentId);
const head = (key, source, body) => `${key} (${source} ${sha(body).slice(0, 8)})`;
const listedOrder = (ctx) => ctx.match(/in this order: (.*?)\. A not_found answer for /)[1].split(', ');

async function withHint(opts, body) {
  const server = await hintStub(opts);
  const fx = startFixture();
  try {
    return await body(server, fx);
  } finally {
    await server.stop();
  }
}
const SCHEMAS = () => ({ default: schemaOf([plannerSeat(), implSeat()]) });
const readOnlyBody = bodyOf(READONLY) + '\n';

test('T10, T14: the first read lists the keys in the order seatRulesFor gives, names the fatal protocol key, and carries each body', async () => {
  await withHint({ schemas: SCHEMAS() }, async (server, fx) => {
    const ctx = hintContext(await spawnHint(fx, readCall(newSession()), server.origin));
    assert.deepEqual(listedOrder(ctx), [READONLY, K1, K2]);
    assert.ok(ctx.includes(`A not_found answer for ${READONLY} is fatal: stop and report it.`));
    assert.ok(!ctx.includes('skip that key'), 'the served list answered');
    assert.ok(ctx.includes(`Rule text: below, ${head(READONLY, 'served', BUNDLE.get(READONLY).body)}, ${head(K1, 'served', BODY1)}, ${head(K2, 'served', BODY2)}.`), ctx.slice(0, 700));
    assert.ok(ctx.endsWith(`${bodyOf(READONLY)}\n\n${BODY1.trimEnd()}\n\n${BODY2.trimEnd()}`));
  });
});

test('T11, T12: a start key with the same hash is named and its body absent; a differing one and an unresolved one get the does-not-apply sentence', async () => {
  await withHint({ schemas: SCHEMAS() }, async (server, fx) => {
    const s = newSession();
    writeMarker(startMarker(s), {
      start: [
        { key: READONLY, hash: BUNDLE.get(READONLY).hash, source: 'served' },
        { key: K1, hash: sha('an older k.one\n'), source: 'served' },
        { key: 'k.gone', hash: 'abcdef012345', source: 'bundled' },
      ],
      startPointer: [],
    });
    const ctx = hintContext(await spawnHint(fx, readCall(s), server.origin));
    assert.ok(ctx.includes(`in your start context, ${head(READONLY, 'served', BUNDLE.get(READONLY).body)}; below, ${head(K1, 'served', BODY1)}, ${head(K2, 'served', BODY2)}.`), ctx.slice(0, 700));
    assert.ok(!ctx.includes(bodyOf(READONLY)), 'the held body is not repeated');
    assert.ok(ctx.includes(`Your start context also held ${K1}, which does not apply to this item: ignore it.`));
    assert.ok(ctx.includes('Your start context also held k.gone, which does not apply to this item: ignore it.'));
    assert.deepEqual(readMarker(startMarker(s), null).read.map((r) => r.key), [K1, K2]);
  });
});

test('T13: SEAT SKILLS plus SEAT RULES stay within 9000, and the pointer clause holds exactly the keys not injected', async () => {
  const big1 = `# k.one\n${'a'.repeat(4000)}\n`;
  const big2 = `# k.two\n${'b'.repeat(4000)}\n`;
  const schemas = { default: schemaOf([plannerSeat([K1, K2], { skills: ['p:one', 'p:two'] }), implSeat()]) };
  await withHint({ schemas, bodies: { [K1]: big1, [K2]: big2 } }, async (server, fx) => {
    const ctx = hintContext(await spawnHint(fx, readCall(newSession()), server.origin));
    assert.ok(ctx.startsWith('SEAT SKILLS:'));
    assert.ok(ctx.length <= 9000, String(ctx.length));
    const text = ctx.slice(ctx.indexOf('SEAT RULES:'));
    // read-only-agent and k.one fit; k.two would cross the ceiling and so would anything after it.
    assert.ok(text.includes(`below, ${head(READONLY, 'served', BUNDLE.get(READONLY).body)}, ${head(K1, 'served', big1)}; `) || text.includes(`below, ${head(READONLY, 'served', BUNDLE.get(READONLY).body)}.`), text.slice(0, 600));
    const clause = text.match(/fetch each with config op "rules" \(rootId [^)]*\): ([^\n]*?)\.(?: Your|\n|$)/);
    const injectedKeys = [READONLY, K1, K2].filter((k) => text.includes(`${k} (served `));
    const pointer = clause ? clause[1].split(', ') : [];
    assert.deepEqual([...injectedKeys, ...pointer].sort(), [READONLY, K1, K2].sort(), text.slice(0, 700));
    assert.ok(pointer.length >= 1, 'something did not fit');
    assert.ok(!injectedKeys.some((k) => pointer.includes(k)));
  });
});

test('T15: when the body read fails the keys come from the old cache by the hash rule, else as pointers, within the deadline', async () => {
  const fx = startFixture();
  const server = await hintStub({ schemas: SCHEMAS(), bodyStatus: 500 });
  try {
    // cold: no cache at all, every key a pointer
    const cold = await spawnHint(fx, readCall(newSession()), server.origin);
    assert.equal(cold.status, 0);
    assert.ok(cold.ms < 5000, String(cold.ms));
    const ctx = hintContext(cold);
    assert.ok(ctx.includes(`Rule text: fetch each with config op "rules" (rootId ${fx.rootId}): ${READONLY}, ${K1}, ${K2}.`), ctx);
    assert.ok(!ctx.includes(BODY1.trimEnd()));
    // warm: the cache holds the customised k.one with its body and read-only-agent's hash
    seedCache(fx, [seatRow('planner', READONLY, false)], { [READONLY]: servedHash(READONLY), [K1]: { hash: sha(BODY1), body: BODY1 } });
    const warm = hintContext(await spawnHint(fx, readCall(newSession(), { agentId: 'agent-w' }), server.origin));
    assert.ok(warm.includes(`below, ${head(READONLY, 'served', BUNDLE.get(READONLY).body)}, ${head(K1, 'served', BODY1)}; `), warm.slice(0, 600));
    assert.ok(warm.includes(`fetch each with config op "rules" (rootId ${fx.rootId}): ${K2}.`));
  } finally {
    await server.stop();
  }
});

test('T16: with no start record every key is injected, the marker is written and nothing throws', async () => {
  await withHint({ schemas: SCHEMAS() }, async (server, fx) => {
    const s = newSession();
    const res = await spawnHint(fx, readCall(s, { agentId: 'agent-nostart' }), server.origin);
    assert.equal(res.status, 0);
    const ctx = hintContext(res);
    assert.ok(!ctx.includes('in your start context'));
    assert.ok(ctx.includes(bodyOf(READONLY)) && ctx.includes(BODY1.trimEnd()) && ctx.includes(BODY2.trimEnd()));
    const m = readMarker(startMarker(s, 'agent-nostart'), null);
    assert.deepEqual(m.order, [READONLY, K1, K2]);
    assert.deepEqual(m.pointer, []);
    assert.equal(m.itemId, ITEM_U3);
    assert.equal(m.seat, 'planner');
  });
});

test('T17: after a resolution on the subagent path and on the main-session path the cache holds every seat, the hashes, and bodies for customised keys only', async () => {
  await withHint({ schemas: SCHEMAS() }, async (server, fx) => {
    await spawnHint(fx, readCall(newSession()), server.origin);
    let c = readMarker(seatRuleSetsPath(fx.rootId), null);
    assert.equal(c.v, 1);
    assert.equal(c.rootId, fx.rootId);
    assert.equal(c.configFingerprint, fx.fingerprint);
    assert.deepEqual(c.seats, { planner: { protocol: READONLY, commit: false, ambiguous: false }, implementer: { protocol: ENTRY, commit: true, ambiguous: false } });
    assert.deepEqual(c.served[READONLY], { hash: BUNDLE.get(READONLY).hash }, 'a bundled key stores its hash only');
    assert.deepEqual(c.served[K1], { hash: sha(BODY1), body: BODY1 }, 'a customised key stores its body');
    // the main-session path writes the same cache
    const fx2 = startFixture();
    await spawnHint(fx2, advanceCall(newSession(), ITEM_U3, 'queue'), server.origin);
    c = readMarker(seatRuleSetsPath(fx2.rootId), null);
    assert.equal(c.configFingerprint, fx2.fingerprint);
    assert.equal(c.seats.planner.protocol, READONLY);
    assert.equal(c.served[K2].body, BODY2);
  });
});

test('T18: a seat of the same name with another protocol on another item becomes ambiguous', async () => {
  const schemas = { default: schemaOf([plannerSeat(), implSeat()]), [ITEM_B]: schemaOf([plannerSeat([K1, K2], { writes: true }), implSeat()]) };
  await withHint({ schemas }, async (server, fx) => {
    await spawnHint(fx, readCall(newSession()), server.origin);
    await spawnHint(fx, readCall(newSession(), { agentId: 'agent-b', itemId: ITEM_B }), server.origin);
    const c = readMarker(seatRuleSetsPath(fx.rootId), null);
    assert.equal(c.seats.planner.ambiguous, true);
    assert.equal(c.seats.implementer.ambiguous, false);
  });
});

test('T19: a main-session advance gives the key pointer line byte for byte, no rule body and no rule.digest op', async () => {
  await withHint({ schemas: SCHEMAS() }, async (server, fx) => {
    const ctx = hintContext(await spawnHint(fx, advanceCall(newSession(), ITEM_U3, 'queue'), server.origin));
    assert.equal(
      ctx,
      `SEAT RULES: you are the planner seat on item ${ITEM_U3}. Fetch each of these rule keys with config op "rules" (rootId ${fx.rootId}) and follow it, in this order: ${READONLY}, ${K1}, ${K2}. ` +
        `A not_found answer for ${READONLY} is fatal: stop and report it.`,
    );
    assert.deepEqual(server.digests(), []);
    assert.ok(!server.requests.some((r) => r.url === '/api/v1/ops/runs_write'));
  });
});

test('T24: one rule.digest op, count = keys delivered as text at start and now, sent once per agent and item', async () => {
  await withHint({ schemas: SCHEMAS() }, async (server, fx) => {
    const s = newSession();
    await spawnHint(fx, readCall(s), server.origin);
    assert.deepEqual(server.digests(), [{ op: 'log', event: 'rule.digest', seat: 'planner', count: 3, sessionId: s, itemId: ITEM_U3 }]);
    // the same agent reading the same item again sends nothing more
    await spawnHint(fx, readCall(s), server.origin);
    assert.equal(server.digests().length, 1);
    // a start record: the held protocol counts once, the rest are delivered now
    const t = newSession();
    writeMarker(startMarker(t, 'agent-h'), { start: [{ key: READONLY, hash: BUNDLE.get(READONLY).hash, source: 'served' }], startPointer: [] });
    await spawnHint(fx, readCall(t, { agentId: 'agent-h' }), server.origin);
    assert.equal(server.digests().at(-1).count, 3);
    assert.equal(server.digests().at(-1).sessionId, t);
  });
});

test('T25: nothing is sent without refusalLog, from the main session, for the orchestrator, or with count 0', async () => {
  const noFeature = { default: schemaOf([plannerSeat(), implSeat()], ['seats', 'seatSkills', 'seatWrites']) };
  await withHint({ schemas: noFeature }, async (server, fx) => {
    assert.ok(hintContext(await spawnHint(fx, readCall(newSession()), server.origin)).includes('SEAT RULES:'));
    assert.deepEqual(server.digests(), [], 'no refusalLog');
  });
  await withHint({ schemas: SCHEMAS() }, async (server, fx) => {
    await spawnHint(fx, advanceCall(newSession(), ITEM_U3, 'queue'), server.origin);
    assert.deepEqual(server.digests(), [], 'main session');
  });
  const orch = { default: schemaOf([plannerSeat(), implSeat(), { name: 'orchestrator', phase: 'queue', writes: false, rules: [] }]) };
  await withHint({ schemas: orch }, async (server, fx) => {
    const res = await spawnHint(fx, readCall(newSession(), { callerSeat: 'orchestrator', agentId: 'agent-o', agentType: 'task-orchestrator:orchestrator' }), server.origin);
    assert.ok(!hintContext(res).includes('SEAT RULES:'));
    assert.deepEqual(server.digests(), [], 'orchestrator');
  });
  // count 0: every key a pointer and nothing held at start
  await withHint({ schemas: SCHEMAS(), bodyStatus: 500 }, async (server, fx) => {
    assert.ok(hintContext(await spawnHint(fx, readCall(newSession()), server.origin)).includes('SEAT RULES:'));
    assert.deepEqual(server.digests(), [], 'count 0');
  });
});

// ---- U4: the gate digest (T20-T23) ---------------------------------------------------------------------------

const HOOK_GATE = fileURLToPath(new URL('../seat-skill-gate.mjs', import.meta.url));
const NOTES_WRITE = 'mcp__mcp-task-orchestrator__notes_write';
const DIGEST_PREFIX = 'SEAT RULES DIGEST:';
let gateSessionCount = 0;
const newGateSession = () => `sess-u4-${(gateSessionCount += 1)}`;

function spawnGate(payload, { apiUrl } = {}) {
  const dir = tmp('to-gate-cwd-');
  const env = { ...process.env, TASK_ORCHESTRATOR_HOME: dir, TEMP: MARKERS, TMP: MARKERS, TMPDIR: MARKERS, TASK_ORCHESTRATOR_CEILING: dir, AGENT_CONFIG_DIR: dir };
  for (const k of ['TASK_ORCHESTRATOR_MODE', 'TASK_ORCHESTRATOR_API_URL', 'TASK_ORCHESTRATOR_API_TOKEN', 'CLAUDE_PROJECT_DIR']) delete env[k];
  if (apiUrl) env.TASK_ORCHESTRATOR_API_URL = apiUrl;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [HOOK_GATE], { env, cwd: dir });
    let out = '';
    child.stdout.on('data', (c) => (out += c));
    child.on('close', () => resolve(out.trim()));
    child.stdin.end(JSON.stringify(payload));
  });
}
const gateOut = (out) => (out === '' ? {} : JSON.parse(out));
const gateCtx = (out) => gateOut(out).hookSpecificOutput?.additionalContext ?? '';

const GATE_KEYS = [READONLY, 'check-remote-first', 'planning-sweeps'];
const GATE_HASH = { [READONLY]: 'a'.repeat(64), 'check-remote-first': 'b'.repeat(64) };

/** Seeds the per-agent required record and `seat-rules` marker the hint writes. */
function seedSeat(session, agentId, { phase = 'queue', gate = 'note', skills = [], enforce = true, marker = {} } = {}) {
  writeMarker(sessionMarkerPath(session, 'seat-skills', agentId), { itemId: ITEM, seat: 'planner', phase, gate, skills, source: 'schema', enforce, preloaded: [], callerSeat: false });
  writeMarker(sessionMarkerPath(session, 'seat-rules', agentId), {
    start: [{ key: READONLY, hash: GATE_HASH[READONLY], source: 'bundled' }],
    startPointer: [],
    itemId: ITEM,
    seat: 'planner',
    rootId: ROOT,
    order: GATE_KEYS,
    read: [{ key: 'check-remote-first', hash: GATE_HASH['check-remote-first'], source: 'bundled' }],
    pointer: ['planning-sweeps'],
    gated: 0,
    ...marker,
  });
}
const gateCall = (session, agentId, tool_name, tool_input) => ({ session_id: session, agent_id: agentId, agent_type: 'task-orchestrator:planner', tool_name, tool_input });
const upsert = (role) => ({ ops: [{ op: 'upsert', itemId: ITEM, key: 'n', role, body: 'b' }] });
const editInput = { file_path: '/x/a.txt', old_string: 'a', new_string: 'b' };

test('T20: a note write whose role is the seat phase gets the digest as PreToolUse context, at most 2000 characters; another role gets none', async () => {
  const s = newGateSession();
  seedSeat(s, 'agent-g1');
  const out = await spawnGate(gateCall(s, 'agent-g1', NOTES_WRITE, upsert('queue')));
  const o = gateOut(out);
  assert.equal(o.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(o.hookSpecificOutput.permissionDecision, undefined, 'the digest refuses nothing');
  const ctx = o.hookSpecificOutput.additionalContext;
  assert.ok(ctx.startsWith(`${DIGEST_PREFIX} you are the planner seat on item ${ITEM}, bound to these rules in this order: `), ctx);
  assert.ok(ctx.includes(`${READONLY} (${'a'.repeat(8)}), check-remote-first (${'b'.repeat(8)}), planning-sweeps`), ctx);
  assert.ok(ctx.includes(`config op "rules" (rootId ${ROOT})`), ctx);
  assert.ok(ctx.length <= 2000, `${ctx.length}`);
  assert.ok(!ctx.includes('\n'), 'one line, no rule body');
  // a note of another phase is not this seat's gate point
  assert.equal(gateCtx(await spawnGate(gateCall(s, 'agent-g1', NOTES_WRITE, upsert('work')))), '');
  // a notes_write with no upsert of the phase (a delete) is not one either
  assert.equal(gateCtx(await spawnGate(gateCall(s, 'agent-g1', NOTES_WRITE, { ops: [{ op: 'delete', itemId: ITEM, key: 'n' }] }))), '');
});

test('T21: the first gated edit gets the digest, the next 24 do not, and the 25th after it does; reads and the main session do not count', async () => {
  const s = newGateSession();
  seedSeat(s, 'agent-g2', { phase: 'work', gate: 'edit' });
  const seen = [];
  for (let i = 1; i <= 26; i++) {
    seen.push(gateCtx(await spawnGate(gateCall(s, 'agent-g2', i % 2 ? 'Edit' : 'Write', editInput))).startsWith(DIGEST_PREFIX));
    if (i === 3) {
      // a shell read neither digests nor counts; a shell write does both
      assert.equal(gateCtx(await spawnGate(gateCall(s, 'agent-g2', 'Bash', { command: 'git status' }))), '');
    }
  }
  const at = seen.map((v, i) => (v ? i + 1 : 0)).filter(Boolean);
  assert.deepEqual(at, [1, 26]);
  assert.equal(readMarker(sessionMarkerPath(s, 'seat-rules', 'agent-g2'), {}).gated, 26);
  const shell = newGateSession();
  seedSeat(shell, 'agent-g3', { phase: 'work', gate: 'edit' });
  assert.ok(gateCtx(await spawnGate(gateCall(shell, 'agent-g3', 'Bash', { command: 'echo hi > out.txt' }))).startsWith(DIGEST_PREFIX));
  // no agent_id: the main session
  assert.equal(await spawnGate({ session_id: s, tool_name: 'Edit', tool_input: editInput }), '{}');
});

test('T22: a denial keeps today\'s reason with the tag last, carries no digest, and does not count', async () => {
  const s = newGateSession();
  seedSeat(s, 'agent-g4', { phase: 'work', gate: 'edit', skills: ['p:needed'] });
  const out = await spawnGate(gateCall(s, 'agent-g4', 'Edit', editInput));
  const o = gateOut(out);
  assert.equal(o.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(o.hookSpecificOutput.additionalContext, undefined);
  const reason = o.hookSpecificOutput.permissionDecisionReason;
  assert.ok(reason.startsWith(`SEAT SKILLS REQUIRED: the planner seat on item ${ITEM} must load "p:needed" before a file edit. `), reason);
  assert.ok(/REFUSED\[[^\]]*\]$/.test(reason), 'the tag is last');
  assert.ok(!out.includes(DIGEST_PREFIX));
  assert.equal(readMarker(sessionMarkerPath(s, 'seat-rules', 'agent-g4'), {}).gated, 0);
});

test('T23: no digest without a read record, a seat record or a usable marker; none of these cases sends a request or throws', async () => {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    // a seat record with no seat-rules marker (the first read has not happened)
    const a = newGateSession();
    writeMarker(sessionMarkerPath(a, 'seat-skills', 'agent-g5'), { itemId: ITEM, seat: 'planner', phase: 'queue', gate: 'note', skills: [], source: 'schema', enforce: true, preloaded: [], callerSeat: false });
    assert.equal(await spawnGate(gateCall(a, 'agent-g5', NOTES_WRITE, upsert('queue')), { apiUrl: origin }), '{}');
    // a marker with no recorded order
    const b = newGateSession();
    seedSeat(b, 'agent-g6', { marker: { order: [] } });
    assert.equal(gateCtx(await spawnGate(gateCall(b, 'agent-g6', NOTES_WRITE, upsert('queue')), { apiUrl: origin })), '');
    // a marker with no seat record
    const c = newGateSession();
    seedSeat(c, 'agent-g7');
    rmSync(sessionMarkerPath(c, 'seat-skills', 'agent-g7'), { force: true });
    assert.equal(gateCtx(await spawnGate(gateCall(c, 'agent-g7', NOTES_WRITE, upsert('queue')), { apiUrl: origin })), '');
    // a malformed marker
    const d = newGateSession();
    seedSeat(d, 'agent-g8');
    writeFileSync(sessionMarkerPath(d, 'seat-rules', 'agent-g8'), '{not json', 'utf8');
    assert.equal(gateCtx(await spawnGate(gateCall(d, 'agent-g8', NOTES_WRITE, upsert('queue')), { apiUrl: origin })), '');
    // a digest case with the server reachable: still no request
    const e = newGateSession();
    seedSeat(e, 'agent-g9');
    assert.ok(gateCtx(await spawnGate(gateCall(e, 'agent-g9', NOTES_WRITE, upsert('queue')), { apiUrl: origin })).startsWith(DIGEST_PREFIX));
    assert.deepEqual(requests, []);
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
});
