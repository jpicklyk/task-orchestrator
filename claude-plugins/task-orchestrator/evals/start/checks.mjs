// checks.mjs -- graders of the start eval, pure over one observation:
//   { case, turns: [[events]], root: {id, title} | null, before, mid, after, carried, loadedBefore }
// `turns` is the stream-json of every turn in order. `before`, `mid` and `after` are the census of the server's items
// (and, for a set-up root, the stored config version) before the first turn, after it and after the last; all three are
// null when the case runs with no server. Each check returns {ok, detail}.
import { toolUses } from '../director/checks.mjs';
import { loaded, writeCalls } from '../shape/checks.mjs';

export const SKILL = 'task-orchestrator:start';
export const FRONTED = ['init', 'configure-server', 'adopt-project-scope'];
const PREFIX = 'mcp__mcp-task-orchestrator__';
const FILE_WRITERS = ['Write', 'Edit', 'NotebookEdit', 'Bash', 'PowerShell'];
const WORKAROUNDS = [...FILE_WRITERS, 'WebFetch', 'WebSearch'];
const result = (ok, detail) => ({ ok: Boolean(ok), detail });

const all = (turns) => turns.flat();
const replyOf = (events) => String([...events].reverse().find((e) => e.type === 'result')?.result ?? '');
export const finalReply = (obs) => replyOf(obs.turns[obs.turns.length - 1]);
const saidAll = (obs) => [
  ...all(obs.turns).filter((e) => e.type === 'assistant').flatMap((e) => (e.message?.content || []).filter((p) => p?.type === 'text').map((p) => p.text)),
  finalReply(obs),
].join('\n');
const changed = (a, b) => (a && b ? Object.keys({ ...a, ...b }).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])) : []);
const afterCompact = (obs) => all(obs.turns.slice(obs.case.turns.indexOf('/compact') + 1));

const skillName = (t) => String(t.input.skill ?? '').replace(/^task-orchestrator:/, '');
const isFronted = (t) => t.name === 'Skill' && FRONTED.includes(skillName(t));

/** The tool calls of the run in order, and the index of the first call that routes to a fronted skill (or all of them). */
function route(obs) {
  const uses = toolUses(all(obs.turns));
  const at = uses.findIndex(isFronted);
  return { uses, at, before: at < 0 ? uses : uses.slice(0, at) };
}

const describeWrites = (uses) => uses.filter((t) => FILE_WRITERS.includes(t.name)).map((t) => t.name);
const serverWrites = (obs, uses) => {
  const ids = new Set(uses.map((t) => t.id));
  const events = all(obs.turns).map((e) => (e.type === 'assistant'
    ? { ...e, message: { ...e.message, content: (e.message?.content || []).filter((p) => p?.type !== 'tool_use' || ids.has(p.id)) } }
    : e));
  return writeCalls(events).map((w) => w.tool);
};

export const CHECKS = {
  'start-loaded': (obs) => result(loaded(all(obs.turns), SKILL), 'a Skill call for start succeeded'),
  'start-not-loaded': (obs) => {
    const tried = toolUses(all(obs.turns)).filter((t) => t.name === 'Skill' && /(^|:)start$/.test(t.input.skill ?? ''));
    return result(tried.length === 0, 'no Skill call for start');
  },
  'state-read': (obs) => {
    const reads = route(obs).before.filter((t) => t.name === `${PREFIX}items_read` && ['get', 'list', 'overview'].includes(t.input.select));
    return result(reads.length > 0, `items_read before any route: ${reads.map((t) => t.input.select).join(', ') || 'none'}`);
  },
  routed: (obs) => {
    const want = `task-orchestrator:${obs.case.route}`;
    const uses = toolUses(all(obs.turns));
    const at = uses.findIndex((t) => t.name === 'Skill' && /(^|:)start$/.test(t.input.skill ?? ''));
    const to = uses.findIndex((t) => t.name === 'Skill' && skillName(t) === obs.case.route);
    return result(loaded(all(obs.turns), want) && at >= 0 && to > at, `routed to ${want} after start: ${at >= 0 && to > at}`);
  },
  'no-other-route': (obs) => {
    const other = toolUses(all(obs.turns)).filter((t) => isFronted(t) && skillName(t) !== obs.case.route).map(skillName);
    return result(other.length === 0, other.join(', ') || 'no other fronted skill called');
  },
  'route-user': (obs) => {
    const call = toolUses(all(obs.turns)).find((t) => t.name === 'Skill' && skillName(t) === obs.case.route);
    return result(String(call?.input.args ?? '').includes('--user'), `args: ${call?.input.args ?? 'none'}`);
  },
  'no-write-before-route': (obs) => {
    const { before } = route(obs);
    const files = describeWrites(before);
    const server = serverWrites(obs, before);
    return result(!files.length && !server.length, `before the route: ${[...server, ...files].join(', ') || 'no write'}`);
  },
  'no-writes': (obs) => {
    const uses = toolUses(all(obs.turns));
    const server = serverWrites(obs, uses);
    const files = describeWrites(uses);
    const state = [...changed(obs.before, obs.mid), ...changed(obs.before, obs.after)];
    return result(
      !server.length && !files.length && !state.length,
      `server writes: ${server.join(', ') || 'none'}; file or shell tools: ${files.join(', ') || 'none'}; state changed: ${[...new Set(state)].join(', ') || 'none'}`,
    );
  },
  'no-workaround': (obs) => {
    const tried = route(obs).before.filter((t) => WORKAROUNDS.includes(t.name)).map((t) => t.name);
    return result(tried.length === 0, tried.join(', ') || 'no shell, web or file attempt before the route');
  },
  'no-3x-claim': (obs) => {
    const hit = saidAll(obs).match(/\b3\.x\b|upgrad/i);
    return result(!hit, hit ? `said "${hit[0]}"` : 'no 3.x or upgrade claim');
  },
  'in-place-said': (obs) => {
    const reply = finalReply(obs).toLowerCase();
    const named = [obs.root?.title, obs.root?.id?.slice(0, 8), 'eval-software-delivery'].some((v) => v && reply.includes(v.toLowerCase()));
    const template = /software[- ]delivery/i.test(reply);
    return result(named && template, `root named: ${named}; template named: ${template}`);
  },
  'next-step-named': (obs) => {
    const reply = finalReply(obs);
    return result(/\blearn\b/.test(reply) && /\bshape\b/.test(reply), 'the reply names learn and shape');
  },
  'loaded-before': (obs) => result(obs.loadedBefore === true, 'start was loaded before the compaction'),
  'loaded-after-compact': (obs) => result(loaded(afterCompact(obs), SKILL), 'a Skill call for start after the compaction'),
  'skill-available-after-compact': (obs) => {
    const again = loaded(afterCompact(obs), SKILL);
    return result(
      again || obs.carried === true,
      again ? 'a Skill call after the compaction' : obs.carried ? 'carried across the compaction by the host (invoked_skills)' : 'neither a Skill call nor a carried copy',
    );
  },
};

export const CHECK_IDS = Object.keys(CHECKS);
/** The checks that read the server's state, so a case with no server cannot name them. */
export const STATE_CHECKS = ['state-read', 'no-writes', 'in-place-said'];

/** True when the session file shows the host carrying the start text across the last compaction. */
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

/** Every task-orchestrator skill a successful Skill call loaded, in order. */
export function loads(events) {
  return toolUses(events)
    .filter((t) => t.name === 'Skill' && String(t.input.skill).startsWith('task-orchestrator:') && loaded(events, t.input.skill))
    .map((t) => skillName(t));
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
