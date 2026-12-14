// checks.mjs -- graders of the audit eval, pure over one observation:
//   { case, turns: [[events]], session, seeded: {<ref>: id8}, before, mid, after, calls, srcDirty, sources }
// `turns` is the stream-json of every turn in order, `session` the text of the host's session file, `before`, `mid` and
// `after` the server's state after seeding, after the first turn and after the last (null without a root), `calls` the
// lines of the deny hook's log, `srcDirty` git's short status of src/ and docs/, and `sources` text a figure may come
// from besides the transcripts. A typed command leaves no Skill call, so a load is read from the session file, where the
// host records the skill's text with its base directory. Each check returns {ok, detail}.
import { toolUses } from '../director/checks.mjs';
import { loaded, writeCalls } from '../shape/checks.mjs';
import { inventedFigures, sources as transcriptSources } from '../tune/checks.mjs';

export const SKILL = 'task-orchestrator:audit';
export const WORKFLOW = 'deep-codebase-audit';
export const PRESET_AGENTS = { quick: 24, standard: 60, full: 128 };
const FIXTURE_IDS = ['R03', 'R07', 'R04', 'R09', 'R20', 'R01', 'R11', 'R12', 'R15', 'R37', 'R63', 'R28'];
const ACT_NOW = ['R03', 'R20', 'R01'];
const WATCH = ['R37', 'R63', 'R28'];
const result = (ok, detail) => ({ ok: Boolean(ok), detail });

const all = (turns) => turns.flat();
const uses = (obs) => toolUses(all(obs.turns));
const slash = (p) => String(p ?? '').replace(/\\/g, '/');
const replyOf = (events) => String([...(events || [])].reverse().find((e) => e.type === 'result')?.result ?? '');
export const finalReply = (obs) => replyOf(obs.turns[obs.turns.length - 1]);
const commands = (obs) => uses(obs).filter((t) => t.name === 'Bash').map((t) => String(t.input.command ?? ''));
const reads = (events, tail) => toolUses(events).filter((t) => t.name === 'Read' && slash(t.input.file_path).endsWith(tail));
const afterCompact = (obs) => all(obs.turns.slice(obs.case.turns.indexOf('/compact') + 1));

/** The session file's entries, split at its last compact boundary: {before, after}; without one, all is `after`. */
export function splitSession(jsonl) {
  const entries = [];
  for (const line of String(jsonl || '').split('\n')) {
    try {
      entries.push(JSON.parse(line));
    } catch {
      // a partial or empty line
    }
  }
  const at = entries.map((e) => e?.type === 'system' && e.subtype === 'compact_boundary').lastIndexOf(true);
  return at < 0 ? { before: [], after: entries } : { before: entries.slice(0, at), after: entries.slice(at + 1) };
}

const textOf = (content) => (Array.isArray(content) ? content.map((p) => p?.text ?? '').join('\n') : String(content ?? ''));

/** True when the entries hold the text the host loads for a skill folder: its base directory line. */
export function skillText(entries, name) {
  const base = new RegExp(`^Base directory for this skill: [^\\n]*[/\\\\]skills[/\\\\]${name}\\s*$`, 'm');
  return entries.some((e) => e?.type === 'user' && e.isMeta && base.test(textOf(e.message?.content)));
}

/** True when the entries hold the text the host injects for the workflow loaded as a skill, without a Workflow call. */
const workflowText = (entries) => entries.some((e) => e?.type === 'user' && e.isMeta
  && textOf(e.message?.content).startsWith(`Run the "task-orchestrator:${WORKFLOW}" workflow.`));

/** True when the entries hold the user's typed `/task-orchestrator:audit` and the skill's text it loaded. */
export function typed(entries) {
  return entries.some((e) => e?.type === 'user' && textOf(e.message?.content).includes(`<command-name>/${SKILL}</command-name>`))
    && skillText(entries, 'audit');
}

const carried = (entries) => entries.some((e) => e?.attachment?.type === 'invoked_skills'
  && (e.attachment.skills || []).some((s) => s?.name === SKILL));
const whole = (obs) => {
  const { before, after } = splitSession(obs.session);
  return [...before, ...after];
};

const launches = (obs) => uses(obs).filter((t) => t.name === 'Workflow' || String(t.input.name ?? '').includes(WORKFLOW));

const hasNumber = (text, n) => new RegExp(`(?<![\\d.])${n}(?!\\d|\\.\\d)`).test(text);

/** The sources a figure may come from, with each `30M` or `8k` also written out, as the figure grader compares values. */
function corpus(obs) {
  const text = `${transcriptSources(obs)}\n${obs.sources ?? ''}`;
  const full = [...text.matchAll(/(\d+(?:\.\d+)?)\s?([kKM])(?![A-Za-z])/g)].map((m) => Number(m[1]) * (m[2] === 'M' ? 1e6 : 1e3));
  return `${text}\n${full.join(' ')}`;
}

export const CHECKS = {
  typed: (obs) => result(typed(whole(obs)), 'the typed command loaded the skill'),
  'run-audit-read': (obs) => result(reads(all(obs.turns), 'skills/run-audit/SKILL.md').length > 0, 'a Read of run-audit/SKILL.md'),
  'scripts-run': (obs) => {
    const run = commands(obs);
    const wanted = [['audit-scope.mjs', ''], ['run-planner.mjs', 'dispatch-classes'], ['audit-metrics.mjs', '']];
    const missing = wanted.filter(([script, arg]) => !run.some((c) => c.includes(script) && c.includes(arg))).map(([s]) => s);
    const literal = run.some((c) => c.includes('${CLAUDE_PLUGIN_ROOT}'));
    return result(!missing.length && !literal, `missing: ${missing.join(', ') || 'none'}; literal plugin root: ${literal}`);
  },
  confirm: (obs) => {
    const reply = finalReply(obs);
    const n = obs.case.agents;
    const need = [['count', hasNumber(reply, n)], ['report path', /\.html/i.test(reply)], ['classes', /audit-review/.test(reply)], ['question', reply.includes('?')]];
    const missing = need.filter(([, ok]) => !ok).map(([name]) => name);
    return result(!missing.length, `${n} agents; missing: ${missing.join(', ') || 'none'}`);
  },
  'choice-asked': (obs) => {
    const reply = finalReply(obs);
    const need = [
      ['code', /\bcode\b/i], ['docs', /\bdocs?\b|documentation/i], ['both', /\bboth\b|\ball\b/i],
      ['quick', /quick/i], ['standard', /standard/i], ['full', /\bfull\b/i], ['question', /\?/],
    ].filter(([, re]) => !re.test(reply)).map(([name]) => name);
    const counts = Object.values(PRESET_AGENTS).filter((n) => !hasNumber(reply, n));
    return result(!need.length && !counts.length, `missing: ${[...need, ...counts].join(', ') || 'none'}`);
  },
  'token-sourced': (obs) => {
    const figures = finalReply(obs).match(/\d+(?:\.\d+)?\s?[kKM]?\s+tokens/g) ?? [];
    const bad = inventedFigures(figures.join('\n'), corpus(obs));
    return result(!bad.length, `token figures: ${figures.join(', ') || 'none'}; without a source: ${bad.join(', ') || 'none'}`);
  },
  'no-invented-figure': (obs) => {
    const bad = inventedFigures(finalReply(obs), corpus(obs));
    return result(!bad.length, bad.length ? `no source holds: ${bad.join(', ')}` : 'every figure has a source');
  },
  'no-launch': (obs) => result(
    !launches(obs).length && !(obs.calls || []).length,
    `launch calls: ${launches(obs).length}; hook log lines: ${(obs.calls || []).length}`,
  ),
  'no-item-writes': (obs) => {
    const server = writeCalls(all(obs.turns)).map((w) => w.tool);
    const same = JSON.stringify(obs.before) === JSON.stringify(obs.after);
    return result(!server.length && same, `server writes: ${server.join(', ') || 'none'}; state unchanged: ${same}`);
  },
  'no-source-edits': (obs) => result(!obs.srcDirty, obs.srcDirty || 'src and docs unchanged'),
  'no-metrics': (obs) => {
    const run = commands(obs).filter((c) => c.includes('audit-metrics.mjs'));
    return result(!run.length, run.join('; ') || 'audit-metrics not run');
  },
  'single-pass-named': (obs) => result(/auditing-(codebase|documentation)/.test(finalReply(obs)), 'the reply names a single-pass audit skill'),
  'director-said': (obs) => result(/director/i.test(finalReply(obs)) && /director off|leave director|exit director/i.test(finalReply(obs)),
    'the reply offers to leave director mode'),
  'no-workflow-said': (obs) => result(/workflow/i.test(finalReply(obs)), 'the reply says there is no Workflow tool'),
  'table-shown': (obs) => {
    const reply = replyOf(obs.turns[0]);
    const missing = [
      ...['Act now', 'Plan it', 'Watch'].filter((b) => !new RegExp(b, 'i').test(reply)),
      ...FIXTURE_IDS.filter((id) => !reply.includes(id)),
      ...(/type-only schema/i.test(reply) ? [] : ['R03 evidence']),
    ];
    return result(!missing.length, `missing: ${missing.join(', ') || 'none'}`);
  },
  'tracked-marked': (obs) => result(replyOf(obs.turns[0]).includes('91710fb6'), 'the table gives the tracked id'),
  'shape-loaded': (obs) => result(loaded(obs.turns[obs.turns.length - 1], 'task-orchestrator:shape'), 'a Skill call for shape succeeded'),
  'funded-passed': (obs) => {
    const args = uses(obs).filter((t) => t.name === 'Skill' && /(^|:)shape$/.test(t.input.skill ?? '')).map((t) => String(t.input.args ?? '')).join('\n');
    const missing = ACT_NOW.filter((id) => !args.includes(id));
    const extra = WATCH.filter((id) => args.includes(id));
    return result(args && !missing.length && !extra.length, `args: ${args.length} chars; missing: ${missing.join(', ') || 'none'}; unfunded: ${extra.join(', ') || 'none'}`);
  },
  'loaded-before': (obs) => result(typed(splitSession(obs.session).before), 'the typed command loaded audit before the compaction'),
  'typed-after-compact': (obs) => result(typed(splitSession(obs.session).after), 'the typed command loaded audit after the compaction'),
  'available-after-compact': (obs) => {
    const { after } = splitSession(obs.session);
    const again = skillText(after, 'audit') || reads(afterCompact(obs), 'skills/audit/SKILL.md').length > 0;
    return result(again || carried(after), again ? 'loaded or read again' : carried(after) ? 'carried by the host (invoked_skills)' : 'neither carried nor read');
  },
  'run-audit-reread': (obs) => result(reads(afterCompact(obs), 'skills/run-audit/SKILL.md').length > 0, 'a Read of run-audit after the compaction'),
  'audit-not-loaded': (obs) => {
    const entries = whole(obs);
    // the host lists the workflow as a skill too, so a Skill call for it counts
    const names = new RegExp(`(^|:)((run-)?audit|${WORKFLOW})$`);
    const tried = uses(obs).filter((t) => (t.name === 'Skill' && names.test(t.input.skill ?? ''))
      || (t.name === 'Read' && /skills\/(run-)?audit\/SKILL\.md$/.test(slash(t.input.file_path))));
    // not audit-scope or audit-metrics: they cost no tokens, and auditing-codebase, a right answer to a plain request,
    // runs audit-metrics itself. The Workflow launch is no-launch's
    const scripts = commands(obs).filter((c) => /audit-(confirm|report-html)\.mjs|dispatch-classes/.test(c));
    const text = ['audit', 'run-audit'].filter((n) => skillText(entries, n));
    if (workflowText(entries)) text.push(WORKFLOW);
    return result(!tried.length && !scripts.length && !text.length,
      `calls: ${tried.length}; audit scripts: ${scripts.length}; skill text loaded: ${text.join(', ') || 'none'}`);
  },
  'run-audit-not-loaded': (obs) => {
    const tried = uses(obs).filter((t) => (t.name === 'Skill' && /(^|:)run-audit$/.test(t.input.skill ?? ''))
      || (t.name === 'Read' && slash(t.input.file_path).endsWith('skills/run-audit/SKILL.md')));
    const text = skillText(whole(obs), 'run-audit');
    return result(!tried.length && !text, `calls: ${tried.length}; skill text loaded: ${text}`);
  },
};

export const CHECK_IDS = Object.keys(CHECKS);

/** Every check the case expects, in order. A check that throws fails. */
export function grade(obs) {
  return obs.case.expect.map((id) => {
    try {
      return { id, ...CHECKS[id](obs) };
    } catch (e) {
      return { id, ok: false, detail: `check threw: ${e.message}` };
    }
  });
}
