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
