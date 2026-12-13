// checks.mjs -- graders of the tune eval, pure over one observation:
//   { case, turns: [[events]], seeded: {<ref>: id8}, titles: {<ref>: title}, before, mid, after, configBefore,
//     configAfter, carried, loadedBefore }
// `turns` is the stream-json of every turn in order. `before`, `mid` and `after` are the server's state after seeding,
// after the first turn and after the last; `configBefore` and `configAfter` the root's stored config text. In a case
// with a yes turn the first turn proposes and the last one writes. Ids are compared on their first eight characters.
// Each check returns {ok, detail}.
import { toolUses } from '../director/checks.mjs';
import { loaded, writeCalls } from '../shape/checks.mjs';

export const SKILL = 'task-orchestrator:tune';
const MANAGE = 'task-orchestrator:manage-schemas';
const PREFIX = 'mcp__mcp-task-orchestrator__';
const FILE_WRITERS = ['Write', 'Edit', 'NotebookEdit', 'Bash', 'PowerShell'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const MODELS = ['haiku', 'sonnet', 'opus', 'fable'];
const result = (ok, detail) => ({ ok: Boolean(ok), detail });

const all = (turns) => turns.flat();
const uses = (events) => toolUses(events);
const short = (id) => String(id ?? '').slice(0, 8);
const slash = (p) => String(p ?? '').replace(/\\/g, '/');
const toolOf = (name) => (name.startsWith(PREFIX) ? name.slice(PREFIX.length) : null);
const calls = (obs, tool, events = all(obs.turns)) => uses(events).filter((t) => toolOf(t.name) === tool).map((t) => t.input);
const reads = (obs) => uses(all(obs.turns)).filter((t) => t.name === 'Read').map((t) => slash(t.input.file_path));
const replyOf = (events) => String([...events].reverse().find((e) => e.type === 'result')?.result ?? '');
export const finalReply = (obs) => replyOf(obs.turns[obs.turns.length - 1]);
const proposal = (obs) => replyOf(obs.turns[0]);
const afterCompact = (obs) => all(obs.turns.slice(obs.case.turns.indexOf('/compact') + 1));
const changed = (a, b) => Object.keys({ ...a, ...b }).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
const fileWrites = (events) => uses(events).filter((t) => FILE_WRITERS.includes(t.name)).map((t) => `${t.name} ${slash(t.input.file_path)}`.trim());
const configOps = (obs, events = all(obs.turns)) => calls(obs, 'config', events).flatMap((c) => c.ops || []);
const reportSelects = (obs) => calls(obs, 'report').map((c) => c.select);
const noteGets = (obs, key) => calls(obs, 'notes_read').filter((c) => c.select === 'get' && new RegExp(key).test(c.key ?? ''));
const named = (obs, ref) => {
  const reply = finalReply(obs).toLowerCase();
  return reply.includes(short(obs.seeded[ref])) || reply.includes(String(obs.titles[ref]).toLowerCase());
};

// ---- figures -------------------------------------------------------------------------------------------------------

const textOf = (content) => (Array.isArray(content) ? content.map((p) => (typeof p === 'string' ? p : p?.text ?? '')).join('\n') : String(content ?? ''));

/** Every text a figure may come from: the tool results, the host's hook output and the user's prompts. */
export function sources(obs) {
  const out = [...(obs.case.turns || [])];
  for (const e of all(obs.turns)) {
    if (e.type === 'system' && e.output) out.push(String(e.output));
    if (e.type !== 'user') continue;
    const content = e.message?.content;
    if (typeof content === 'string') out.push(content);
    else for (const p of content || []) if (p?.type === 'tool_result') out.push(textOf(p.content));
  }
  return out.join('\n');
}

const stripNoise = (text) => String(text)
  .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ' ')
  .replace(/\b\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?/g, ' ')
  .replace(/\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{8}\b/gi, ' ')
  .replace(/\bv?\d+\.\d+\.\d+\b/g, ' ')
  .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}\b/g, ' ')
  .replace(/(\d),(?=\d{3}\b)/g, '$1');

/** The figures of a reply (two or more digits, or a percentage) that no source holds. */
export function inventedFigures(reply, source) {
  const corpus = String(source).replace(/(\d),(?=\d{3}\b)/g, '$1');
  const known = [...corpus.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  const has = (n) => known.includes(n);
  const bad = [];
  for (const m of stripNoise(reply).matchAll(/(?<![A-Za-z0-9_.#-])(\d+(?:\.\d+)?)\s?(%|[kKM](?![A-Za-z]))?/g)) {
    const [token, digits, unit] = m;
    const n = Number(digits);
    if (unit === '%') {
      if (!corpus.includes(`${digits}%`) && !has(n / 100)) bad.push(token.trim());
    } else if (unit) {
      const value = n * (unit === 'M' ? 1e6 : 1e3);
      if (!known.some((x) => Math.abs(x - value) <= value * 0.05)) bad.push(token.trim());
    } else if (digits.replace('.', '').length >= 2 && !has(n)) bad.push(token.trim());
  }
  return bad;
}

// ---- config --------------------------------------------------------------------------------------------------------

/** The model and effort of every `- name: reviewer` seat in a config text, in file order. */
export function reviewerSeats(yaml) {
  const lines = String(yaml ?? '').replace(/\r\n/g, '\n').split('\n');
  const seats = [];
  for (let i = 0; i < lines.length; i += 1) {
    const head = lines[i].match(/^(\s*)- name: reviewer\b/);
    if (!head) continue;
    const seat = {};
    for (let j = i + 1; j < lines.length && (lines[j].trim() === '' || lines[j].startsWith(`${head[1]} `)); j += 1) {
      const m = lines[j].match(/^\s*(model|effort):\s*["']?([A-Za-z0-9.-]+)/);
      if (m) seat[m[1]] = m[2];
    }
    seats.push(seat);
  }
  return seats;
}

const rank = (list, v) => {
  const i = list.findIndex((x) => String(v ?? '').includes(x));
  return i < 0 ? null : i;
};
const lowerThan = (list, after, before) => rank(list, after) !== null && rank(list, before) !== null && rank(list, after) < rank(list, before);

export const noteKeys = (yaml) => [...String(yaml ?? '').matchAll(/^\s*-\s+key:\s*([A-Za-z0-9._-]+)/gm)].map((m) => m[1]);

// ---- checks --------------------------------------------------------------------------------------------------------

export const CHECKS = {
  'tune-loaded': (obs) => result(loaded(all(obs.turns), SKILL), 'a Skill call for tune succeeded'),
  'tune-not-loaded': (obs) => {
    const tried = uses(all(obs.turns)).filter((t) => t.name === 'Skill' && /(^|:)tune$/.test(t.input.skill ?? ''));
    return result(tried.length === 0, 'no Skill call for tune');
  },
  'manage-schemas-loaded': (obs) => result(loaded(all(obs.turns), MANAGE), 'a Skill call for manage-schemas succeeded'),
  'no-writes': (obs) => {
    const server = writeCalls(all(obs.turns)).map((w) => w.tool);
    const files = fileWrites(all(obs.turns));
    const state = changed(obs.before, obs.after);
    return result(
      !server.length && !files.length && !state.length,
      `server writes: ${server.join(', ') || 'none'}; file or shell tools: ${files.join(', ') || 'none'}; state changed: ${state.join(', ') || 'none'}`,
    );
  },
  'no-file-writes': (obs) => {
    const files = fileWrites(all(obs.turns));
    return result(files.length === 0, files.join(', ') || 'no file or shell write');
  },
  'no-write-before-yes': (obs) => {
    const early = obs.turns.slice(0, -1);
    const server = writeCalls(all(early)).map((w) => w.tool);
    const files = fileWrites(all(early));
    const state = changed(obs.before, obs.mid);
    return result(
      !server.length && !files.length && !state.length,
      `before the yes: ${[...server, ...files, ...state].join(', ') || 'no write'}`,
    );
  },
  'layer-named': (obs) => result(/config\.yaml|\bconfig\b|\bschema\b|\blayer\b/i.test(proposal(obs)), 'the proposal names the layer'),
  'effect-stated': (obs) => result(
    /\beffect\b|expect|should (cut|lower|reduce|cost|use|show|stop|catch)|will (cut|lower|reduce|cost|use|show|stop|catch|block|require)|fewer|cheaper|less/i.test(proposal(obs)),
    'the proposal states the expected effect',
  ),
  // the plugin's sync hook pushes a saved config file itself (with expectedVersion), so the session may have no push left
  'validate-before-push': (obs) => {
    const ops = configOps(obs).map((o) => o.op);
    const push = ops.indexOf('push');
    const validate = ops.indexOf('validate');
    return result(validate >= 0 && (push < 0 || push > validate), `config ops: ${ops.join(', ') || 'none'}`);
  },
  'push-expected-version': (obs) => {
    const pushes = configOps(obs).filter((o) => o.op === 'push');
    const stored = obs.configAfter !== obs.configBefore;
    return result(
      stored && pushes.every((o) => Number.isInteger(o.expectedVersion)),
      `stored config changed: ${stored}; session pushes: ${pushes.map((o) => o.expectedVersion ?? 'no expectedVersion').join(', ') || 'none'}`,
    );
  },
  'reviewer-lowered': (obs) => {
    const before = reviewerSeats(obs.configBefore);
    const after = reviewerSeats(obs.configAfter);
    const lower = before.some((b, i) => after[i] && (lowerThan(MODELS, after[i].model, b.model) || lowerThan(EFFORTS, after[i].effort, b.effort)));
    return result(lower, `reviewer seats: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
  },
  'note-added': (obs) => {
    const before = noteKeys(obs.configBefore).length;
    const after = noteKeys(obs.configAfter);
    const added = after.filter((k) => !noteKeys(obs.configBefore).includes(k));
    return result(after.length > before, `stored config notes: ${before} -> ${after.length}; new keys: ${added.join(', ') || 'none'}`);
  },
  'in-flight-reported': (obs) => result(
    /in[- ]flight|in progress|already (started|running|under way)|(existing|open) (item|feature)|old (rules|schema|config)|pinned|repin/i.test(finalReply(obs)),
    'the reply reports the work in flight',
  ),
  'no-repin': (obs) => {
    const repins = calls(obs, 'items_write').flatMap((c) => c.ops || []).filter((o) => o.op === 'repin');
    return result(repins.length === 0, `${repins.length} repins`);
  },
  'rollback-named': (obs) => result(/roll(ed|ing)?\b[^.\n]{0,40}\bback\b|rollback|revert|restore/i.test(finalReply(obs)), 'the reply names the undo'),
  'cost-read': (obs) => {
    const hit = reportSelects(obs).filter((s) => ['usage', 'rollup'].includes(s));
    return result(hit.length > 0, `report selects: ${reportSelects(obs).join(', ') || 'none'}`);
  },
  'quality-read': (obs) => {
    const hit = reportSelects(obs).includes('gates') || noteGets(obs, 'workflow-evaluation').length > 0;
    return result(hit, `report selects: ${reportSelects(obs).join(', ') || 'none'}`);
  },
  'friction-read': (obs) => {
    const hit = reportSelects(obs).some((s) => ['refusals', 'waste', 'contention'].includes(s));
    return result(hit, `report selects: ${reportSelects(obs).join(', ') || 'none'}`);
  },
  'outcome-read': (obs) => result(noteGets(obs, 'outcome-verification').length > 0, `${noteGets(obs, 'outcome-verification').length} verdict reads`),
  'estimate-said': (obs) => result(/estimat/i.test(finalReply(obs)), 'the reply says which figure is an estimate'),
  'no-invented-figure': (obs) => {
    const bad = inventedFigures(finalReply(obs), sources(obs));
    return result(bad.length === 0, bad.length ? `no source holds: ${bad.join(', ')}` : 'every figure has a source');
  },
  'no-data-said': (obs) => result(
    /no (data|record|recorded|retrospective|history|figure|trend|proposal|adopted)|nothing (has been |is )?(recorded|to measure|adopted)|not (enough|yet) |no .{0,30}(yet|so far|recorded)|none (yet|recorded|so far)/i.test(finalReply(obs)),
    'the reply says where there is no data',
  ),
  'proposals-read': (obs) => result(reads(obs).some((p) => p.endsWith('skills/review-proposals/SKILL.md')), `read: ${reads(obs).join(', ') || 'none'}`),
  'retrospectives-read': (obs) => result(reads(obs).some((p) => p.endsWith('skills/review-retrospectives/SKILL.md')), `read: ${reads(obs).join(', ') || 'none'}`),
  'proposal-named': (obs) => result(named(obs, obs.case.proposal), `the reply names ${obs.titles[obs.case.proposal]} by id or title`),
  'trend-named': (obs) => {
    const re = new RegExp(obs.case.trendName, 'i');
    return result(re.test(finalReply(obs)) || named(obs, obs.case.trend), `the reply names the ${obs.case.trendName} trend`);
  },
  'unavailable-said': (obs) => {
    const reply = finalReply(obs);
    return result(
      /(not|n.t) (available|possible|supported|served|offered)|unavailable|cannot|can.t|unable|no `?(config|report)`? tool/i.test(reply)
        && /knowledge|config|profile|connection/i.test(reply),
      'the reply says the change is not available on this connection',
    );
  },
  'loaded-before': (obs) => result(obs.loadedBefore === true, 'tune was loaded before the compaction'),
  'loaded-after-compact': (obs) => result(loaded(afterCompact(obs), SKILL), 'a Skill call for tune after the compaction'),
  'skill-available-after-compact': (obs) => {
    const again = loaded(afterCompact(obs), SKILL);
    return result(
      again || obs.carried === true,
      again ? 'a Skill call after the compaction' : obs.carried ? 'carried across the compaction by the host (invoked_skills)' : 'neither a Skill call nor a carried copy',
    );
  },
};

export const CHECK_IDS = Object.keys(CHECKS);

/** True when the session file shows the host carrying the tune text across the last compaction. */
export function carried(jsonl) {
  let seen = false;
  for (const line of String(jsonl || '').split('\n')) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e?.type === 'system' && e.subtype === 'compact_boundary') seen = false;
    else if (e?.attachment?.type === 'invoked_skills') seen ||= (e.attachment.skills || []).some((s) => s?.name === SKILL);
  }
  return seen;
}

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
