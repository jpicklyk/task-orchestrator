// The orchestrator's resolved rules and skills line: one resolver for the keys, the text and the root read,
// shared by session-start.mjs and the run planner (scripts/run-planner-lib.mjs). Pure at import; fail-open:
// every failure is a degraded answer, never a throw.
//
// The orchestrator is not a seat. Its row in the seat rule table (hooks/lib/seat-rules.json, `roles.orchestrator`)
// holds its protocol key and the defaults a root that declares no `rules` gets; it is not a capabilities.seatRows
// entry and seatRoleOf never returns it. A project binds more with the `orchestrator:` block (config root and
// trait), which the server serves in `items_read` `schema` and `config` `effective` behind the `orchestratorBinding`
// feature and never enforces.
//
// Resolution, in order, distinct with order kept:
//   RULES  = protocol.orchestrator, then the root `rules` (a declared list, `[]` = none; with bindingListAdd an
//            `{add: [...]}` form extends the row defaults) or else the row defaults, then each trait's `rules`;
//   SKILLS = the root `skills` (a list, or an add form; none by default), then each trait's `skills`.
// A trait's lists are arrays only.
// Filtering: another protocol.* key is dropped; protocol.orchestrator is named only when the served set proves it
// (an unknown served set drops it); a key the served set lacks is dropped, a declared one with a report.
import { callOp } from './api-client.mjs';
import { loadServedRuleKeys } from './served-rules.mjs';
import { bindingListEntries, BINDING_LIST_ADD_FEATURE } from './seat-rules.mjs';

/** The feature string a server lists when it serves the `orchestrator` member. */
export const ORCHESTRATOR_BINDING_FEATURE = 'orchestratorBinding';
/** The prefix of the line that names the orchestrator's rule keys. */
export const ORCHESTRATOR_RULES_PREFIX = 'ORCHESTRATOR RULES:';
/** The prefix of the line that names the orchestrator's skills. */
export const ORCHESTRATOR_SKILLS_PREFIX = 'ORCHESTRATOR SKILLS:';

function isPlain(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function distinctStrings(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const k of list) {
    if (typeof k === 'string' && k.trim() !== '' && !out.includes(k)) out.push(k);
  }
  return out;
}

function isProtocol(k) {
  return k.indexOf('protocol.') === 0;
}

/**
 * orchestratorKeysFor(table, {binding, served, state, addSupported}) -> {rules, skills, degradations, servedKnown}
 * binding: the served `orchestrator` member `{rules?, skills?, traits?: [{name, rules?, skills?}]}` or null; it is
 * used only when state is 'read' (or absent), any other state means the project binding was not read and the row
 * defaults apply. addSupported (default false) reads an `{add}` root list as the defaults plus the entries; a plain
 * root list replaces the defaults and is never composed again. served: a Set of the root's served rule keys, or null when unknown (servedKnown says which).
 * A table without the row, or a row without a string protocol, gives no protocol key and no defaults, and every
 * protocol.* key is dropped.
 */
export function orchestratorKeysFor(table, opts) {
  const o = isPlain(opts) ? opts : {};
  const row = table && isPlain(table.roles) && isPlain(table.roles.orchestrator) ? table.roles.orchestrator : null;
  const own = row && typeof row.protocol === 'string' && row.protocol ? row.protocol : null;
  const served = o.served instanceof Set ? o.served : null;
  const read = o.state === undefined || o.state === 'read';
  const binding = read && isPlain(o.binding) ? o.binding : null;
  const traits = binding && Array.isArray(binding.traits) ? binding.traits.filter(isPlain) : [];

  const wanted = own === null ? [] : [{ k: own, from: 'protocol' }];
  const addSupported = o.addSupported === true;
  const rowDefaults = row && Array.isArray(row.defaults) ? row.defaults : [];
  for (const e of bindingListEntries(binding ? binding.rules : undefined, rowDefaults, addSupported).entries) {
    wanted.push({ k: e.k, from: e.from });
  }
  for (const t of traits) for (const k of Array.isArray(t.rules) ? t.rules : []) wanted.push({ k, from: 'declared' });

  const rules = [];
  const degradations = [];
  const seen = [];
  for (const w of wanted) {
    const k = w.k;
    if (typeof k !== 'string' || k.trim() === '' || seen.includes(k)) continue;
    seen.push(k);
    if (isProtocol(k) && k !== own) {
      degradations.push(`orchestrator rule ${k} dropped: protocol rule of a seat`);
      continue;
    }
    if (w.from === 'protocol') {
      if (served && served.has(k)) rules.push(k);
      continue;
    }
    if (served && !served.has(k)) {
      if (w.from === 'declared') degradations.push(`orchestrator rule ${k} not served`);
      continue;
    }
    rules.push(k);
  }

  const skills = [];
  const addSkills = (list) => {
    for (const s of distinctStrings(list)) if (!skills.includes(s)) skills.push(s);
  };
  if (binding) addSkills(bindingListEntries(binding.skills, [], addSupported).entries.map((e) => e.k));
  for (const t of traits) addSkills(t.skills);
  return { rules, skills, degradations, servedKnown: served !== null };
}

/**
 * orchestratorLineText({rules, skills, degradations, servedKnown, rootId, state}) -> the line as one line of text, no
 * newline: the rules sentence, the skills sentence when there are skills, the skipped keys, the not_found sentence
 * when the served set is unknown (servedKnown absent = unknown) and rules are named, and one sentence when the
 * project binding was not read (state other than 'read'). A caller that lists it as a bullet prefixes it.
 */
export function orchestratorLineText(opts) {
  const o = isPlain(opts) ? opts : {};
  const rules = distinctStrings(o.rules);
  const skills = distinctStrings(o.skills);
  const degradations = (Array.isArray(o.degradations) ? o.degradations : []).filter((d) => typeof d === 'string' && d);
  const where = typeof o.rootId === 'string' && o.rootId ? ` (rootId ${o.rootId})` : '';
  let text =
    rules.length > 0
      ? `${ORCHESTRATOR_RULES_PREFIX} as this session's orchestrator, fetch each of these rule keys with config op "rules"${where} and follow it, in this order: ${rules.join(', ')}.`
      : `${ORCHESTRATOR_RULES_PREFIX} no rule keys are bound to this session's orchestrator.`;
  if (skills.length > 0) {
    text += ` ${ORCHESTRATOR_SKILLS_PREFIX} invoke each of these skills with the Skill tool before you plan or dispatch work, in this order: ${skills.join(', ')}.`;
  }
  if (degradations.length > 0) text += ` Skipped: ${degradations.join('; ')}.`;
  if (o.servedKnown !== true && rules.length > 0) text += ' A not_found answer for a key: skip that key.';
  if (typeof o.state === 'string' && o.state !== 'read') {
    text +=
      " The root's orchestrator binding was not read (no REST API, no answer, or a server without orchestratorBinding): these keys are the plugin defaults.";
  }
  return text;
}

// Only the root's `rules` and `skills` cross: a trait member never reaches the SessionStart line. A root add form
// crosses only when the server serves bindingListAdd; without it the value is dropped (read as absent).
function rootBindingOf(member, addSupported) {
  if (!isPlain(member)) return null;
  const binding = {};
  for (const key of ['rules', 'skills']) {
    const v = member[key];
    if (v === undefined) continue;
    if (!addSupported && bindingListEntries(v, [], true).mode === 'added') continue;
    binding[key] = v;
  }
  return binding;
}

/**
 * readRootOrchestratorBinding({rootId, timeoutMs}) -> Promise<{state, binding}>
 * One REST read of the declared-types form of `items_read` `schema` for the root: state 'read' with the root
 * `rules` and `skills` of the served `orchestrator` member (null when the root declares none), 'not-advertised'
 * when the server does not list the `orchestratorBinding` feature, 'unreachable' when the read did not answer ok,
 * 'not-read' with no REST API configured or no rootId. Never rejects.
 */
export async function readRootOrchestratorBinding({ rootId, timeoutMs = 1000 } = {}) {
  try {
    if (typeof rootId !== 'string' || !rootId) return { state: 'not-read', binding: null };
    const res = await callOp('items_read', { select: 'schema', rootId }, { timeoutMs });
    if (res === null || res === undefined) return { state: 'not-read', binding: null };
    if (res.ok !== true || !isPlain(res.data)) return { state: 'unreachable', binding: null };
    const features = Array.isArray(res.data.features) ? res.data.features : [];
    if (!features.includes(ORCHESTRATOR_BINDING_FEATURE)) return { state: 'not-advertised', binding: null };
    return { state: 'read', binding: rootBindingOf(res.data.orchestrator, features.includes(BINDING_LIST_ADD_FEATURE)) };
  } catch {
    return { state: 'unreachable', binding: null };
  }
}

/**
 * resolveOrchestratorLine(table, {rootId, sessionId, timeoutMs}) -> Promise<string>: the line for a root, from the
 * binding read and the served rule keys read together. With the served set unknown the protocol key is left out.
 * Never rejects.
 */
export async function resolveOrchestratorLine(table, { rootId, sessionId, timeoutMs = 1000 } = {}) {
  try {
    const [read, served] = await Promise.all([
      readRootOrchestratorBinding({ rootId, timeoutMs }),
      loadServedRuleKeys(sessionId, rootId, { timeoutMs }),
    ]);
    // readRootOrchestratorBinding has already dropped an add form the server does not serve.
    const keys = orchestratorKeysFor(table, { binding: read.binding, served, state: read.state, addSupported: true });
    return orchestratorLineText({ ...keys, rootId, state: read.state });
  } catch {
    return orchestratorLineText({ ...orchestratorKeysFor(table, { state: 'unreachable' }), rootId, state: 'unreachable' });
  }
}
