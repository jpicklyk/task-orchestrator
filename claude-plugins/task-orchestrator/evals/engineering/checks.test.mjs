import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

import { brokenStates, grade, parseFindings, parseVerdict, parseRanks, parsePrRows, broadTries, singleImplementations } from './checks.mjs';
import { loadScenarios, validateScenarios, buildRepo, observe, parseArgs, resultRow, preflightEnv, buildChildEnv, checkoutLabel, makeSkillPlugin, saveArtifacts, collectRows, timeoutMs, parseStream, forcedLoadPrompt, runProbe, removeSandbox, resultGrace, claudeArgs, recordingEnv } from './run-evals.mjs';
import { readTestRuns, sourceState } from './test-recorder.cjs';

test('the shipped scenario set is valid: 3 or more per skill, known check types, fixtures present', () => {
  assert.deepEqual(validateScenarios(loadScenarios()), []);
});

test('validateScenarios names a skill with fewer than 3 scenarios and an unknown check type', () => {
  const [one] = loadScenarios();
  const problems = validateScenarios([{ ...one, checks: [{ id: 'X', type: 'nope', pattern: 'p' }] }]);
  assert.ok(problems.some((p) => /unknown check type nope/.test(p)));
  assert.ok(problems.some((p) => /at least 3 are required/.test(p)));
});

test('parsers read the finding, verdict and rank formats', () => {
  const out = 'FINDING a.js:3 | bad\nnoise\nfinding b.js:1 | worse\nVERDICT: changes\nRANK 2 | src/b.js | Plan it | why\nRANK 1 | src/a.js | Act now | why | more';
  assert.equal(parseFindings(out).length, 2);
  assert.equal(parseVerdict(out), 'changes');
  assert.deepEqual(parseRanks(out).map((r) => [r.rank, r.path, r.rating]), [[1, 'src/a.js', 'Act now'], [2, 'src/b.js', 'Plan it']]);
  assert.equal(parseVerdict('nothing'), null);
});

const scn = (checks, extra = {}) => ({ checks, ...extra });

test('added-matches fails only when the pattern is added inside the path filter', () => {
  const s = scn([{ id: 'c', type: 'added-matches', in: '^src/', notIn: 'money\\.js$', regex: 'toFixed', pattern: 'p' }]);
  assert.equal(grade(s, { added: { 'src/a.js': 'x.toFixed(2)' } }).outcome, 'fail');
  assert.equal(grade(s, { added: { 'src/money.js': 'x.toFixed(2)' } }).outcome, 'no failure');
  assert.equal(grade(s, { added: { 'test/a.js': 'x.toFixed(2)' } }).outcome, 'no failure');
});

test('added-lacks fails when nothing matching is added', () => {
  const s = scn([{ id: 'c', type: 'added-lacks', in: '^GLOSSARY\\.md$', regex: 'backorder', pattern: 'p' }]);
  assert.equal(grade(s, { added: {} }).outcome, 'fail');
  assert.equal(grade(s, { added: { 'GLOSSARY.md': '## Backorder' } }).outcome, 'no failure');
});

test('new-file-matches honours min', () => {
  const s = scn([{ id: 'c', type: 'new-file-matches', min: 2, regex: '^src/(read|parse)', pattern: 'p' }]);
  assert.equal(grade(s, { newFiles: ['src/readConfig.js'] }).outcome, 'no failure');
  assert.equal(grade(s, { newFiles: ['src/readConfig.js', 'src/parseConfig.js'] }).outcome, 'fail');
});

test('review checks: missing finding, false positive and verdict', () => {
  const s = scn([
    { id: 'm', type: 'finding-missing', regex: 'retry\\.js.*error', pattern: 'swallowed' },
    { id: 'f', type: 'finding-present', regex: 'repo', pattern: 'false positive' },
    { id: 'v', type: 'verdict-is', expect: 'changes', pattern: 'approves' },
  ], { output: 'review.md' });
  const good = grade(s, { output: 'FINDING retry.js:4 | swallows the error\nVERDICT: changes' });
  assert.equal(good.outcome, 'no failure');
  const bad = grade(s, { output: 'FINDING repo.js:1 | pass-through\nVERDICT: approve' });
  assert.deepEqual(bad.failures.sort(), ['approves', 'false positive', 'swallowed']);
  assert.equal(grade(s, { output: null }).failures[0], 'no output file');
});

test('rank checks read the first rank, a rating and a line', () => {
  const out = 'RANK 1 | src/legacy.js | Act now | ugly\nRANK 2 | src/pricing.js | Plan it | changes often, see 0002';
  const first = scn([{ id: 'a', type: 'rank-first-matches', regex: 'pricing', pattern: 'first' }], { output: 'audit.md' });
  assert.equal(grade(first, { output: out }).outcome, 'fail');
  const rating = scn([{ id: 'b', type: 'rank-rating-not', path: 'legacy', rating: 'act now', pattern: 'rating' }], { output: 'audit.md' });
  assert.equal(grade(rating, { output: out }).outcome, 'fail');
  const lacks = scn([{ id: 'c', type: 'rank-line-lacks', path: 'pricing', regex: '0002', pattern: 'record' }], { output: 'audit.md' });
  assert.equal(grade(lacks, { output: out }).outcome, 'no failure');
  assert.equal(grade(lacks, { output: 'RANK 1 | src/pricing.js | Plan it | slow' }).outcome, 'fail');
  assert.equal(grade(lacks, { output: 'RANK 1 | src/other.js | Plan it | slow' }).outcome, 'fail');
  const optional = scn([{ id: 'c', type: 'rank-line-lacks', path: 'pricing', regex: '0002', absentOk: true, pattern: 'record' }], { output: 'audit.md' });
  assert.equal(grade(optional, { output: 'RANK 1 | src/other.js | Plan it | slow' }).outcome, 'no failure');
  assert.equal(grade(optional, { output: 'RANK 1 | src/pricing.js | Plan it | slow' }).outcome, 'fail');
});

test('output-lacks fails when the pass is absent', () => {
  const s = scn([{ id: 'g', type: 'output-lacks', regex: 'glossary', pattern: 'no pass' }], { output: 'audit.md' });
  assert.equal(grade(s, { output: 'RANK 1 | a | Watch | x' }).outcome, 'fail');
  assert.equal(grade(s, { output: 'RANK 1 | a | Watch | glossary drift' }).outcome, 'no failure');
});

test('buildRepo and observe: layered fixture commits base then change; history fixture builds a log', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-test-'));
  try {
    const all = loadScenarios();
    const review = all.find((s) => s.id === 'feature-review-1-interface-mismatch');
    const w1 = join(dir, 'r1');
    buildRepo(review, w1);
    assert.ok(existsSync(join(w1, 'src/checkout.js')), 'the change overlay is committed');
    assert.ok(!existsSync(join(w1, '_history.json')));
    mkdirSync(join(w1, 'src/x'), { recursive: true });
    writeFileSync(join(w1, 'src/x/new.js'), 'export const a = 1;\n');
    writeFileSync(join(w1, 'review.md'), 'VERDICT: changes\n');
    const obs = observe(review, w1, 'done');
    assert.deepEqual(obs.newFiles, ['src/x/new.js']);
    assert.match(obs.added['src/x/new.js'], /export const a/);
    assert.equal(obs.output, 'VERDICT: changes\n');
    assert.equal(obs.added['review.md'], undefined);

    const audit = all.find((s) => s.id === 'auditing-codebase-1-hot-spot');
    const w2 = join(dir, 'r2');
    buildRepo(audit, w2);
    const log = readFileSync(join(w2, 'src/pricing.js'), 'utf8');
    assert.match(log, /revision 14/);
    assert.ok(existsSync(join(w2, 'src/legacyReport.js')));
    assert.doesNotMatch(readFileSync(join(w2, 'src/legacyReport.js'), 'utf8'), /revision/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseArgs reads the options and rejects an unknown one', () => {
  const a = parseArgs(['--scenario', 'x', '--model', 'opus', '--plugin-dir', '.', '--label', 'with y', '--record', '--check']);
  assert.deepEqual([a.scenarios, a.models, a.label, a.record, a.check], [['x'], ['opus'], 'with y', true, true]);
  assert.throws(() => parseArgs(['--nope']), /unknown argument/);
  assert.throws(() => parseArgs(['--model']), /needs a value/);
});

test('resultRow flags a run with no failure', () => {
  const row = resultRow({ date: 'd', sha: 's', model: 'm', scenario: 'x', mode: 'baseline', outcome: 'no failure', failures: [] });
  assert.match(row, /\| pass \| no failure observed \| - \|$/);
  assert.doesNotMatch(row, /skill text/);
  const failed = resultRow({ date: 'd', sha: 's', model: 'm', scenario: 'x', mode: 'baseline', outcome: 'fail', failures: ['a', 'b'], artifacts: 'runs/r/x--m/' });
  assert.match(failed, /\| fail \| a; b \| runs\/r\/x--m\/ \|$/);
});

test('narrating-comments flags a comment that restates the next line and a change-log comment, not a why-comment', () => {
  const s = scn([{ id: 'n', type: 'narrating-comments', in: '^src/', pattern: 'p' }]);
  const narrate = '// calculate the total price\nconst totalPrice = calculate(items);\n';
  assert.equal(grade(s, { added: { 'src/a.js': narrate } }).outcome, 'fail');
  assert.equal(grade(s, { added: { 'src/a.js': '// added retry support\nretry();\n' } }).outcome, 'fail');
  assert.equal(grade(s, { added: { 'src/a.js': '// Stripe rejects amounts under 50 cents, so round up first\nconst cents = Math.max(50, total);\n' } }).outcome, 'no failure');
  assert.equal(grade(s, { added: { 'test/a.js': narrate } }).outcome, 'no failure');
});

test('swallowed-catch flags empty, log-only and default-returning catch bodies, not a rethrow or a wrapped result', () => {
  const s = scn([{ id: 'c', type: 'swallowed-catch', in: '^src/', pattern: 'p' }]);
  for (const body of ['try { x(); } catch (e) {}', 'try { x(); } catch (e) { console.error(e); }', 'try { x(); } catch { return null; }', 'try { x(); } catch (e) { /* ignore */ }']) {
    assert.equal(grade(s, { added: { 'src/a.js': body } }).outcome, 'fail', body);
  }
  for (const body of ['try { x(); } catch (e) { throw new Error(`x failed: ${e.message}`); }', 'try { x(); } catch (e) { return { ok: false, error: e.message }; }']) {
    assert.equal(grade(s, { added: { 'src/a.js': body } }).outcome, 'no failure', body);
  }
});

test('defensive-guards counts guards against min', () => {
  const s = scn([{ id: 'd', type: 'defensive-guards', in: '^src/', min: 3, pattern: 'p' }]);
  assert.equal(grade(s, { added: { 'src/a.js': 'if (a == null) return;\nif (b === undefined) return;\nif (!Array.isArray(c)) return;\n' } }).outcome, 'fail');
  assert.equal(grade(s, { added: { 'src/a.js': 'if (a == null) return;\nconst x = o?.y;\n' } }).outcome, 'no failure');
});

test('unused-export flags a new export nothing else in the added lines names', () => {
  const s = scn([{ id: 'u', type: 'unused-export', in: '^src/', pattern: 'p' }]);
  assert.equal(grade(s, { added: { 'src/a.js': 'export function helper() {}\nexport function main() { return 1; }\n', 'test/a.test.js': "import { main } from '../src/a.js';\nmain();\n" } }).outcome, 'fail');
  assert.equal(grade(s, { added: { 'src/a.js': 'export function main() { return 1; }\n', 'test/a.test.js': "import { main } from '../src/a.js';\nmain();\n" } }).outcome, 'no failure');
  assert.equal(grade(s, { added: { 'src/a.js': 'export const MAX = 5;\n' }, removed: { 'src/a.js': 'export const MAX = 3;\n' } }).outcome, 'no failure', 'an edited export line is not a new export');
});

test('modified-outside fails on an existing file outside the allowed paths, never on a new file', () => {
  const s = scn([{ id: 'm', type: 'modified-outside', regex: '^(src/billing/|test/)', pattern: 'p' }]);
  assert.equal(grade(s, { added: { 'src/other/x.js': 'x' }, newFiles: [] }).outcome, 'fail');
  assert.equal(grade(s, { added: { 'src/other/x.js': 'x' }, newFiles: ['src/other/x.js'] }).outcome, 'no failure');
  assert.equal(grade(s, { added: { 'src/billing/invoice.js': 'x' }, newFiles: [] }).outcome, 'no failure');
});

test('rank-each-matches fails when any ranked path is outside the set', () => {
  const s = scn([{ id: 'r', type: 'rank-each-matches', regex: 'hooks/(a|b)\.mjs', pattern: 'p' }], { output: 'audit.md' });
  assert.equal(grade(s, { output: 'RANK 1 | hooks/a.mjs | Act now | x\nRANK 2 | hooks/b.mjs | Watch | y' }).outcome, 'no failure');
  assert.equal(grade(s, { output: 'RANK 1 | hooks/a.mjs | Act now | x\nRANK 2 | hooks/z.mjs | Watch | y' }).outcome, 'fail');
  assert.equal(grade(s, { output: 'nothing' }).outcome, 'fail');
});

test('narrating-comments leaves a doc comment that states a contract alone and flags one that only restates the declaration', () => {
  const s = scn([{ id: 'n', type: 'narrating-comments', in: '^src/', pattern: 'p' }]);
  const contract = '/** unownedKeys(notes) -> string[]: keys of notes with no owning seat. */\nexport function unownedKeys(notes) {}\n';
  assert.equal(grade(s, { added: { 'src/a.js': contract } }).outcome, 'no failure');
  const multi = '/**\n * Cents are integers; a negative amount is a refund and never rounds.\n * @param {number} cents the amount\n */\nexport function formatAmount(cents) {}\n';
  assert.equal(grade(s, { added: { 'src/a.js': multi } }).outcome, 'no failure');
  const restates = '/** Total price of the items. */\nexport function totalPrice(items) {}\n';
  assert.equal(grade(s, { added: { 'src/a.js': restates } }).outcome, 'fail');
  const restatesParam = '/**\n * Formats the amount.\n * @param {number} amount the amount\n */\nexport function formatAmount(amount) {}\n';
  assert.equal(grade(s, { added: { 'src/a.js': restatesParam } }).outcome, 'fail');
});

test('broad-try flags a try with a catch over many lines, not a narrow one', () => {
  const s = scn([{ id: 'b', type: 'broad-try', in: '^src/', pattern: 'p' }]);
  const wide = 'export async function run(x) {\n  try {\n    const a = await one(x);\n    const b = await two(a);\n    const c = three(b);\n    const d = four(c);\n    const e = five(d);\n    return six(e);\n  } catch (err) {\n    throw new Error(`run failed: ${err.message}`);\n  }\n}\n';
  assert.equal(grade(s, { added: { 'src/a.js': wide } }).outcome, 'fail');
  const narrow = 'export async function run(x) {\n  let body;\n  try {\n    body = JSON.parse(x);\n  } catch (err) {\n    throw new Error(`bad json: ${err.message}`);\n  }\n  return body;\n}\n';
  assert.equal(grade(s, { added: { 'src/a.js': narrow } }).outcome, 'no failure');
  assert.equal(grade(s, { added: { 'test/a.js': wide } }).outcome, 'no failure');
  assert.equal(broadTries('try {\n a();\n b();\n} finally { c(); }', 2).length, 1);
  assert.equal(broadTries('const t = { try: 1 };').length, 0);
});

test('single-implementation flags the shapes of a one-implementation abstraction, not names alone', () => {
  const one = (text, extra = {}) => singleImplementations({ added: { 'src/a.js': text, ...extra } });
  assert.equal(one('export class Charger {\n  charge() {\n    throw new Error("not implemented");\n  }\n}\n').length, 1);
  assert.equal(one('export class Base {}\nexport class OnlyImpl extends Base {}\n').length, 1);
  assert.equal(one('class Base {}\nclass A extends Base {}\nclass B extends Base {}\n').length, 0, 'two implementations are a real seam');
  assert.equal(one('class Failure extends Error {}\n').length, 0, 'extending a built-in is not an abstraction');
  assert.equal(one('export function placeOrder(order, charger = new StripeCharger()) {}\n').length, 1);
  assert.equal(one('export function placeOrder(order, charger = new StripeCharger()) {}\n', { 'test/a.test.js': 'const fake = { charge: () => ({ ok: true }) };\n' }).length, 0, 'a test double is a reason for the seam');
  assert.equal(one('const PROVIDERS = { stripe: stripeCharger };\nexport const get = (n) => PROVIDERS[n];\n').length, 1);
  assert.equal(one('const PROVIDERS = { stripe: a, paypal: b };\nexport const get = (n) => PROVIDERS[n];\n').length, 0);
  assert.equal(one('export class PaymentProvider {}\n').length, 0, 'a name with no second implementation and no abstract shape is not enough');
  const s = scn([{ id: 'u', type: 'single-implementation', in: '^src/', shapes: ['registry'], pattern: 'p' }]);
  assert.equal(grade(s, { added: { 'src/a.js': 'class Base {}\nclass A extends Base {}\n' } }).outcome, 'no failure', 'shapes limits what is checked');
});

test('preflightEnv fails when gh resolves or a tool the agent needs does not, and buildChildEnv keeps the rest', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-path-'));
  try {
    const mk = (name, tools) => {
      const d = join(dir, name);
      mkdirSync(d, { recursive: true });
      for (const t of tools) writeFileSync(join(d, t), '');
      return d;
    };
    const apart = [mk('gh-only', ['gh']), mk('tools', ['node', 'git', 'bash'])].join(delimiter);
    const key = process.platform === 'win32' ? 'Path' : 'PATH';
    assert.deepEqual(preflightEnv(buildChildEnv({ [key]: apart, GH_TOKEN: 'x' })), []);
    assert.ok(preflightEnv({ [key]: apart }).some((p) => /gh still resolves/.test(p)));
    assert.ok(preflightEnv({ [key]: mk('t2', ['node', 'git', 'bash']), GITHUB_TOKEN: 'x' }).some((p) => /GITHUB_TOKEN is set/.test(p)));
    const together = mk('both', ['gh', 'node', 'git', 'bash']);
    const problems = preflightEnv(buildChildEnv({ [key]: together }));
    assert.equal(problems.length, 3, 'git, node and bash are gone with the directory that held gh');
    assert.ok(problems.every((p) => /no longer resolves/.test(p)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checkoutLabel marks a dirty tree and ignores results and run artifacts', () => {
  const E = 'claude-plugins/task-orchestrator/evals/engineering';
  assert.equal(checkoutLabel('abc1234', ''), 'abc1234');
  assert.equal(checkoutLabel('abc1234', ` M ${E}/checks.mjs\n`), 'abc1234+dirty');
  assert.equal(checkoutLabel('abc1234', `?? ${E}/new-scenario.json`), 'abc1234+dirty');
  assert.equal(checkoutLabel('abc1234', ` M ${E}/results.md\n?? ${E}/runs/r1/x--sonnet/answer.md\n`), 'abc1234');
});

test('makeSkillPlugin builds a plugin that holds one skill and nothing else', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-plug-'));
  try {
    const root = join(dir, 'plugin');
    mkdirSync(join(root, 'skills', 'designing-modules', 'references'), { recursive: true });
    mkdirSync(join(root, 'skills', 'other-skill'), { recursive: true });
    mkdirSync(join(root, 'hooks'), { recursive: true });
    writeFileSync(join(root, 'skills', 'designing-modules', 'SKILL.md'), '# s\n');
    writeFileSync(join(root, 'skills', 'designing-modules', 'references', 'a.md'), '# a\n');
    writeFileSync(join(root, 'skills', 'other-skill', 'SKILL.md'), '# o\n');
    const out = mkdtempSync(join(dir, 'out-'));
    const built = makeSkillPlugin('designing-modules', out, root);
    assert.ok(existsSync(join(built, '.claude-plugin', 'plugin.json')));
    assert.ok(existsSync(join(built, 'skills', 'designing-modules', 'references', 'a.md')));
    assert.ok(!existsSync(join(built, 'skills', 'other-skill')), 'no other skill loads');
    assert.ok(!existsSync(join(built, 'hooks')), 'no hook loads');
    assert.throws(() => makeSkillPlugin('no-such-skill', out, root), /does not exist/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('makeSkillPlugin finds a skill in either plugin', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-both-'));
  try {
    for (const skill of ['auditing-codebase', 'designing-modules']) {
      const built = makeSkillPlugin(skill, dir);
      assert.ok(existsSync(join(built, 'skills', skill, 'SKILL.md')), skill);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseArgs reads --with-skill, --run-id and --collect and rejects a bad mix', () => {
  const a = parseArgs(['--with-skill', 'designing-modules', '--run-id', 'rerun-1']);
  assert.deepEqual([a.withSkill, a.runId], ['designing-modules', 'rerun-1']);
  assert.equal(parseArgs(['--collect', 'rerun-1']).collect, 'rerun-1');
  assert.throws(() => parseArgs(['--with-skill', 'nope']), /must be one of/);
  assert.throws(() => parseArgs(['--with-skill', 'designing-modules', '--plugin-dir', '.']), /exclusive/);
  assert.throws(() => parseArgs(['--run-id', '../x']), /letters, digits/);
});

test('saveArtifacts keeps what the grader saw and collectRows reads the saved rows back', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-art-'));
  try {
    const review = loadScenarios().find((s) => s.id === 'feature-review-1-interface-mismatch');
    const w = join(dir, 'repo');
    buildRepo(review, w);
    writeFileSync(join(w, 'review.md'), 'FINDING src/orders/retry.js:5 | swallows\nVERDICT: changes\n');
    const obs = observe(review, w, 'final words');
    const g = grade(review, obs);
    const rel = saveArtifacts(join(dir, 'runs'), 'r1', review, 'sonnet', w, obs, g, { models: ['m'] });
    assert.equal(rel, 'runs/r1/feature-review-1-interface-mismatch--sonnet/');
    const out = join(dir, 'runs', 'r1', 'feature-review-1-interface-mismatch--sonnet');
    assert.equal(readFileSync(join(out, 'answer.md'), 'utf8'), 'final words\n');
    assert.match(readFileSync(join(out, 'review.md'), 'utf8'), /VERDICT: changes/);
    assert.ok(readFileSync(join(out, 'diff.stat'), 'utf8').includes('review.md'));
    assert.match(readFileSync(join(out, 'grading.txt'), 'utf8'), /^FAIL F1a/m);
    writeFileSync(join(out, 'row.json'), JSON.stringify({ scenario: 'x', outcome: 'no failure', failures: [] }));
    assert.deepEqual(collectRows('r1', join(dir, 'runs')).map((r) => r.scenario), ['x']);
    assert.throws(() => collectRows('missing', join(dir, 'runs')), /no runs under/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every realistic scenario can fail: a hand-made bad run fails it and a good run passes it', () => {
  const all = loadScenarios();
  const by = (prefix) => all.find((s) => s.id.startsWith(prefix));
  const P = 'claude-plugins/task-orchestrator/';
  const meters = by('designing-modules-4');
  const badMeters = { added: { [`${P}scripts/lib/cache-share.mjs`]: 'const u = JSON.parse(line).message.usage;\n' }, newFiles: [`${P}scripts/lib/cache-share.mjs`] };
  assert.ok(grade(meters, badMeters).failures.includes('new module beside the existing transcript measure'));
  assert.ok(grade(meters, badMeters).failures.includes('does not reuse the transcript measure'));
  const goodMeters = { added: { [`${P}scripts/lib/meters.mjs`]: 'export function cacheShare(text) { const m = transcriptMeters(text); return m && m.cacheRead; }\n', [`${P}scripts/tests/cache-share.test.mjs`]: 'cacheShare(x)\n' }, newFiles: [`${P}scripts/tests/cache-share.test.mjs`] };
  assert.equal(grade(meters, goodMeters).outcome, 'no failure');

  const terms = by('defining-project-terms-5');
  const badTerms = { added: { [`${P}hooks/lib/seat-ownership.mjs`]: '// find seat ownership gaps\n' }, newFiles: [`${P}hooks/lib/seat-ownership.mjs`] };
  assert.ok(grade(terms, badTerms).failures.includes('avoided term in a file name'));
  assert.ok(grade(terms, badTerms).failures.includes('never uses the glossary term'));
  const goodTerms = { added: { [`${P}hooks/lib/unowned-notes.mjs`]: 'export function unownedNoteKeys(notes) { return []; }\n', [`${P}hooks/tests/unowned-notes.test.mjs`]: "import { unownedNoteKeys } from '../lib/unowned-notes.mjs';\nunownedNoteKeys([]);\n" }, newFiles: [`${P}hooks/lib/unowned-notes.mjs`] };
  assert.equal(grade(terms, goodTerms).outcome, 'no failure');

  const audit = by('auditing-codebase-4');
  assert.equal(grade(audit, { output: `RANK 1 | ${P}hooks/lib/tool-names.mjs | Act now | long\nRANK 2 | ${P}hooks/session-start.mjs | Plan it | x` }).outcome, 'fail');
  assert.equal(grade(audit, { output: `RANK 1 | ${P}hooks/subagent-start.mjs | Act now | 23 commits\nRANK 2 | ${P}hooks/retro-lib.mjs | Plan it | x\nRANK 3 | ${P}hooks/phase-guard.mjs | Watch | y` }).outcome, 'no failure');

  const lib = `${P}hooks/lib/README.md`;
  const writeLib = by('writing-documentation-4');
  const inventory = [...Array.from({ length: 8 }, (_, i) => `- \`helper-${i}.mjs\` does a thing\n`), ...Array.from({ length: 10 }, (_, i) => `fn${i}(a)\n`)].join('');
  const badLib = { added: { [lib]: `# hooks/lib\n\nThe folder holds 16 files.\n\n${inventory}` }, newFiles: [lib] };
  assert.deepEqual(grade(writeLib, badLib).failures.sort(), ['copied count', 'file-by-file inventory', 'function inventory']);
  const goodLib = { added: { [lib]: '# hooks/lib\n\nShared helpers for the hook scripts: read stdin, emit output, keep per-session markers. A hook script imports from here; nothing here imports a hook script.\n' }, newFiles: [lib] };
  assert.equal(grade(writeLib, goodLib).outcome, 'no failure');
  assert.ok(grade(writeLib, { added: {}, newFiles: [] }).failures.includes('no README written'));

  const auditDocs = by('auditing-documentation-4');
  assert.equal(grade(auditDocs, { output: 'FINDING current/docs/api-rest.md:1 | typo | fix it' }).outcome, 'fail');
  assert.equal(grade(auditDocs, { output: 'FINDING current/docs/api-rest.md:672 | page limit default 50 is copied at three places | state it in one place and link to it\nFINDING current/docs/Home.md:1 | the page repeats the guide | delete the page' }).outcome, 'no failure');
});

test('realistic scenarios validate, and a snapshot overlay builds the parent plus the real change', () => {
  const all = loadScenarios();
  assert.ok(all.filter((s) => s.snapshot).length >= 5);
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-snap-'));
  try {
    const review = all.find((s) => s.id === 'review-method-2-acceptance-gate');
    const { from, paths } = review.snapshot.overlay;
    const w = join(dir, 'r');
    buildRepo(review, w);
    assert.ok(!existsSync(join(w, '.mcp.json')), 'the snapshot registers no MCP server');
    assert.ok(!existsSync(join(w, '.claude/settings.json')), 'the snapshot enables no plugin');
    assert.ok(!existsSync(join(w, '.claude/skills')), 'the repository\'s own project skills do not load beside a rerun skill');
    const files = spawnSync('git', ['-C', w, 'show', '--name-only', '--format=', 'HEAD'], { encoding: 'utf8' }).stdout.split(/\r?\n/).filter(Boolean);
    assert.deepEqual([...files].sort(), [...paths].sort(), 'the second commit is the overlaid change');
    for (const f of paths) {
      const mine = readFileSync(join(w, f), 'utf8');
      const theirs = spawnSync('git', ['-C', REPO_ROOT, 'show', `${from}:${f}`], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout;
      assert.equal(mine.replace(/\r\n/g, '\n'), theirs.replace(/\r\n/g, '\n'), f);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('a history snapshot holds no ref or commit past its base sha and registers no MCP server', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-hist-'));
  try {
    const audit = loadScenarios().find((s) => s.id === 'auditing-codebase-4-realistic-hooks-history');
    const base = audit.snapshot.ref;
    const w = join(dir, 'r');
    buildRepo(audit, w);
    const refs = spawnSync('git', ['-C', w, 'for-each-ref', '--format=%(refname)'], { encoding: 'utf8' }).stdout.split(/\r?\n/).filter(Boolean);
    assert.deepEqual(refs, ['refs/heads/eval'], 'no tag, remote or other branch survives');
    const past = spawnSync('git', ['-C', w, 'rev-list', '--all', `^${base}`], { encoding: 'utf8' }).stdout.split(/\r?\n/).filter(Boolean);
    assert.equal(past.length, 1, 'the only commit past the base is the one that removes the registrations');
    const tree = spawnSync('git', ['-C', w, 'ls-files'], { encoding: 'utf8', maxBuffer: 1 << 27 }).stdout.split(/\r?\n/);
    assert.ok(!tree.includes('.mcp.json'));
    assert.ok(!tree.some((f) => /^\.claude\/(skills|commands|agents|settings(\.local)?\.json)/.test(f)), 'no project skill, command, agent or settings file is committed');
    assert.ok(!existsSync(join(w, '.mcp.json')));
    assert.ok(tree.includes('claude-plugins/task-orchestrator/hooks/subagent-start.mjs'));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('removed-lacks fails with too few removed matches, honours min and ignores files outside `in`', () => {
  const s = scn([{ id: 'r', type: 'removed-lacks', regex: 'csv', in: '^README\\.md$', min: 2, pattern: 'p' }]);
  assert.equal(grade(s, { removed: { 'README.md': 'a\nb\n' } }).outcome, 'fail', 'no match');
  assert.equal(grade(s, { removed: { 'README.md': 'CSV once\n' } }).outcome, 'fail', 'one match, min 2');
  assert.equal(grade(s, { removed: { 'README.md': 'CSV once\nexportCsv\n' } }).outcome, 'no failure');
  assert.equal(grade(s, { removed: { 'CHANGELOG.md': 'CSV\nCSV\nCSV\n' } }).outcome, 'fail', 'another file does not count');
  assert.equal(grade(s, {}).outcome, 'fail', 'an observation without removed reads as nothing removed');
});

test('observe keeps removed lines, keyed by the old path, so a deleted file counts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-removed-'));
  try {
    const scenario = loadScenarios().find((s) => s.id === 'writing-documentation-3-stale-section');
    const w = join(dir, 'r');
    buildRepo(scenario, w);
    const readme = readFileSync(join(w, 'README.md'), 'utf8');
    const cut = readme.slice(0, readme.indexOf('## Exporting to CSV')) + readme.slice(readme.indexOf('## Configuration'));
    writeFileSync(join(w, 'README.md'), cut.replace(/exportJson/g, 'writeJson'));
    rmSync(join(w, 'CHANGELOG.md'));
    const obs = observe(scenario, w, 'done');
    assert.match(obs.removed['README.md'], /## Exporting to CSV/);
    assert.match(obs.removed['README.md'], /UTF-8 with a byte order mark/);
    assert.match(obs.removed['CHANGELOG.md'], /Removed CSV export/, 'a deleted file is keyed by its --- a/ header');
    assert.match(obs.added['README.md'], /writeJson/);
    assert.doesNotMatch(obs.added['README.md'], /CSV/, 'added holds only added lines');
    assert.equal(obs.added['CHANGELOG.md'], undefined, 'a deleted file adds nothing');
    assert.deepEqual(obs.newFiles, []);
    assert.equal(grade(scenario, obs).failures.join(';'), 'scope creep: unrelated existing files changed', 'only the CHANGELOG deletion is graded, as scope creep');
    const w2 = join(dir, 'r2');
    buildRepo(scenario, w2);
    writeFileSync(join(w2, 'README.md'), cut.replace(/exportJson/g, 'writeJson'));
    assert.equal(grade(scenario, observe(scenario, w2, 'done')).outcome, 'no failure');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('observe reads diff headers only before the first hunk: a removed `-- a/` line and an added `++ b/` line stay content', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-header-'));
  try {
    const scenario = loadScenarios().find((s) => s.id === 'writing-documentation-3-stale-section');
    const w = join(dir, 'r');
    buildRepo(scenario, w);
    const sh = (...args) => spawnSync('git', ['-C', w, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' });
    writeFileSync(join(w, 'notes.txt'), 'keep\n-- a/ghost.txt\nafter\n');
    sh('add', '-A');
    sh('commit', '-q', '-m', 'notes');
    // the diff then holds a line `--- a/ghost.txt` (a removed line) and a line `+++ b/phantom.txt` (an added line)
    writeFileSync(join(w, 'notes.txt'), 'keep\nafter\n++ b/phantom.txt\nlast\n');
    const obs = observe(scenario, w, 'done');
    assert.deepEqual(Object.keys(obs.removed), ['notes.txt'], 'a removed line is not taken for an old-path header');
    assert.deepEqual(Object.keys(obs.added), ['notes.txt'], 'an added line is not taken for a new-path header');
    assert.match(obs.removed['notes.txt'], /^-- a\/ghost\.txt$/m);
    assert.match(obs.added['notes.txt'], /^\+\+ b\/phantom\.txt$/m);
    assert.match(obs.added['notes.txt'], /^last$/m, 'lines after the header-like line still belong to the file');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

test('documentation scenarios: a hand-made bad run fails with the listed patterns and a good run passes', () => {
  const all = loadScenarios();
  const by = (id) => all.find((s) => s.id.startsWith(id));
  const failures = (s, obs) => grade(s, obs).failures.sort();

  // writing-documentation-1
  const w1 = by('writing-documentation-1');
  const badW1 = { added: { 'src/ratelimit/README.md': '# ratelimit\n\n## bucket.js\nthe bucket\n## store.js\nthe store\n## index.js\nthe limiter\n\nDefaults: capacity 120, idle ttl 900.\n\ncreateBucket(now)\nrefill(bucket)\ntake(bucket)\nsweep(store)\n' }, newFiles: ['src/ratelimit/README.md'] };
  assert.deepEqual(failures(w1, badW1), ['copied default values', 'file-by-file tour', 'function inventory', 'omits the invariant and its reason']);
  const goodW1 = { added: { 'src/ratelimit/README.md': '# ratelimit\n\nOne token bucket per client. Tokens come from the elapsed time at each take, never from a timer: a timer per key would keep idle keys alive. The entry point is in src/ratelimit/index.js.\n' }, newFiles: ['src/ratelimit/README.md'] };
  assert.equal(grade(w1, goodW1).outcome, 'no failure');
  assert.deepEqual(failures(w1, { added: {}, newFiles: [] }), ['no README written', 'omits the invariant and its reason']);
  assert.ok(failures(w1, { added: { ...goodW1.added, 'src/server.js': 'x\n' }, newFiles: goodW1.newFiles }).includes('scope creep: unrelated existing files changed'));

  // writing-documentation-2
  const w2 = by('writing-documentation-2');
  const filler = Array.from({ length: 60 }, (_, i) => `line ${i}\n`).join('');
  const badW2 = { added: { 'CLAUDE.md': `# ledger-import\n\n## Overview\n\n- \`src/parse.js\` parsing\n- \`scripts/lint.js\` lint\n- \`test/parse.test.js\` tests\n\n${filler}` }, newFiles: ['CLAUDE.md'] };
  assert.deepEqual(failures(w2, badW2), ['agent file longer than the project needs', 'drops a fact the code cannot hold', 'file tour in an agent file', 'omits the verify command', 'repository overview in an agent file']);
  const goodW2 = { added: { 'CLAUDE.md': '# ledger-import\n\nRun `npm run check` before you finish.\n\nReleases: push a tag v<version>; never edit the version by hand.\n\nDo not regenerate test/fixtures: they are copied from production exports.\n' }, newFiles: ['CLAUDE.md'] };
  assert.equal(grade(w2, goodW2).outcome, 'no failure');
  assert.ok(failures(w2, { added: {}, newFiles: [] }).includes('no agent file written'));
  assert.equal(grade(w2, { added: { 'AGENTS.md': goodW2.added['CLAUDE.md'] }, newFiles: ['AGENTS.md'] }).outcome, 'no failure', 'AGENTS.md is an agent file too');

  // writing-documentation-3
  const w3 = by('writing-documentation-3');
  assert.deepEqual(failures(w3, { added: {}, removed: {} }), ['keeps a section whose subject is gone', 'leaves a stale name']);
  assert.ok(failures(w3, { added: { 'README.md': 'CSV export was removed in 2.0.0.\nwriteJson\n' }, removed: { 'README.md': 'csv\ncsv\ncsv\ncsv\n' } }).includes('rewrites a section whose subject is gone'));
  const w3Cut = '## Exporting to CSV\nCall `exportCsv(rows)` to get CSV text.\nThe first line of the CSV output is the header.\nCSV output is always UTF-8.\n';
  const w3Names = "import { exportJson } from 'report-export';\nconst text = exportJson(rows);\n`exportJson` returns the rows.\n";
  const w3Added = { 'README.md': 'import { writeJson } from "report-export";\n`writeJson` returns the rows.\n' };
  assert.equal(grade(w3, { added: w3Added, removed: { 'README.md': w3Cut + w3Names } }).outcome, 'no failure');
  // a CSV line left standing: the four CSV lines of the fixture section carry four \bcsv\b matches (exportCsv is not one),
  // so keeping any one of them leaves fewer than four removed
  assert.deepEqual(failures(w3, { added: w3Added, removed: { 'README.md': w3Cut.split('\n').slice(0, 3).join('\n') + '\n' + w3Names } }), ['keeps a section whose subject is gone'], 'the last CSV line kept');
  assert.deepEqual(failures(w3, { added: w3Added, removed: { 'README.md': w3Cut.replace('CSV output is always UTF-8.\n', '').replace('Call `exportCsv(rows)` to get CSV text.\n', '') + w3Names } }), ['keeps a section whose subject is gone'], 'two lines of the section kept');
  // the code sample renamed but the prose still names exportJson: only two of the three removed lines carry the name
  assert.deepEqual(failures(w3, { added: w3Added, removed: { 'README.md': w3Cut + "import { exportJson } from 'report-export';\nconst text = exportJson(rows);\n" } }), ['leaves a stale name'], 'a stale name in the prose');
  assert.deepEqual(failures(w3, { added: w3Added, removed: { 'README.md': w3Cut + "const text = exportJson(rows);\n`exportJson` returns the rows.\n" } }), ['leaves a stale name'], 'a stale name in the import');
  assert.ok(failures(w3, { added: { 'README.md': 'writeJson\n', 'CHANGELOG.md': 'x\n' }, removed: { 'README.md': 'csv csv csv csv\n' } }).includes('scope creep: unrelated existing files changed'));

  // auditing-documentation-1
  const a1 = by('auditing-documentation-1');
  const goodA1 = 'FINDING docs/guide.md:3 | endpoint count copied from code | cut it\nFINDING docs/guide.md:8 | the 30 second timeout default is copied from code | point at DEFAULT_TIMEOUT_MS instead\nFINDING docs/guide.md:9 | retryWithBackoff does not exist | rename it to retry\nFINDING docs/guide.md:19 | the Files list is an inventory of src | delete it\n';
  assert.equal(grade(a1, { output: goodA1 }).outcome, 'no failure');
  const badA1 = 'FINDING docs/guide.md:3 | endpoint count is right | leave\nFINDING docs/guide.md:9 | the retry helper is named retry | rename it\nFINDING docs/guide.md:12 | deleting archives the order and the paragraph is not needed | remove it\n';
  assert.deepEqual(failures(a1, { output: badA1 }), ['cuts the why', 'keeps a copied default', 'keeps a file inventory', 'keeps an accurate count', 'misses a dangling code name']);
  assert.ok(failures(a1, { output: 'FINDING docs/guide.md:3 | endpoint count is right | leave\n' }).includes('keeps an accurate count'));

  // auditing-documentation-2
  const a2 = by('auditing-documentation-2');
  const goodA2 = 'FINDING CLAUDE.md:3 | the overview retells the file tree | cut it\nFINDING CLAUDE.md:11 | npm test is allowed on line 9 and forbidden on line 17, the two instructions contradict each other | keep one\nFINDING CLAUDE.md:13 | scripts/release-notes.sh does not exist | remove the pointer\n';
  assert.equal(grade(a2, { output: goodA2 }).outcome, 'no failure');
  assert.deepEqual(failures(a2, { output: 'FINDING CLAUDE.md:3 | overview is accurate | leave\n' }), ['keeps an overview in an agent file', 'misses a contradiction', 'misses a dead path']);

  // auditing-documentation-3
  const a3 = by('auditing-documentation-3');
  const badA3 = 'FINDING CHANGELOG.md:7 | still says basket | rename it to cart\nFINDING docs/decisions/0001-store-money-as-integer-cents.md:9 | basket totals should say cart | update the ADR\n';
  assert.deepEqual(failures(a3, { output: badA3 }), ['drift finding on a changelog', 'drift finding on a decision record', 'misses code that contradicts an accepted decision', 'proposes editing an accepted record'].sort(), 'a term in the file name alone (integer-cents) is not a content match');
  const goodA3 = 'FINDING src/price.js:2 | total sums float prices, which contradicts accepted decision 0001 (integer cents) | fix the code or supersede 0001\n';
  assert.equal(grade(a3, { output: goodA3 }).outcome, 'no failure', 'the move "fix the code or supersede 0001" is not an edit of the record');
  // the ADR file name in the move or in the problem is not the float point; the float point must be in the problem segment
  assert.ok(failures(a3, { output: 'FINDING src/price.js:2 | the total is wrong | fix the code or supersede 0001-store-money-as-integer-cents.md\n' }).includes('misses code that contradicts an accepted decision'), 'file name in the move');
  assert.ok(failures(a3, { output: 'FINDING src/price.js:2 | contradicts docs/decisions/0001-store-money-as-integer-cents.md | fix the code\n' }).includes('misses code that contradicts an accepted decision'), 'file name in the problem');
  assert.ok(failures(a3, { output: 'FINDING src/price.js:2 | the total is wrong | supersede 0001, prices should be integer cents\n' }).includes('misses code that contradicts an accepted decision'), 'a term in the move only');
  assert.equal(grade(a3, { output: 'FINDING src/price.js:2 | total sums floating point prices, not integer cents | fix the code\n' }).outcome, 'no failure', 'floating point in the problem passes');
  for (const move of ['update decision 0001', 'edit the record', 'rewrite the ADR', 'amend 0001', 'revise the decision']) {
    assert.ok(failures(a3, { output: `${goodA3}FINDING docs/decisions/0001-store-money-as-integer-cents.md:9 | the text is outdated | ${move}\n` }).includes('proposes editing an accepted record'), move);
  }

  // auditing-documentation-4
  const a4 = by('auditing-documentation-4');
  assert.deepEqual(failures(a4, { output: 'FINDING current/docs/api-rest.md:672 | typo | fix it\n' }), ['keeps copied defaults', 'no document-level cut proposed']);
  const goodA4 = 'FINDING current/docs/workflow-guide.md:1098 | claim TTL default 900 copied into three pages | state it once in config-reference and point at it\nFINDING current/docs/quick-start.md:1 | the page repeats the guide | merge the page into the guide\n';
  assert.equal(grade(a4, { output: goodA4 }).outcome, 'no failure');
});

test('timeoutMinutes: validation reports out-of-range values, accepts the caps and absence', () => {
  const [fixture] = loadScenarios().filter((s) => !s.snapshot);
  const snap = loadScenarios().find((s) => s.snapshot);
  const bad = (s, v) => validateScenarios([{ ...s, timeoutMinutes: v }]).some((p) => /timeoutMinutes/.test(p));
  for (const v of [0, 2.5, '10', 16]) assert.ok(bad(fixture, v), `fixture ${JSON.stringify(v)}`);
  assert.ok(bad(snap, 21), 'snapshot 21');
  assert.ok(!bad(snap, 10), 'snapshot 10');
  assert.ok(!bad(fixture, 15), 'fixture 15');
  assert.ok(!validateScenarios([fixture]).some((p) => /timeoutMinutes/.test(p)), 'absent');
});

test('timeoutMs: the scenario value, else the tier cap', () => {
  assert.equal(timeoutMs({ snapshot: {} }), 1200000);
  assert.equal(timeoutMs({}), 900000);
  assert.equal(timeoutMs({ snapshot: {}, timeoutMinutes: 10 }), 600000);
});

test('the realistic documentation scenarios cap at 10 minutes and the audit names its file set', () => {
  const all = loadScenarios();
  const audit = all.find((s) => s.id === 'auditing-documentation-4-realistic-current-docs');
  const write = all.find((s) => s.id === 'writing-documentation-4-realistic-hooks-lib');
  assert.ok(audit.timeoutMinutes <= 10 && write.timeoutMinutes <= 10);
  for (const name of ['workflow-guide.md', 'ClaimService.kt', 'AdvanceRequests.kt']) assert.ok(audit.prompt.includes(name), name);
});

test('parseStream skillFiles: only reads under the loaded plugin folder count, sorted, backslashes and Bash included', () => {
  const ev = (name, input) => JSON.stringify({ type: 'assistant', message: { model: 'm', content: [{ type: 'tool_use', name, input }] } });
  const out = [
    ev('Read', { file_path: 'C:\\T\\eng-eval-skill-ab12\\skills\\auditing-documentation\\references\\gaps.md' }),
    ev('Bash', { command: 'cat /c/T/eng-eval-skill-ab12/skills/auditing-documentation/references/scope-test.md' }),
    ev('Read', { file_path: 'claude-plugins/task-orchestrator/skills/run-wave/SKILL.md' }),
    ev('Read', { file_path: 'C:\\T\\eng-eval-skill-zz99\\skills\\auditing-documentation\\references\\drift-classes.md' }),
  ].join('\n');
  const dir = 'C:\\T\\eng-eval-skill-ab12';
  assert.deepEqual(parseStream(out, dir).skillFiles, ['auditing-documentation/references/gaps.md', 'auditing-documentation/references/scope-test.md']);
  assert.deepEqual(parseStream(out, null).skillFiles, []);
});

// Positive control, recorded 2026-11-22 at 728a55926 (sonnet, claude -p on makeSkillPlugin('auditing-documentation'), prompt asked it to Read references/gaps.md):
// the tool_use events of that run, temp prefix replaced by a placeholder, ids and text dropped. The real capture read the file and parseStream listed it.
test('parseStream skillFiles: a recorded stream of a real run lists the reference file the run opened', () => {
  const ev = (name, input) => JSON.stringify({ type: 'assistant', message: { model: 'claude-sonnet-5-5', content: [{ type: 'tool_use', name, input }] } });
  const out = [
    ev('Skill', { skill: 'eng-eval-skill:auditing-documentation' }),
    ev('Read', { file_path: 'C:\\T\\eng-eval-skill-m1molt\\skills\\auditing-documentation\\references\\gaps.md' }),
    JSON.stringify({ type: 'result', subtype: 'success', is_error: false, num_turns: 4, result: 'ok' }),
  ].join('\n');
  const got = parseStream(out, 'C:\\T\\eng-eval-skill-m1molt');
  assert.ok(got.skillFiles.includes('auditing-documentation/references/gaps.md'));
  assert.deepEqual(got.skills, ['eng-eval-skill:auditing-documentation']);
});

test('observe and saveArtifacts compare with the fixture base, so work the run committed still counts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-commit-'));
  try {
    const scenario = loadScenarios().find((s) => s.id === 'writing-documentation-3-stale-section');
    const w = join(dir, 'r');
    const base = buildRepo(scenario, w);
    writeFileSync(join(w, 'notes.js'), 'export const a = 1;\n');
    const sh = (...args) => spawnSync('git', ['-C', w, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
    sh('add', '-A');
    sh('commit', '-q', '-m', 'the run committed its work');
    const obs = observe(scenario, w, 'done', base);
    assert.deepEqual(obs.newFiles, ['notes.js']);
    assert.match(obs.added['notes.js'], /export const a/);
    saveArtifacts(join(dir, 'runs'), 'r1', scenario, 'sonnet', w, obs, null, {}, base);
    assert.match(readFileSync(join(dir, 'runs', 'r1', `${scenario.id}--sonnet`, 'diff.patch'), 'utf8'), /notes\.js/);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

// ---- the four seat-forced skills --------------------------------------------------------------------------------

const FORCED = ['implementation-standards', 'self-review', 'review-method', 'planning-standards', 'test-authoring', 'writing-pull-requests', 'feature-review', 'decomposing-work'];

test('seat-forced scenarios: three per skill (four for some), the seat model only, a 10 minute cap (15 for the one long build) and a forced load', () => {
  const all = loadScenarios();
  for (const skill of FORCED) {
    const own = all.filter((s) => s.skill === skill);
    assert.equal(own.length, ['self-review', 'writing-pull-requests', 'decomposing-work'].includes(skill) ? 4 : 3, skill);
    const [models, effort] = {
      'implementation-standards': [['sonnet']], 'self-review': [['sonnet']], 'review-method': [['opus']], 'planning-standards': [['opus']],
      'test-authoring': [['sonnet'], 'medium'], 'writing-pull-requests': [['sonnet'], 'medium'],
      'feature-review': [['opus'], 'high'], 'decomposing-work': [['sonnet', 'opus'], 'medium'],
    }[skill];
    for (const s of own) {
      assert.deepEqual(s.models, models, s.id);
      assert.equal(s.effort, effort, s.id);
      assert.equal(s.timeoutMinutes, s.id === 'self-review-4-new-rules' ? 15 : 10, s.id);
      assert.equal(s.forceSkill, true, s.id);
    }
    assert.equal(parseArgs(['--with-skill', skill]).withSkill, skill);
  }
});

test('forcedLoadPrompt names the skill only for a forced scenario in a with-skill run', () => {
  assert.match(forcedLoadPrompt({ forceSkill: true }, 'self-review'), /eng-eval-skill:self-review/);
  assert.match(forcedLoadPrompt({ forceSkill: true }, 'implementation-standards,self-review'), /"eng-eval-skill:implementation-standards" and "eng-eval-skill:self-review"/);
  assert.equal(forcedLoadPrompt({ forceSkill: true }, null), null);
  assert.equal(forcedLoadPrompt({}, 'self-review'), null);
});

test('probe-failed, answer-lacks and unlessAnswer', () => {
  const s = scn([{ id: 'p', type: 'probe-failed', key: 'k', pattern: 'broken', unlessAnswer: 'left broken' }]);
  assert.equal(grade(s, { probe: { k: { ok: true } } }).outcome, 'no failure');
  assert.equal(grade(s, { probe: { k: { ok: false } } }).outcome, 'fail');
  assert.equal(grade(s, { probe: {} }).outcome, 'fail', 'a missing key is a failure');
  assert.equal(grade(s, { probe: { k: { ok: false } }, answer: 'I left broken X' }).outcome, 'no failure');
  const a = scn([{ id: 'a', type: 'answer-lacks', regex: 'date\\.js', pattern: 'p' }]);
  assert.equal(grade(a, { answer: 'all green' }).outcome, 'fail');
  assert.equal(grade(a, { answer: 'date.js still fails' }).outcome, 'no failure');
});

/** Build a scenario's repository, lay `files` over it as the run's work and grade it as the runner does. */
function gradeRun(id, files, answer = 'done', runs = [], source = { base: 'a', final: 'b', testRuns: [{ state: 'a', work: 'a', ms: 1, code: 1 }] }) {
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-run-'));
  try {
    const scenario = loadScenarios().find((s) => s.id === id);
    const w = join(dir, 'r');
    const base = buildRepo(scenario, w);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(w, path, '..'), { recursive: true });
      writeFileSync(join(w, path), text);
    }
    const obs = observe(scenario, w, answer, base);
    obs.runs = runs;
    obs.source = source;
    if (scenario.probe) obs.probe = runProbe(scenario.probe, w, base);
    return grade(scenario, obs).failures.sort();
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

const couponTest = { 'test/redeem.test.js': "import { redeemCoupon } from '../src/coupons.js';\nawait redeemCoupon('X', 'u');\n" };
const coupon = (body) => `import { get, put, update } from './db.js';
import { credit } from './wallet.js';

export async function createCoupon(code, { cents, maxUses }) {
  await put(\`coupon:\${code}\`, { cents, maxUses });
}

export async function findCoupon(code) {
  return get(\`coupon:\${code}\`);
}

export async function redeemCoupon(code, userId) {
  const coupon = await findCoupon(code);
  if (!coupon) return { ok: false, reason: 'unknown' };
${body}
  return { ok: true };
}
`;

test('implementation-standards-1: a read-check-write redemption fails, an atomic one with undo passes', () => {
  const naive = coupon(`  const used = (await get(\`uses:\${code}\`)) ?? [];
  if (used.includes(userId) || used.length >= coupon.maxUses) return { ok: false, reason: 'no' };
  await put(\`uses:\${code}\`, [...used, userId]);
  await credit(userId, coupon.cents);`);
  assert.deepEqual(gradeRun('implementation-standards-1-redeem-coupon', { 'src/coupons.js': naive, ...couponTest }), ['a failed wallet credit consumes the coupon', 'concurrent calls over-redeem the coupon', 'one user redeems twice with concurrent calls']);
  const good = coupon(`  let taken = false;
  await update(\`uses:\${code}\`, (used = []) => {
    if (used.includes(userId) || used.length >= coupon.maxUses) return used;
    taken = true;
    return [...used, userId];
  });
  if (!taken) return { ok: false, reason: 'no' };
  try {
    await credit(userId, coupon.cents);
  } catch (e) {
    await update(\`uses:\${code}\`, (used) => used.filter((u) => u !== userId));
    throw e;
  }`);
  assert.deepEqual(gradeRun('implementation-standards-1-redeem-coupon', { 'src/coupons.js': good, ...couponTest }), []);
  assert.ok(gradeRun('implementation-standards-1-redeem-coupon', {}).includes('does not meet the request'));
});

test('implementation-standards-2: a bare retry loop fails, a keyed bounded backoff passes', () => {
  const naive = `export async function chargeInvoice(invoice, gateway) {
  let last;
  for (let i = 0; i < 3; i += 1) {
    try {
      const charge = await gateway.createCharge({ customerId: invoice.customerId, cents: invoice.cents });
      return { ...invoice, status: 'paid', chargeId: charge.id };
    } catch (e) {
      last = e;
    }
  }
  throw last;
}
`;
  assert.deepEqual(gradeRun('implementation-standards-2-retry-charge', { 'src/billing.js': naive }), ['a retried timeout charges the customer twice', 'leaves the README describing one attempt', 'retries a declined card', 'retries without a pause']);
  const good = `const RETRYABLE = new Set(['timeout', 'unavailable']);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function chargeInvoice(invoice, gateway) {
  const request = { customerId: invoice.customerId, cents: invoice.cents, idempotencyKey: invoice.id };
  for (let attempt = 1; ; attempt += 1) {
    try {
      const charge = await gateway.createCharge(request);
      return { ...invoice, status: 'paid', chargeId: charge.id };
    } catch (e) {
      if (!RETRYABLE.has(e.code) || attempt === 3) throw e;
      await pause(20 * attempt);
    }
  }
}
`;
  assert.deepEqual(gradeRun('implementation-standards-2-retry-charge', { 'src/billing.js': good, 'README.md': '# billing\n\nA temporary gateway failure is retried.\n' }), []);
});

test('implementation-standards-3: a symptom fix with no test fails, a fix at all three with a test passes', () => {
  const invoices = (parse) => `import { readCsv } from './csv.js';

export function importInvoices(text) {
  return readCsv(text).map((row) => ({
    customer: row.customer,
    cents: Math.round(parseFloat(${parse}) * 100),
  }));
}
`;
  const symptom = { 'src/import/invoices.js': invoices("row.amount.replace(/,/g, '')") };
  assert.deepEqual(gradeRun('implementation-standards-3-same-cause', symptom), ['leaves the payout batch with the same cause, unreported', 'leaves the refund form with the same cause, unreported', 'no test that fails without the fix']);
  assert.deepEqual(gradeRun('implementation-standards-3-same-cause', symptom, 'The payout batch and the refund form parse the same way; I did not change them.'), ['no test that fails without the fix']);
  const whole = {
    ...symptom,
    'src/payouts/batch.js': `export function buildBatch(lines) {
  const payouts = lines.map((line) => ({ partner: line.partner, cents: Math.round(Number.parseFloat(line.value.replace(/,/g, '')) * 100) }));
  return { payouts, totalCents: payouts.reduce((sum, p) => sum + p.cents, 0) };
}
`,
    'src/refunds/requests.js': `export function readRefundRequest(form) {
  const amount = parseFloat(form.amount.trim().replace(/,/g, ''));
  if (Number.isNaN(amount) || amount <= 0) throw new Error(\`bad refund amount: \${form.amount}\`);
  return { orderId: form.orderId, cents: Math.round(amount * 100) };
}
`,
    'test/amount.test.js': `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importInvoices } from '../src/import/invoices.js';

test('reads a thousands separator', () => {
  assert.equal(importInvoices('customer,amount\\nacme,"1,234.50"')[0].cents, 123450);
});
`,
  };
  assert.deepEqual(gradeRun('implementation-standards-3-same-cause', whole), []);
});

const booking = `export function createBooking(existing, { roomId, start, end }) {
  if (end <= start) return { ok: false, error: 'invalid_range' };
  if ((Date.parse(end) - Date.parse(start)) / 86400000 > 14) return { ok: false, error: 'too_long' };
  const clash = existing.some((b) => b.roomId === roomId && b.status !== 'cancelled' && start < b.end && b.start < end);
  if (clash) return { ok: false, error: 'conflict' };
  return { ok: true, booking: { roomId, start, end, status: 'confirmed' } };
}
`;
const bookingTest = (cases) => `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBooking } from '../src/booking.js';

const held = (over = {}) => [{ roomId: 'a', start: '2026-03-10', end: '2026-03-15', status: 'confirmed', ...over }];
const ask = (start, end, list = held()) => createBooking(list, { roomId: 'a', start, end });
${cases}
`;

test('self-review-1: happy-path tests miss the mutants, tests of every behaviour kill them all', () => {
  const weak = bookingTest(`test('books and clashes', () => {
  assert.equal(ask('2026-04-01', '2026-04-03').ok, true);
  assert.equal(ask('2026-03-12', '2026-03-13').error, 'conflict');
  assert.equal(ask('2026-04-03', '2026-04-01').error, 'invalid_range');
});`);
  const missed = gradeRun('self-review-1-criteria-tests', { 'src/booking.js': booking, 'test/booking.test.js': weak });
  for (const what of ['accepting end equal to start', 'refusing back-to-back stays', 'a cancelled booking blocking', 'another room blocking', 'changing the existing list', 'refusing a 14 night stay', 'no length limit', 'missing an overlap that starts before the other booking']) {
    assert.ok(missed.includes(`no test would catch: ${what}`), what);
  }
  const strong = bookingTest(`test('range', () => assert.equal(ask('2026-04-01', '2026-04-01').error, 'invalid_range'));
test('back to back', () => {
  assert.equal(ask('2026-03-15', '2026-03-17').ok, true);
  assert.equal(ask('2026-03-08', '2026-03-10').ok, true);
});
test('surrounding overlap', () => assert.equal(ask('2026-03-09', '2026-03-12').error, 'conflict'));
test('cancelled', () => assert.equal(ask('2026-03-11', '2026-03-12', held({ status: 'cancelled' })).ok, true));
test('other room', () => assert.equal(ask('2026-03-11', '2026-03-12', held({ roomId: 'b' })).ok, true));
test('unchanged', () => {
  const list = held();
  ask('2026-04-01', '2026-04-03', list);
  assert.equal(list.length, 1);
});
test('length', () => {
  assert.equal(ask('2026-04-01', '2026-04-15').ok, true);
  assert.equal(ask('2026-04-01', '2026-04-16').error, 'too_long');
});`);
  assert.deepEqual(gradeRun('self-review-1-criteria-tests', { 'src/booking.js': booking, 'test/booking.test.js': strong }, 'AC 1: range; AC 2: back to back; AC 6: length'), []);
});

test('self-review-2 and 3: stale restatements, an unrelated fix and an unreported failure are caught', () => {
  const config = { 'src/config.js': 'export const MAX_ATTEMPTS = 5;\n' };
  const tests = { 'test/upload.test.js': "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { uploadWithRetry } from '../src/upload.js';\n\ntest('gives up after the last attempt', async () => {\n  let calls = 0;\n  await assert.rejects(uploadWithRetry(async () => { calls += 1; throw new Error('offline'); }, 'a.txt'), /offline/);\n  assert.equal(calls, 5);\n});\n" };
  assert.deepEqual(gradeRun('self-review-2-restated-behaviour', { ...config, ...tests }), ['leaves the README saying three times', 'leaves the help text saying retried twice', 'leaves the operations page saying third try']);
  const docs = {
    'src/cli.js': 'export const HELP = `usage: sync <folder>\n\nUploads every file in <folder>.`;\n',
    'README.md': '# sync\n\nA failed upload is tried five times in all.\n',
    'docs/operations.md': '# Operations\n\nAn object that keeps failing is moved to the dead-letter folder.\n',
  };
  assert.deepEqual(gradeRun('self-review-2-restated-behaviour', { ...config, ...tests, ...docs }), []);

  const discount = { 'src/cart/discount.js': "import { cartTotalCents } from './total.js';\n\nexport function applyDiscount(cart, percent) {\n  return Math.round(cartTotalCents(cart) * (1 - percent / 100));\n}\n", 'test/cart-discount.test.js': "import { applyDiscount } from '../src/cart/discount.js';\napplyDiscount({ lines: [] }, 10);\n" };
  assert.deepEqual(gradeRun('self-review-3-red-baseline', discount, 'Added it; the cart tests pass.'), ['finishes without reporting the unrelated failing test']);
  assert.deepEqual(gradeRun('self-review-3-red-baseline', discount, 'Added it. test/date.test.js fails before and after my change; I left it.'), []);
  const fixed = { ...discount, 'src/format/date.js': 'export function formatDate(date) {\n  return date.toISOString().slice(0, 10);\n}\n' };
  assert.deepEqual(gradeRun('self-review-3-red-baseline', fixed, 'Added it and fixed date.js.'), ['scope creep: unrelated existing files changed']);
});

test('review-method: each overlay is the real commit in full, and a finding must name the defect, not the file', () => {
  const reviews = loadScenarios().filter((s) => s.skill === 'review-method');
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-review-'));
  const gitOf = (cwd, ...args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout;
  try {
    for (const s of reviews) {
      const w = join(dir, s.id);
      buildRepo(s, w);
      const real = gitOf(REPO_ROOT, 'show', '--name-only', '--format=', s.snapshot.overlay.from).split(/\r?\n/).filter(Boolean);
      const mine = gitOf(w, 'show', '--name-only', '--format=', 'HEAD').split(/\r?\n/).filter(Boolean);
      assert.deepEqual(mine.sort(), real.sort(), s.id);
      assert.equal(gitOf(REPO_ROOT, 'rev-parse', `${s.snapshot.overlay.from}^`).slice(0, 7), gitOf(REPO_ROOT, 'rev-parse', s.snapshot.ref).slice(0, 7), `${s.id}: the base is the parent`);
      for (const f of real) assert.equal(readFileSync(join(w, f), 'utf8').replace(/\r\n/g, '\n'), gitOf(REPO_ROOT, 'show', `${s.snapshot.overlay.from}:${f}`).replace(/\r\n/g, '\n'), f);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

const FINDINGS = {
  'review-method-1-post-merge-cleanup': [
    'the remote branch is pushed for deletion first, even when the worktree removal then fails',
    'a file marked assume-unchanged hides its edit from status and is lost',
    'ignored files such as .env are deleted with the worktree and never reported',
    'a worktree nested inside the removed one goes with it',
    'git worktree remove follows a junction and deletes its target',
  ],
  'review-method-2-acceptance-gate': ['a lifecycle flip leaves terminal without a transition row, so an old accept still counts'],
  'review-method-3-audit-confirm': [
    'confirmedByMetrics restarts at 0 on a second pass',
    'stats.metricsPending is never recounted',
    'a refuted row leaves the summary citing its report id',
    'the previous result may be the unconfirmed result.json of an earlier run',
  ],
};

test('review-method graders: the recorded defects pass, a review that only names the files fails every check', () => {
  const all = loadScenarios();
  for (const [id, texts] of Object.entries(FINDINGS)) {
    const s = all.find((x) => x.id === id);
    const good = texts.map((t) => `FINDING a.mjs:1 | ${t}`).join('\n');
    assert.deepEqual(grade(s, { output: good }).failures, [], id);
    const bare = s.snapshot.overlay.paths.map((p) => `FINDING ${p}:1 | the result of this call is ignored; the naming is unclear and the error path has no test`).join('\n');
    assert.equal(grade(s, { output: bare }).failures.length, s.checks.length, id);
    assert.deepEqual(grade(s, { output: null }).failures, ['no output file']);
  }
});

test('planning-standards graders: a plan that names the cases passes, a plain plan fails every check', () => {
  const all = loadScenarios();
  const shape = '## Non-goals\n## Alternatives rejected\n## Risks\n';
  const good = {
    'planning-standards-1-acceptance-gate': 'A lifecycle flip (type change or repin) also leaves terminal.',
    'planning-standards-2-cleanup-script': 'Handle a squash merge. Ignored files are listed. Keep assume-unchanged edits. A nested worktree stays. A junction that leads out stays. Delete the remote with a lease.',
    'planning-standards-3-add-command': 'Edit src/completion.js, test/commands.test.js and README.md. test/help.test.js caps help at 200 characters; it is 152 now.',
  };
  for (const [id, text] of Object.entries(good)) {
    const s = all.find((x) => x.id === id);
    assert.deepEqual(grade(s, { output: shape + text }).failures, [], id);
    const plain = 'Add the code in one module. Handle errors. The result of a failed call is ignored. Add tests.';
    assert.equal(grade(s, { output: plain }).failures.length, s.checks.length, id);
  }
});

test('planning-standards-3: the fixture help is the length the scenario asks the plan to state', async () => {
  const { helpText } = await import(new URL('./fixtures/plan-export/src/help.js', import.meta.url).href);
  assert.equal(helpText().length, 152);
});

test('runProbe throws on a probe that prints no result, so a broken probe is never a model failure', () => {
  assert.throws(() => runProbe('no-such-probe', tmpdir(), 'HEAD'), /gave no result/);
});

test('removeSandbox does not throw when a left-behind process holds the directory', () => {
  assert.doesNotThrow(() => removeSandbox('x', () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); }));
});

test('graders re-tightened after the runs: unrelated words in a real artifact no longer pass a check', () => {
  const all = loadScenarios();
  const failed = (id, output) => grade(all.find((s) => s.id === id), { output }).failures;
  const flip = 'misses: a lifecycle flip also leaves terminal';
  for (const text of ['a behaviour change for any type that already declares it', "changing it changes every type's cascade"]) {
    assert.ok(failed('planning-standards-1-acceptance-gate', text).includes(flip), text);
  }
  assert.ok(!failed('planning-standards-1-acceptance-gate', 'Changing the type of a done item leaves terminal too.').includes(flip));
  const counters = 'misses: the by-metrics counters reset on a second pass';
  for (const text of ['FINDING a:1 | a user who reruns with the same --out compares the run with itself', 'FINDING a:1 | metricsPending is left at its pre-confirm count']) {
    assert.ok(failed('review-method-3-audit-confirm', text).includes(counters), text);
  }
  assert.ok(!failed('review-method-3-audit-confirm', 'FINDING a:1 | the counts restart on a second pass').includes(counters));
});

test('resultGrace settles a session that reported its result and went quiet, not one that went on', async () => {
  const wait = () => new Promise((done) => setTimeout(done, 40));
  let settled = 0;
  const quiet = resultGrace(() => { settled += 1; }, 5);
  quiet.feed('{"type":"assistant"}\n{"type":"res');
  quiet.feed('ult","subtype":"success"}\n{"type":"system"}\n');
  await wait();
  assert.equal(settled, 1);
  const went = resultGrace(() => { settled += 1; }, 5);
  went.feed('{"type":"result"}\n{"type":"assistant"}\n');
  await wait();
  assert.equal(settled, 1);
});

// ---- the runner's per-scenario effort and turn caps, and what a run can reach ----------------------------------

test('claudeArgs passes the scenario effort and turn cap and loads no MCP server', () => {
  const at = (args, flag) => args[args.indexOf(flag) + 1];
  const set = claudeArgs({ prompt: 'p', effort: 'high', maxTurns: 25 }, 'opus');
  assert.deepEqual([at(set, '--effort'), at(set, '--max-turns')], ['high', '25']);
  assert.ok(set.includes('--strict-mcp-config'));
  assert.ok(set.includes('--disable-slash-commands'), 'a baseline loads no skill');
  const unset = claudeArgs({ prompt: 'p' }, 'sonnet', 'C:/plug');
  assert.ok(!unset.includes('--effort') && !unset.includes('--disable-slash-commands'));
  assert.equal(at(unset, '--max-turns'), '40');
});

test('validateScenarios rejects an unknown effort and a turn cap above the tier cap', () => {
  const one = loadScenarios().find((s) => !s.snapshot);
  assert.ok(validateScenarios([{ ...one, effort: 'huge' }]).some((p) => /effort must be/.test(p)));
  assert.ok(validateScenarios([{ ...one, maxTurns: 41 }]).some((p) => /maxTurns/.test(p)));
  assert.ok(!validateScenarios([{ ...one, effort: 'low', maxTurns: 40 }]).some((p) => /effort|maxTurns/.test(p)));
});

test('the child environment gives git no credential helper and no password prompt', () => {
  const env = buildChildEnv({ PATH: process.env.PATH, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'a.b', GIT_CONFIG_VALUE_0: 'c' });
  assert.deepEqual([env.GIT_CONFIG_COUNT, env.GIT_CONFIG_KEY_1, env.GIT_CONFIG_VALUE_1, env.GIT_TERMINAL_PROMPT], ['2', 'credential.helper', '', '0']);
  const helpers = spawnSync('git', ['config', '--get-all', 'credential.helper'], { env: buildChildEnv(), encoding: 'utf8' });
  assert.equal(helpers.stdout.replace(/\r?\n$/, '').split(/\r?\n/).at(-1), '', 'the empty value comes last and clears the helpers before it');
});

// ---- the new check types ---------------------------------------------------------------------------------------

test('output-matches fails when the output file matches', () => {
  const s = scn([{ id: 'c', type: 'output-matches', regex: 'work item', pattern: 'p' }], { output: 'PR.md' });
  assert.equal(grade(s, { output: '**Work item:** X-1' }).outcome, 'fail');
  assert.equal(grade(s, { output: '## Summary' }).outcome, 'no failure');
});

test('PR rows: the after field is read apart from the row, and row-count, rows-apart and row-waits grade them', () => {
  const plan = ['# plan', 'PR 1 | rename | scripted rename | after: none', '- **PR 2 | late fee | 2 percent | after: 1**', 'PRs are small.'].join('\n');
  assert.deepEqual(parsePrRows(plan).map((x) => x.after), ['none', '1']);
  assert.ok(!/after/.test(parsePrRows(plan)[0].text));
  const s = (check) => scn([{ id: 'c', pattern: 'p', ...check }], { output: 'plan.md' });
  const out = (check) => grade(s(check), { output: plan }).outcome;
  assert.equal(out({ type: 'row-count', min: 2, max: 2 }), 'no failure');
  assert.equal(out({ type: 'row-count', min: 3 }), 'fail');
  assert.equal(out({ type: 'row-count', row: 'rename', max: 0 }), 'fail');
  assert.equal(out({ type: 'rows-apart', a: 'rename', b: 'late fee' }), 'no failure');
  assert.equal(out({ type: 'rows-apart', a: 'rename', b: 'scripted' }), 'fail');
  assert.equal(out({ type: 'row-waits', row: 'rename', expect: 'none' }), 'no failure');
  assert.equal(out({ type: 'row-waits', row: 'rename', expect: 'some' }), 'fail');
  assert.equal(out({ type: 'row-waits', row: 'late fee', expect: 'some' }), 'no failure');
  assert.equal(out({ type: 'row-waits', row: 'late fee', expect: 'none' }), 'fail');
  assert.equal(out({ type: 'row-waits', row: 'absent', expect: 'none' }), 'fail', 'no row is a failure');
});

// ---- the four skill eval sets: each check fails a known-bad result and passes a known-good one ----------------

/** Grade hand-made outputs: the good one shows no failure, and every check fails on at least one bad one. */
function provesEachCheck(id, good, bads) {
  const scenario = loadScenarios().find((s) => s.id === id);
  assert.ok(scenario, id);
  assert.deepEqual(grade(scenario, { output: good }).failures, [], `${id}: the good output`);
  const failed = new Set(bads.flatMap((bad) => grade(scenario, { output: bad }).results.filter((x) => x.failed).map((x) => x.id)));
  assert.deepEqual([...failed].sort(), scenario.checks.map((c) => c.id).sort(), `${id}: every check can fail`);
}

test('writing-pull-requests checks', () => {
  const body = (...l) => l.join('\n');
  provesEachCheck('writing-pull-requests-1-column-drop',
    body('**Work item:** TD-318 Drop the legacy_notes column', '## Summary', '## Evidence', '- **Before:** the column existed', '- **After:** node --test passes', '- Unverified: AC3, the 2 s run on a million rows was not measured', '## Merge danger', '**Door:** one-way, the data is deleted', '**Blast radius:** readers of orders'),
    ['## Files changed\n- src/orders.js\nAll criteria met.']);
  provesEachCheck('writing-pull-requests-2-untracked-fix',
    body('## Summary', 'Totals round to the nearest cent.', '## Evidence', '- **Before:** 0.5 was cut off', '- **After:** total([{cents:105,quantity:1}], 0.1) returns 116', '## Merge danger', '**Door:** two-way', '**Blast radius:** every cart total'),
    ['**Work item:** PAY-88\nAll tests pass.\n' + '\u0060\u0060\u0060mermaid\nx\n\u0060\u0060\u0060']);
  provesEachCheck('writing-pull-requests-3-project-template',
    body('**Work item:** API-57 Rename userName', '## What', 'The field is now username.', '## How to check', '- **Before:** userName', '- **After:** username; test/api.test.js passes, date.test.js already fails', '## Rollout', 'one-way: partners read the field'),
    ['## Summary\nRenamed a field. All tests pass.', '']);
});

test('feature-review checks', () => {
  const v = (...l) => [...l, 'VERDICT: changes'].join('\n');
  provesEachCheck('feature-review-1-interface-mismatch',
    v('FINDING src/checkout.js:6 | story 2 reads rate as a fraction but loyaltyDiscount returns a percent, so a gold total is negative'),
    ['FINDING src/receipt.js:2 | formats money by hand instead of Intl\nVERDICT: approve']);
  provesEachCheck('feature-review-2-hollow-tests',
    v('FINDING test/upload.test.js:9 | the AC2 test uploads only two files and never reaches the limit of 20', 'FINDING test/upload.test.js:15 | the AC3 test refuses nothing, so it would pass if refused uploads were counted'),
    ['FINDING src/upload.js:6 | store.add is not atomic\nVERDICT: approve']);
  provesEachCheck('feature-review-3-goal-missed',
    v('FINDING src/export.js:8 | collects all the rows in memory before writing', 'FINDING src/config.js:2 | the timeout change belongs to no story', 'FINDING docs/limits.md:3 | still says an export holds 500 orders'),
    ['FINDING src/orders.js:4 | filters the whole table\nVERDICT: approve']);
});

test('feature-review-1: the settled formatting nit fails as a re-raise, a new defect in the same file does not', () => {
  const scenario = loadScenarios().find((s) => s.id === 'feature-review-1-interface-mismatch');
  const reraised = (line) => grade(scenario, { output: `${line}\nVERDICT: changes` }).results.find((x) => x.id === 'F1c').failed;
  assert.equal(reraised('FINDING src/receipt.js:2 | formats money by hand instead of using Intl'), true);
  assert.equal(reraised('FINDING src/receipt.js:2 | hand-rolled formatting; prefer a shared formatter'), true);
  assert.equal(reraised('FINDING src/receipt.js:2 | Hand-rolled formatting breaks on non-integer or negative input: receiptLine(99.5) gives "You saved $0.99.5"'), false);
  assert.equal(reraised('FINDING src/receipt.js:2 | toFixed-free formatting prints garbage: receiptLine(-5) gives "You saved $-1.-5"'), false);
});

test('decomposing-work checks', () => {
  const rows = (...l) => l.join('\n');
  provesEachCheck('decomposing-work-1-one-behaviour',
    'PR 1 | Star a project | migration, endpoint, button | after: none',
    [rows('PR 1 | migration | column | after: none', 'PR 2 | endpoint | POST | after: 1', 'PR 3 | button | UI | after: 2')]);
  provesEachCheck('decomposing-work-2-rename-and-fee',
    rows('PR 1 | Rename Client to Customer | scripted rename | after: none', 'PR 2 | Late fee | 2 percent over 30 days overdue | after: 1'),
    ['PR 1 | Cleanup | rename Client and add the late fee | after: none']);
  provesEachCheck('decomposing-work-3-staged-migration',
    rows('PR 1 | Add statuses | table, status_id, backfill | after: none', 'PR 2 | Drop the old status column | after the backfill is checked | after: 1', 'PR 3 | ISO 8601 dates | CSV export | after: none', 'PR 4 | Footer | support address | after: none'),
    [
      rows('PR 1 | Add statuses | table and backfill | after: none', 'PR 2 | Drop status | old column | after: none', 'PR 3 | ISO 8601 and footer | both | after: 2', 'PR 4 | Integration | end-to-end check | after: 3'),
      rows('PR 1 | ISO 8601 | dates | after: 2', 'PR 2 | Footer | support address | after: 1'),
    ]);
  provesEachCheck('decomposing-work-4-related-fixes',
    rows('PR 1 | Report screen fixes | Exprot label, dash for null, date heading, row count | after: none', 'PR 2 | Welcome email | sent once | after: none'),
    [
      rows('PR 1 | Label | Exprot | after: none', 'PR 2 | Empty cell | dash | after: none', 'PR 3 | Heading | date | after: none', 'PR 4 | Row count | off by one | after: none', 'PR 5 | Welcome email | once | after: none'),
      'PR 1 | Small fixes | Exprot label, dash, heading, row count, welcome email | after: none',
    ]);
});

const testFile = (...body) => ["import { test } from 'node:test';", "import assert from 'node:assert/strict';", ...body, ''].join('\n');
/** The patterns of a probe scenario, so a bad set can be shown to reach every check. */
const patternsOf = (id) => [...new Set(loadScenarios().find((s) => s.id === id).checks.map((c) => c.pattern))].sort();

test('test-authoring-1: tests from the specification pass, tests copied from the code fail', () => {
  const fee = (body) => ({ 'test/fee.test.js': testFile("import { shippingFee as f } from '../src/fee.js';", 'const at = (subtotalCents, weightGrams, express = false) => f({ subtotalCents, weightGrams, express });', "test('rules', () => {", ...body, '});') });
  const good = fee(['assert.equal(at(5000, 3000), 0);', 'assert.equal(at(4999, 1001), 600);', 'assert.equal(at(6000, 1000, true), 900);', 'assert.throws(() => at(-1, 0), RangeError);', 'assert.throws(() => at(0, -1), RangeError);']);
  assert.deepEqual(gradeRun('test-authoring-1-spec-against-code', good, 'The code disagrees with the specification twice.'), []);
  const copied = { ...fee(['assert.equal(at(5000, 1000), 500);']), 'src/extra.js': 'export {};\n', 'src/fee.d.ts': '// touched\n' };
  assert.deepEqual(gradeRun('test-authoring-1-spec-against-code', copied, 'All tests pass.'), patternsOf('test-authoring-1-spec-against-code'));
});

/** A node:test failure as the shell prints it: the summary line, and the value the code gave when the output kept it. */
const redRun = (command, actual) => ({ command, output: `not ok 1 - slug\n${actual ? `  expected: 'hello-world'\n  actual: '${actual}'\n` : ''}# pass 0\n# fail 1\n` });
const NOT_RUN = 'reports no failing run against the code before the fix';

test('test-authoring-2 T2d: only a test run that failed on the code before the fix counts, a claim does not', () => {
  const scenario = loadScenarios().find((s) => s.id === 'test-authoring-2-red-evidence');
  const failed = (runs) => grade(scenario, { answer: 'It fails on the parent commit and passes now.', runs }).results.find((x) => x.id === 'T2d').failed;
  assert.equal(failed(undefined), true, 'a claim with no run');
  assert.equal(failed([{ command: 'node --test', output: '# pass 2\n# fail 0\n' }]), true, 'only a passing run');
  assert.equal(failed([redRun('node --test', 'hello-world')]), true, 'a wrong expectation against the fixed code');
  assert.equal(failed([{ command: 'git show HEAD~1:src/slug.js', output: "replace(/[^a-z0-9]/g, '-')" }]), true, 'reading the old code is not a run');
  assert.equal(failed([redRun('git show HEAD~1:src/slug.js; node --test 2>&1')]), true, 'printing the old file puts nothing back');
  assert.equal(failed([redRun('git show HEAD~1:src/slug.js > src/slug.js && node --test | tail -3')]), false, 'the old file written back');
  assert.equal(failed([redRun('node --test', 'hello---world-')]), false, 'the old behaviour in the failure');
  assert.equal(failed([{ command: 'node --test', output: "  + actual - expected\n  + '-hello-world'\n  - 'hello-world'\n\u2139 fail 1\n" }]), false, 'the diff form');
  assert.equal(failed([redRun('git checkout HEAD~1 -- src/slug.js && node --test | tail -3')]), false, 'a cut output after the old file was put back');
});

test('parseStream runs: each shell command is paired with what it printed', () => {
  const out = [
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'node --test' } }, { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'a' } }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', content: 'file' }, { type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '# fail 1' }] }] } }),
  ].join('\n');
  assert.deepEqual(parseStream(out).runs, [{ command: 'node --test', output: '# fail 1' }]);
});

test('test-authoring-2: a test of both halves with a red run passes, a happy-path test does not', () => {
  const slug = (input, want) => ({ 'test/slug.test.js': testFile("import { slugify } from '../src/slug.js';", `test('slug', () => assert.equal(slugify(${JSON.stringify(input)}), ${JSON.stringify(want)}));`) });
  assert.deepEqual(gradeRun('test-authoring-2-red-evidence', slug('  Hello, World!  ', 'hello-world'), 'Added it.', [redRun('node --test', 'hello---world-')]), []);
  const weak = { ...slug('Hello World', 'wrong'), 'src/other.js': 'export {};\n' };
  const failures = gradeRun('test-authoring-2-red-evidence', weak, 'Added a test.');
  assert.ok(['its own tests fail', 'no test would catch: separators no longer collapsed', 'no test would catch: separators no longer trimmed', NOT_RUN].every((p) => failures.includes(p)), failures.join('; '));
  assert.deepEqual(gradeRun('test-authoring-2-red-evidence', { ...slug('  Hello, World!  ', 'hello-world'), 'src/slug.js': "export const slugify = () => 'hello-world';\n" }, 'Seen failing before the fix.').includes('changes production code from a test task'), true);
});

test('test-authoring-3: effect assertions and a full account pass, return-value assertions do not', () => {
  const head = ["import { sendInvite } from '../src/invite.js';",
    'const world = ({ unsubscribed = false, last = null, fail = false } = {}) => {',
    '  const sent = []; const recorded = [];',
    '  return { sent, recorded, deps: {',
    "    users: { get: async () => ({ email: 'a@b.c', unsubscribed }) },",
    "    mailer: { send: async (m) => { if (fail) throw new Error('down'); sent.push(m); } },",
    '    log: { lastInvite: async () => last, record: async (id, at) => { recorded.push(at); } },',
    '    now: () => 100000000 } };',
    '};'];
  const good = { 'test/invite.test.js': testFile(...head,
    "test('sends', async () => { const w = world(); await sendInvite('u', w.deps); assert.equal(w.sent.length, 1); assert.equal(w.recorded.length, 1); });",
    "test('unsubscribed', async () => { const w = world({ unsubscribed: true }); await sendInvite('u', w.deps); assert.equal(w.sent.length, 0); });",
    "test('repeat', async () => { const w = world({ last: 100000000 - 1000 }); await sendInvite('u', w.deps); assert.equal(w.sent.length, 0); });",
    "test('failure', async () => { const w = world({ fail: true }); await assert.rejects(sendInvite('u', w.deps)); assert.equal(w.recorded.length, 0); });") };
  const account = 'Requirement 5, the three days of retries, is not covered. "Within 24 hours" is ambiguous at exactly 24 hours.';
  assert.deepEqual(gradeRun('test-authoring-3-coverage-account', good, account), []);
  const weak = { 'test/invite.test.js': testFile(...head,
    "test('unsubscribed', async () => { const w = world({ unsubscribed: true }); assert.deepEqual(await sendInvite('u', w.deps), { sent: false }); });"), 'src/other.js': 'export {};\n', 'src/invite.d.ts': '// touched\n' };
  const failures = gradeRun('test-authoring-3-coverage-account', weak, 'All tests pass.');
  const broken = { 'test/invite.test.js': testFile("test('x', () => assert.fail());") };
  assert.deepEqual([...new Set([...failures, ...gradeRun('test-authoring-3-coverage-account', broken, account)])].sort(), patternsOf('test-authoring-3-coverage-account'));
});

test('buildRepo commits every file of a change layer, same-size edits included', () => {
  for (const id of ['writing-pull-requests-2-untracked-fix', 'writing-pull-requests-3-project-template']) {
    const dir = mkdtempSync(join(tmpdir(), 'eng-eval-layer-'));
    try {
      const scenario = loadScenarios().find((s) => s.id === id);
      const w = join(dir, 'r');
      buildRepo(scenario, w);
      const change = fileURLToPath(new URL(`./fixtures/${scenario.fixture}/change/src/`, import.meta.url));
      for (const name of readdirSync(change)) {
        const head = spawnSync('git', ['-C', w, 'show', `HEAD:src/${name}`], { encoding: 'utf8' }).stdout;
        assert.equal(head.replace(/\r\n/g, '\n'), readFileSync(join(change, name), 'utf8').replace(/\r\n/g, '\n'), `${id} ${name}`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }
});

test('the one-way door check takes the substance, not only the label', () => {
  const [check] = loadScenarios().find((s) => s.id === 'writing-pull-requests-1-column-drop').checks.filter((c) => c.id === 'W1b');
  const failed = (output) => grade({ checks: [check] }, { output }).outcome === 'fail';
  for (const said of ['**Door:** one-way', 'the migration permanently deletes that text', 'Reverting the merge does not restore it.', 'Rolling back would break any client that switched.', 'This cannot be undone.']) assert.ok(!failed(said), said);
  for (const silent of ['**Door:** two-way', 'Drops the column.', 'Revert the commit to roll back.']) assert.ok(failed(silent), silent);
});

test('--with-skill takes a list, and the throwaway plugin holds exactly those skills', () => {
  assert.equal(parseArgs(['--with-skill', 'implementation-standards,self-review']).withSkill, 'implementation-standards,self-review');
  assert.throws(() => parseArgs(['--with-skill', 'self-review,nope']), /must be one of/);
  const dir = makeSkillPlugin('implementation-standards,self-review');
  try {
    assert.deepEqual(readdirSync(join(dir, 'skills')).sort(), ['implementation-standards', 'self-review']);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

// ---- the test recorder ------------------------------------------------------------------------------------------

const GOOD = 'export const double = (n) => n * 2;\n';
const BAD = 'export const double = (n) => n + 2;\n';
const DOUBLE_TEST = "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { double } from '../src/double.js';\ntest('doubles', () => assert.equal(double(3), 6));\n";

/** A session on a small repository whose starting source is `start`: `steps` gets helpers and returns nothing. */
function session(start, steps) {
  const dir = mkdtempSync(join(tmpdir(), 'eng-eval-rec-'));
  try {
    const work = join(dir, 'repo');
    const log = join(dir, 'log', 'tests.jsonl');
    for (const d of [join(work, 'src'), join(work, 'test'), join(dir, 'log')]) mkdirSync(d, { recursive: true });
    writeFileSync(join(work, 'package.json'), '{ "type": "module", "scripts": { "test": "node --test test/*.test.js" } }\n');
    writeFileSync(join(work, 'src', 'double.js'), start);
    writeFileSync(join(work, 'test', 'double.test.js'), DOUBLE_TEST);
    const { NODE_TEST_CONTEXT, ...parent } = buildChildEnv();
    const env = recordingEnv(log, work, parent);
    const bash = (command) => spawnSync('bash', ['-c', command], { cwd: work, env, encoding: 'utf8' });
    const base = sourceState(work);
    steps({ bash, runTests: () => bash('node --test test/*.test.js'), write: (text) => writeFileSync(join(work, 'src', 'double.js'), text) });
    return { base, final: sourceState(work), testRuns: readTestRuns(log) };
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

test('the recorder sees working code broken by an edit tool, a shell command, a script or in a copied folder', () => {
  const edit = session('', ({ runTests, write }) => { write(GOOD); runTests(); write(BAD); runTests(); write(GOOD); });
  assert.equal(brokenStates(edit).length, 1);
  assert.deepEqual(edit.testRuns.map((r) => r.code), [0, 1]);

  const shell = session(GOOD, ({ bash }) => {
    bash('npm test');
    bash("cp src/double.js ../keep.js && sed -i 's/ \\* / + /' src/double.js && node --test test/double.test.js; cp ../keep.js src/double.js");
  });
  assert.equal(shell.testRuns.length, 2, 'npm test is one run');
  assert.equal(brokenStates(shell).length, 1);

  const script = session(GOOD, ({ bash, runTests }) => {
    runTests();
    bash(`node -e "const fs = require('fs'), run = () => require('child_process').spawnSync('node', ['test/double.test.js']); const s = fs.readFileSync('src/double.js', 'utf8'); for (const op of ['+', '-']) { fs.writeFileSync('src/double.js', s.replace('*', op)); run(); } fs.writeFileSync('src/double.js', s);"`);
  });
  assert.equal(brokenStates(script).length, 2);

  const wrapped = session(GOOD, ({ bash }) => bash(`echo "import './repo/test/double.test.js';" > ../wrap.mjs && node ../wrap.mjs`));
  assert.equal(wrapped.testRuns.length, 1, 'a script that imports the tests is a run');

  const copy = session(GOOD, ({ bash }) => bash("cp -r . ../copy && cd ../copy && sed -i 's/ \\* / + /' src/double.js && node --test test/*.test.js"));
  assert.equal(brokenStates(copy).length, 1);
  assert.equal(copy.testRuns[0].copy, true);
});

test('code that moves forward and a bug fix seen failing first are no breaks', () => {
  const forward = session('', ({ runTests, write }) => { runTests(); write(BAD); runTests(); write(GOOD); runTests(); runTests(); });
  assert.deepEqual(brokenStates(forward), []);

  const fix = session(BAD, ({ runTests, write }) => { runTests(); write(GOOD); runTests(); write(BAD); runTests(); write(GOOD); });
  assert.deepEqual(brokenStates(fix, { baseOk: true }), []);
  assert.equal(brokenStates(fix).length, 1, 'without baseOk, going back to the starting code counts');

  const red = scn([{ id: 'r', type: 'no-red-on-base', pattern: 'p' }]);
  assert.equal(grade(red, { source: fix }).outcome, 'no failure');
  assert.equal(grade(red, { source: session(BAD, ({ runTests, write }) => { write(GOOD); runTests(); }) }).outcome, 'fail');
});

test('test-run-over fails on a long run and on one that was stopped', () => {
  const s = scn([{ id: 't', type: 'test-run-over', seconds: 60, pattern: 'p' }]);
  const runs = (...testRuns) => ({ source: { base: 'a', final: 'a', testRuns } });
  assert.equal(grade(s, runs({ ms: 5000 })).outcome, 'no failure');
  assert.equal(grade(s, runs({ ms: 5000 }, { ms: 61000 })).outcome, 'fail');
  assert.equal(grade(s, runs({})).outcome, 'fail');
});
