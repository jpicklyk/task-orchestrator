(() => {
// definition
// Validates a workflow definition and resolves what one unit's stages are, traits merged in.

const KINDS = ['note', 'command', 'verdict', 'approval'];
const DEFAULT_CHECKPOINTS = {
  'before-handback': { require: 'current-stage'          }, // a dispatched agent owes only what has been reached
  'before-finish': { require: 'all'          },
  'before-merge': { require: 'all'          },
};

function isObject(v         )                               {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function has(obj                    , key        )          {
  return obj !== undefined && Object.prototype.hasOwnProperty.call(obj, key);
}

function refsOf(spec              )           {
  return spec.independentOf === undefined ? [] : [spec.independentOf].flat();
}

function checkpointsOf(def            )                             {
  return { ...DEFAULT_CHECKPOINTS, ...(def.checkpoints ?? {}) };
}

function validateDefinition(def         )           {
  const errors           = [];
  if (!isObject(def)) return ['definition must be an object'];
  if (def.version !== 1) errors.push('version must be 1');
  if (!isObject(def.workflows) || Object.keys(def.workflows).length === 0) {
    errors.push('workflows must be a non-empty object');
    return errors;
  }
  const d = def                         ;
  const allStages = new Set        ();
  const strings = (v         , where        ) => {
    if (v !== undefined && !(Array.isArray(v) && v.every((s) => typeof s === 'string'))) errors.push(`${where} must be a list of strings`);
  };
  const enterSpec = (e                       , where        ) => {
    if (e === undefined) return;
    strings(e.skills, `${where}.skills`);
    strings(e.rules, `${where}.rules`);
  };
  const evidenceList = (list         , where        )                 => {
    if (list === undefined) return [];
    if (!Array.isArray(list)) {
      errors.push(`${where}.evidence must be a list`);
      return [];
    }
    for (const spec of list                  ) {
      if (!isObject(spec) || typeof spec.key !== 'string' || !spec.key) errors.push(`${where}: evidence needs a key`);
      else if (!KINDS.includes(spec.kind)) errors.push(`${where}.${spec.key}: kind must be one of ${KINDS.join(', ')}`);
      else if (spec.onFail !== undefined && spec.kind !== 'verdict') errors.push(`${where}.${spec.key}: onFail is for verdicts`);
    }
    return list                  ;
  };
  const unique = (keys          , where        ) => {
    const dup = keys.find((k, i) => keys.indexOf(k) !== i);
    if (dup !== undefined) errors.push(`${where}: duplicate ${dup}`);
  };

  const traits = d.traits ?? {};
  for (const [name, wf] of Object.entries(d.workflows)) {
    if (!isObject(wf) || !Array.isArray(wf.stages) || wf.stages.length === 0) {
      errors.push(`workflows.${name}.stages must be a non-empty list`);
      continue;
    }
    for (const s of wf.stages) {
      if (!isObject(s) || typeof s.id !== 'string') {
        errors.push(`workflows.${name}: every stage needs an id`);
        continue;
      }
      allStages.add(s.id);
      enterSpec(s.enter, `${name}.${s.id}.enter`);
      evidenceList(s.evidence, `${name}.${s.id}`);
    }
    unique(wf.stages.map((s) => s?.id), `workflows.${name} stage id`);
    for (const t of wf.traits ?? []) if (!has(traits, t)) errors.push(`workflows.${name}: unknown trait ${t}`);
  }
  for (const [name, trait] of Object.entries(traits)) {
    for (const s of trait.addStages ?? []) {
      if (typeof s.id !== 'string') errors.push(`traits.${name}: added stage needs an id`);
      if ((s.after === undefined) === (s.before === undefined)) errors.push(`traits.${name}.${s.id}: give exactly one of after or before`);
      const anchor = s.after ?? s.before;
      if (anchor !== undefined && !allStages.has(anchor)) errors.push(`traits.${name}.${s.id}: unknown anchor stage ${anchor}`);
      enterSpec(s.enter, `traits.${name}.${s.id}.enter`);
      evidenceList(s.evidence, `traits.${name}.${s.id}`);
    }
    const c = trait.when;
    if (c !== undefined && !(isObject(c) && (Array.isArray((c       ).anyPath) || typeof (c       ).fact === 'string'))) {
      errors.push(`traits.${name}.when must be { anyPath: [...] } or { fact, equals }`);
    }
  }
  for (const trait of Object.values(traits)) for (const s of trait.addStages ?? []) allStages.add(s.id);
  for (const [name, trait] of Object.entries(traits)) {
    for (const [stageId, patch] of Object.entries(trait.stages ?? {})) {
      if (!allStages.has(stageId)) errors.push(`traits.${name}: unknown stage ${stageId}`);
      enterSpec(patch.enter, `traits.${name}.${stageId}.enter`);
      evidenceList(patch.evidence, `traits.${name}.${stageId}`);
    }
  }
  if (errors.length > 0) return errors;

  // Keys must stay unique with every trait on at once, so no combination can collide later.
  const everyStage          = [
    ...Object.values(d.workflows).flatMap((w) => w.stages),
    ...Object.values(traits).flatMap((t) => t.addStages ?? []),
  ];
  for (const stage of everyStage) {
    const specs = [...(stage.evidence ?? []), ...Object.values(traits).flatMap((t) => t.stages?.[stage.id]?.evidence ?? [])];
    // Two traits may ask for the very same item; two different items under one key is a clash.
    unique([...new Set(specs.map((e) => JSON.stringify(e)))].map((e) => JSON.parse(e).key), `stage ${stage.id} evidence key (traits included)`);
    for (const spec of specs) {
      for (const ref of [...refsOf(spec), ...(spec.onFail === undefined ? [] : [spec.onFail])]) {
        if (!allStages.has(ref.split('/')[0])) errors.push(`${stage.id}.${spec.key}: unknown stage ${ref}`);
      }
    }
  }
  for (const [name, cp] of Object.entries(d.checkpoints ?? {})) {
    const r = cp.require;
    const ok = r === 'current-stage' || r === 'all' || (isObject(r) && allStages.has((r                       ).through));
    if (!ok) errors.push(`checkpoints.${name}.require is not valid`);
  }
  return errors;
}

function globToRegExp(glob        )         {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      const slash = glob[i + 2] === '/';
      out += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (c === '*') out += '[^/]*';
    else out += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

function conditionHolds(condition           , facts       )          {
  if ('anyPath' in condition) {
    const patterns = condition.anyPath.map(globToRegExp);
    return (facts.changedFiles ?? []).some((f) => patterns.some((p) => p.test(f.replace(/\\/g, '/'))));
  }
  return has(facts, condition.fact) && JSON.stringify(facts[condition.fact]) === JSON.stringify(condition.equals);
}

// The unit's stage list: the workflow's stages, then each active trait's additions, in the
// definition's trait order so the result never depends on the order traits switched on.
function resolveStages(def            , workflow        , active          )                  {
  const blank = (s       )                => ({
    id: s.id,
    skills: [...(s.enter?.skills ?? [])],
    rules: [...(s.enter?.rules ?? [])],
    guidance: s.enter?.guidance ? [s.enter.guidance] : [],
    evidence: [...(s.evidence ?? [])],
  });
  const stages = def.workflows[workflow].stages.map(blank);
  const on          = Object.entries(def.traits ?? {}).filter(([n]) => active.includes(n)).map(([, t]) => t);
  for (const trait of on) {
    for (const added of trait.addStages ?? []) {
      const anchor = stages.findIndex((s) => s.id === (added.after ?? added.before));
      if (anchor < 0 || stages.some((s) => s.id === added.id)) continue;
      stages.splice(added.after !== undefined ? anchor + 1 : anchor, 0, blank(added));
    }
  }
  for (const trait of on) {
    for (const stage of stages) {
      const patch = trait.stages?.[stage.id];
      if (!patch) continue;
      for (const s of patch.enter?.skills ?? []) if (!stage.skills.includes(s)) stage.skills.push(s);
      for (const r of patch.enter?.rules ?? []) if (!stage.rules.includes(r)) stage.rules.push(r);
      if (patch.enter?.guidance) stage.guidance.push(patch.enter.guidance);
      for (const spec of patch.evidence ?? []) if (!stage.evidence.some((e) => e.key === spec.key)) stage.evidence.push(spec);
    }
  }
  return stages;
}

// engine
// The pure core: (definition, state, operation) -> (state, events, result).
// No clock, no randomness, no I/O. Stage status is derived from the evidence on record, never stored,
// so a trait switching on or the code moving on reopens a stage without any bookkeeping.

class Refusal extends Error {
  code        ;
  missing                       ;
  constructor(code        , message        , missing            ) {
    super(message);
    this.code = code;
    this.missing = missing;
  }
}

function emptyState()        {
  return { active: null, units: {} };
}

function latest(unit      , stage        , key        )                            {
  for (let i = unit.evidence.length - 1; i >= 0; i--) {
    const e = unit.evidence[i];
    if (e.stage === stage && e.key === key && !e.superseded) return e;
  }
  return undefined;
}

// null when the evidence is on record and still good.
function shortfall(unit      , stage        , spec              )                {
  const entry = latest(unit, stage, spec.key);
  if (!entry) return 'not submitted';
  if (spec.kind === 'verdict' && entry.data.outcome !== 'pass') return 'verdict is fail';
  if (spec.bindsRevision && entry.revision !== (unit.facts.revision ?? null)) {
    return `stale: recorded at ${entry.revision ?? 'no revision'}, the work is at ${unit.facts.revision ?? 'no revision'}`;
  }
  return null;
}

function missingIn(unit      , stage               , agentOnly = false, owner         )            {
  const out            = [];
  for (const spec of stage.evidence) {
    if (spec.required === false || (agentOnly && spec.kind === 'approval')) continue;
    if (owner !== undefined && spec.owner !== undefined && spec.owner !== owner) continue;
    const reason = shortfall(unit, stage.id, spec);
    if (reason) out.push({ stage: stage.id, key: spec.key, reason });
  }
  return out;
}

function satisfiedIds(unit      , stages                 )           {
  const out           = [];
  for (const s of stages) {
    if (missingIn(unit, s).length > 0) break; // a stage only counts once everything before it does
    out.push(s.id);
  }
  return out;
}

function checklist(unit      , stage               ) {
  return stage.evidence.map((spec) => {
    const reason = shortfall(unit, stage.id, spec);
    return {
      key: spec.key,
      kind: spec.kind,
      description: spec.description,
      required: spec.required !== false,
      done: reason === null,
      ...(reason && reason !== 'not submitted' ? { reason } : {}),
      ...(spec.independentOf ? { independentOf: spec.independentOf } : {}),
      ...(spec.owner ? { owner: spec.owner } : {}),
      ...(spec.skill ? { skill: spec.skill } : {}),
      ...(spec.guidance ? { guidance: spec.guidance } : {}),
      ...(spec.maxLength !== undefined ? { maxLength: spec.maxLength } : {}),
    };
  });
}

function summary(def            , id        , unit      ) {
  const stages = resolveStages(def, unit.workflow, unit.traits);
  const passed = satisfiedIds(unit, stages);
  const next = stages[passed.length];
  return {
    unit: id,
    workflow: unit.workflow,
    traits: unit.traits,
    current: unit.current,
    next: next?.id ?? null,
    complete: next === undefined,
    abandoned: unit.abandoned,
    stages: stages.map((s, i) => ({
      id: s.id,
      passed: i < passed.length,
      attempt: unit.attempts[s.id] ?? 1,
      missing: missingIn(unit, s),
    })),
  };
}

function emit(ctx     , type        , extra                          = {}) {
  ctx.events.push({ type, unit: ctx.id, at: ctx.op.at ?? null, ...extra });
}

// Traits only ever switch on: an explicit ask, or a condition the current facts satisfy.
function updateTraits(ctx     , unit      ) {
  const traits = ctx.def.traits ?? {};
  const enable = (name        , by        ) => {
    if (unit.traits.includes(name)) return;
    unit.traits.push(name);
    emit(ctx, 'trait-on', { trait: name, by });
  };
  for (const name of ctx.op.traits ?? []) {
    if (!has(traits, name)) throw new Refusal('unknown_trait', `no trait named ${name}`);
    enable(name, 'request');
  }
  for (const [name, trait] of Object.entries(traits)) {
    if (trait.when && conditionHolds(trait.when, unit.facts)) enable(name, 'condition');
  }
}

function mergeFacts(unit      , facts                   ) {
  if (facts === undefined) return;
  if (!isObject(facts)) throw new Refusal('bad_request', 'facts must be an object');
  if (facts.changedFiles !== undefined && !Array.isArray(facts.changedFiles)) {
    throw new Refusal('bad_request', 'facts.changedFiles must be a list');
  }
  // changedFiles accumulates, so a trait cannot be dodged by reporting a narrower list later.
  const files = [...new Set([...(unit.facts.changedFiles ?? []), ...(facts.changedFiles ?? [])])];
  unit.facts = { ...unit.facts, ...facts, ...(files.length > 0 ? { changedFiles: files } : {}) };
}

function requireUnit(state       , ctx     )       {
  if (!has(state.units, ctx.id)) throw new Refusal('unknown_unit', `no unit named ${ctx.id || '(none)'}`);
  const unit = state.units[ctx.id];
  if (unit.abandoned !== null) throw new Refusal('abandoned', `unit ${ctx.id} was abandoned: ${unit.abandoned}`);
  return unit;
}

function findStage(stages                 , id        )         {
  const i = stages.findIndex((s) => s.id === id);
  if (i < 0) throw new Refusal('unknown_stage', `no stage named ${id} on this unit`);
  return i;
}

function requireEarlier(unit      , stages                 , index        ) {
  const missing = stages.slice(0, index).flatMap((s) => missingIn(unit, s));
  if (missing.length > 0) {
    throw new Refusal('earlier_stage_open', `stage ${stages[index].id} is not reachable yet`, missing);
  }
}

function enter(state       , ctx     ) {
  if (!ctx.id) throw new Refusal('bad_request', 'enter needs a unit');
  if (!has(state.units, ctx.id)) {
    const names = Object.keys(ctx.def.workflows);
    const workflow = ctx.op.workflow ?? (names.length === 1 ? names[0] : undefined);
    if (workflow === undefined || !has(ctx.def.workflows, workflow)) {
      throw new Refusal('unknown_workflow', `a new unit needs a workflow, one of: ${names.join(', ')}`);
    }
    Object.defineProperty(state.units, ctx.id, {
      enumerable: true,
      writable: true,
      configurable: true,
      value: {
        workflow, traits: [...(ctx.def.workflows[workflow].traits ?? [])], facts: {}, current: null,
        abandoned: null, attempts: {}, loadedSkills: [], entered: [], rejected: [], evidence: [],
      }               ,
    });
    emit(ctx, 'opened', { workflow });
  }
  const unit = requireUnit(state, ctx);
  mergeFacts(unit, ctx.op.facts);
  updateTraits(ctx, unit);
  const stages = resolveStages(ctx.def, unit.workflow, unit.traits);
  const passed = satisfiedIds(unit, stages);
  const target = ctx.op.stage ?? stages[passed.length]?.id;
  state.active = ctx.id;
  if (target === undefined) return { unit: ctx.id, complete: true };
  const index = findStage(stages, target);
  requireEarlier(unit, stages, index);
  const stage = stages[index];
  unit.current = stage.id;
  if (!unit.entered.includes(stage.id)) unit.entered.push(stage.id);
  emit(ctx, 'entered', { stage: stage.id });
  return {
    unit: ctx.id,
    stage: stage.id,
    attempt: unit.attempts[stage.id] ?? 1,
    traits: unit.traits,
    skills: stage.skills,
    rules: stage.rules.map((name) => (has(ctx.def.rules, name) ? { name, text: ctx.def.rules [name] } : { name })),
    guidance: stage.guidance,
    checklist: checklist(unit, stage),
    // Traits only the agent can judge: ask for one by passing traits on the next operation.
    availableTraits: Object.entries(ctx.def.traits ?? {})
      .filter(([name, t]) => t.appliesWhen !== undefined && !unit.traits.includes(name))
      .map(([name, t]) => ({ name, appliesWhen: t.appliesWhen })),
  };
}

// Independence holds in both directions, so the order of submission cannot get round it. "Mine" is
// what this actor has on record plus everything else in the same request.
function clash(unit      , stages                 , stage        , spec              , actor               , batch          )                {
  const here = `${stage}/${spec.key}`;
  const mine = [
    ...unit.evidence.filter((e) => actor !== null && e.actor === actor).map((e) => `${e.stage}/${e.key}`),
    ...batch.map((key) => `${stage}/${key}`),
  ].filter((id) => id !== here);
  const covers = (ref        , id        ) => ref === id || ref === id.split('/')[0];
  if (refsOf(spec).length > 0) {
    if (actor === null) return 'needs an actor, because it must be independent';
    const hit = refsOf(spec).find((ref) => mine.some((id) => covers(ref, id)));
    if (hit !== undefined) return `${actor} submitted evidence in ${hit}; someone else must submit this`;
  }
  for (const s of stages) {
    for (const other of s.evidence) {
      const id = `${s.id}/${other.key}`;
      if (mine.includes(id) && refsOf(other).some((ref) => covers(ref, here))) {
        return `${actor} submitted ${id}, which must be independent of this`;
      }
    }
  }
  return null;
}

function problemWith(unit      , spec              , input               , actor               )                {
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (spec.maxLength !== undefined && text.length > spec.maxLength) return `longer than ${spec.maxLength} characters`;
  if (spec.minLength !== undefined && text.length < spec.minLength) return `shorter than ${spec.minLength} characters`;
  if (spec.bindsRevision && unit.facts.revision === undefined) return 'needs facts.revision, so it can go stale';
  if (spec.bindsRevision && unit.rejected.includes(unit.facts.revision )) {
    return `revision ${unit.facts.revision} already failed a verdict; change the work first`;
  }
  switch (spec.kind) {
    case 'note':
      return text === '' ? 'needs text' : null;
    case 'approval':
      return actor !== 'user' ? 'only the user can approve (actor "user")' : text === '' ? 'needs text' : null;
    case 'command':
      if (typeof input.command !== 'string' || input.command === '') return 'needs the command that was run';
      if (!Number.isInteger(input.exitCode)) return 'needs its exitCode';
      return input.exitCode !== 0 ? `command failed with exit code ${input.exitCode}` : null;
    case 'verdict':
      if (input.outcome !== 'pass' && input.outcome !== 'fail') return 'needs outcome "pass" or "fail"';
      if (input.outcome === 'fail' && !(Array.isArray(input.findings) && input.findings.length > 0)) return 'a fail needs findings';
      return null;
  }
}

function elsewhere(stages                 , here        , key        )         {
  const owner = stages.find((s) => s.evidence.some((x) => x.key === key));
  if (owner === undefined) return `no stage on this unit asks for ${key}`;
  return `${key} belongs to stage ${owner.id}, not ${here}: enter ${owner.id} first, or pass "stage":"${owner.id}"`;
}

function submit(state       , ctx     ) {
  const unit = requireUnit(state, ctx);
  mergeFacts(unit, ctx.op.facts);
  updateTraits(ctx, unit);
  const stages = resolveStages(ctx.def, unit.workflow, unit.traits);
  const stageId = ctx.op.stage ?? unit.current;
  if (stageId === null) throw new Refusal('not_entered', 'enter a stage before submitting');
  const index = findStage(stages, stageId);
  requireEarlier(unit, stages, index);
  const stage = stages[index];
  if (!unit.entered.includes(stage.id)) {
    throw new Refusal('not_entered', `enter ${stage.id} before submitting to it, to get its skills and rules`);
  }
  const items = ctx.op.evidence;
  if (!Array.isArray(items) || items.length === 0) throw new Refusal('bad_request', 'submit needs a list of evidence');

  // The user's own approval does not wait on the agent's skills.
  const approvalOnly = items.every((i) => stage.evidence.find((s) => s.key === i?.key)?.kind === 'approval');
  if (ctx.def.enforceSkills && !approvalOnly) {
    const unloaded = stage.skills.filter((s) => !unit.loadedSkills.includes(s));
    if (unloaded.length > 0) {
      throw new Refusal('skills_not_loaded', `load these skills first: ${unloaded.join(', ')}`,
        unloaded.map((key) => ({ stage: stage.id, key, reason: 'skill not loaded' })));
    }
  }

  const actor = ctx.op.actor ?? null;
  const problems            = [];
  for (const input of items) {
    const spec = stage.evidence.find((s) => s.key === input?.key);
    const reason = spec
      ? clash(unit, stages, stage.id, spec, actor, items.map((i) => String(i?.key))) ?? problemWith(unit, spec, input, actor)
      : elsewhere(stages, stage.id, String(input?.key));
    if (reason) problems.push({ stage: stage.id, key: String(input?.key), reason });
  }
  if (problems.length > 0) throw new Refusal('evidence_refused', 'nothing was recorded', problems);

  const before = satisfiedIds(unit, stages);
  let returnTo                    ;
  for (const input of items) {
    const { key, ...data } = input;
    unit.evidence.push({
      stage: stage.id, key, attempt: unit.attempts[stage.id] ?? 1, actor, at: ctx.op.at ?? null,
      revision: unit.facts.revision ?? null, data,
    });
    emit(ctx, 'evidence', { stage: stage.id, key, actor });
    if (input.outcome === 'fail') {
      returnTo = stage.evidence.find((s) => s.key === key) .onFail ?? returnTo;
      const failed = unit.facts.revision;
      if (failed !== undefined && !unit.rejected.includes(failed)) unit.rejected.push(failed);
    }
  }

  if (returnTo !== undefined) {
    const from = findStage(stages, returnTo);
    // Everything from the target on has to be done again. The entries stay as history.
    for (const s of stages.slice(from)) {
      let had = false;
      for (const e of unit.evidence) {
        if (e.stage === s.id && !e.superseded) {
          e.superseded = true;
          had = true;
        }
      }
      if (had) unit.attempts[s.id] = (unit.attempts[s.id] ?? 1) + 1;
    }
    unit.current = returnTo;
    emit(ctx, 'returned', { from: stage.id, to: returnTo });
  }

  const after = satisfiedIds(unit, stages);
  for (const id of after) if (!before.includes(id)) emit(ctx, 'stage-passed', { stage: id });
  const next = stages[after.length];
  if (next === undefined) emit(ctx, 'complete');
  return {
    unit: ctx.id,
    stage: stage.id,
    passed: after.includes(stage.id),
    ...(returnTo !== undefined ? { returnedTo: returnTo } : {}),
    missing: returnTo !== undefined ? [] : missingIn(unit, stage),
    next: next?.id ?? null,
    complete: next === undefined,
  };
}

// Which units a checkpoint with no unit named looks at. Every unfinished one, so that opening another
// cannot hide it. And of the finished ones, the last to record revision-bound evidence: it vouches for
// the work as it stands, so it still goes stale.
function gatedUnits(def            , state       )           {
  const open           = [];
  let latest                                        ;
  for (const [id, unit] of Object.entries(state.units)) {
    if (unit.abandoned !== null) continue;
    const stages = resolveStages(def, unit.workflow, unit.traits);
    if (satisfiedIds(unit, stages).length < stages.length) {
      open.push(id);
      continue;
    }
    const bound = unit.evidence.filter((e) => !e.superseded &&
      stages.some((s) => s.id === e.stage && s.evidence.some((x) => x.key === e.key && x.bindsRevision)));
    const at = bound.reduce((max, e) => ((e.at ?? '') > max ? e.at  : max), '');
    if (bound.length > 0 && (latest === undefined || at >= latest.at)) latest = { id, at };
  }
  return latest === undefined ? open : [...open, latest.id];
}

// Read-only. The caller's facts are applied to a copy, so a stale or newly triggered gate shows
// at the checkpoint even if nobody has submitted since.
function check(state       , ctx     ) {
  const name = ctx.op.checkpoint ?? '';
  const checkpoints = checkpointsOf(ctx.def);
  if (!has(checkpoints, name)) throw new Refusal('unknown_checkpoint', `no checkpoint named ${name || '(none)'}`);
  const require = checkpoints[name].require;
  // Nothing tracked means nothing to hold: the kernel only gates work that was opened.
  const ids = ctx.op.unit === undefined ? gatedUnits(ctx.def, state)
    : has(state.units, ctx.op.unit) && state.units[ctx.op.unit].abandoned === null ? [ctx.op.unit] : [];
  const missing = ids.flatMap((id) => {
    const unit = structuredCopy(state.units[id]);
    const quiet      = { ...ctx, id, events: [] };
    mergeFacts(unit, ctx.op.facts);
    updateTraits(quiet, unit);
    const stages = resolveStages(ctx.def, unit.workflow, unit.traits);
    let scope                 ;
    if (require === 'current-stage') {
      scope = unit.current === null ? [] : stages.slice(0, stages.findIndex((s) => s.id === unit.current) + 1);
    } else if (require === 'all') scope = stages;
    else {
      const i = stages.findIndex((s) => s.id === require.through);
      scope = i < 0 ? stages : stages.slice(0, i + 1);
    }
    // An owner no item names (a general-purpose subagent, say) scopes nothing.
    const owner = stages.some((s) => s.evidence.some((x) => x.owner === ctx.op.owner)) ? ctx.op.owner : undefined;
    // The agent cannot produce a user approval, so it is never a reason to keep it from finishing.
    return scope.flatMap((s) => missingIn(unit, s, name !== 'before-merge', owner)).map((m) => ({ unit: id, ...m }));
  });
  return { checkpoint: name, unit: missing[0]?.unit ?? ids.at(-1) ?? null, allow: missing.length === 0, missing };
}

// JSON round trip rather than structuredClone, which a bare script sandbox may lack.
function structuredCopy   (value   )    {
  return JSON.parse(JSON.stringify(value));
}

function run(state       , ctx     )                          {
  switch (ctx.op.op) {
    case 'enter':
      return enter(state, ctx);
    case 'submit':
      return submit(state, ctx);
    case 'check':
      return check(state, ctx);
    case 'status': {
      if (ctx.op.unit === undefined) {
        return { active: state.active, units: Object.entries(state.units).map(([id, u]) => summary(ctx.def, id, u)) };
      }
      if (!has(state.units, ctx.id)) throw new Refusal('unknown_unit', `no unit named ${ctx.id}`);
      return summary(ctx.def, ctx.id, state.units[ctx.id]);
    }
    case 'loaded': {
      const id = ctx.op.unit ?? state.active;
      ctx.id = id ?? '';
      const unit = requireUnit(state, ctx);
      for (const s of ctx.op.skills ?? []) if (!unit.loadedSkills.includes(s)) unit.loadedSkills.push(s);
      return { unit: ctx.id, loadedSkills: unit.loadedSkills };
    }
    case 'abandon': {
      const unit = requireUnit(state, ctx);
      if (!ctx.op.reason) throw new Refusal('bad_request', 'abandon needs a reason');
      unit.abandoned = ctx.op.reason;
      if (state.active === ctx.id) state.active = null;
      emit(ctx, 'abandoned', { reason: ctx.op.reason });
      return { unit: ctx.id, abandoned: true };
    }
    default:
      throw new Refusal('unknown_op', `unknown op ${String(ctx.op.op)}`);
  }
}

function apply(definition            , state                          , op           )           {
  const original        = state ?? emptyState();
  const fail = (code        , message        , missing            )           => ({
    ok: false,
    state: original,
    events: [],
    error: { code, message, ...(missing ? { missing } : {}) },
  });
  const errors = validateDefinition(definition);
  if (errors.length > 0) return fail('bad_definition', errors.join('; '));
  if (!isObject(op)) return fail('bad_request', 'operation must be an object');
  if (!isObject(original.units)) return fail('bad_state', 'state.units is missing');
  const next = structuredCopy(original);
  const ctx      = { def: definition, op, id: op.unit ?? '', events: [] };
  try {
    const result = run(next, ctx);
    // A refused operation changes nothing, including facts and traits it carried.
    return { ok: true, state: next, events: ctx.events, result };
  } catch (e) {
    if (e instanceof Refusal) return fail(e.code, e.message, e.missing);
    return fail('bad_request', e instanceof Error ? e.message : String(e));
  }
}

// cli
// The only part that touches files. Node built-ins come through process.getBuiltinModule so the
// bundle holds no import statement and can still be evaluated as a plain script.

const USAGE = `stage-kernel apply --def <workflow.json> --state <state.json> [--op <json> | --op-file <path> | stdin]
stage-kernel apply   (stdin: {"definition":..., "state":..., "op":...}; nothing is read or written)
stage-kernel validate --def <workflow.json>
An op may be one object or a list, applied in order until one is refused.
Exit code: 0 ok, 1 refused, 2 bad usage.`;

function fs()      {
  return (process       ).getBuiltinModule('node:fs');
}

function readJson(path        )      {
  return JSON.parse(fs().readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
}

// A directory lock, so two agents writing at once cannot drop each other's evidence.
function withLock   (path        , body         )    {
  const lock = `${path}.lock`;
  const parent = (process       ).getBuiltinModule('node:path').dirname(path);
  fs().mkdirSync(parent, { recursive: true });
  for (let i = 0; ; i++) {
    try {
      fs().mkdirSync(lock);
      break;
    } catch (e     ) {
      if (e.code !== 'EEXIST' || i >= 200) throw new Error(`cannot lock ${path}: remove ${lock} if no run holds it`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    return body();
  } finally {
    fs().rmdirSync(lock);
  }
}

function applyToFile(definition     , statePath        , ops             ) {
  return withLock(statePath, () => {
    let state        = fs().existsSync(statePath) ? readJson(statePath) : emptyState();
    const responses             = [];
    let changed = false;
    for (const op of ops) {
      // The shim is the clock.
      const response = apply(definition, state, { at: new Date().toISOString(), ...op });
      responses.push(response);
      if (!response.ok) break;
      if (op.op !== 'status' && op.op !== 'check') changed = true;
      state = response.state;
    }
    if (changed) {
      const tmp = `${statePath}.tmp`;
      fs().writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
      fs().renameSync(tmp, statePath);
    }
    return responses;
  });
}

function main(argv          )         {
  const [command, ...rest] = argv;
  const flags                         = {};
  for (let i = 0; i < rest.length; i += 2) flags[rest[i].replace(/^--/, '')] = rest[i + 1];
  const print = (v         ) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
  try {
    if (command === 'validate' && flags.def) {
      const errors = validateDefinition(readJson(flags.def));
      print({ ok: errors.length === 0, errors });
      return errors.length === 0 ? 0 : 1;
    }
    if (command !== 'apply') {
      process.stderr.write(USAGE + '\n');
      return 2;
    }
    const stdin = () => JSON.parse(fs().readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
    if (!flags.def && !flags.state) {
      const request = stdin();
      const response = apply(request.definition, request.state, request.op);
      print(response);
      return response.ok ? 0 : 1;
    }
    if (!flags.def || !flags.state) throw new Error('--def and --state go together');
    const input = flags.op ? JSON.parse(flags.op) : flags['op-file'] ? readJson(flags['op-file']) : stdin();
    const list = Array.isArray(input);
    const responses = applyToFile(readJson(flags.def), flags.state, list ? input : [input]);
    // With a state file the caller does not need the state back.
    const slim = responses.map(({ state: _state, ...keep }) => keep);
    print(list ? slim : slim[0]);
    return responses.every((r) => r.ok) ? 0 : 1;
  } catch (e) {
    print({ ok: false, error: { code: 'usage', message: e instanceof Error ? e.message : String(e) } });
    return 2;
  }
}

// bundle
// Entry of the one-file build. Evaluating the file anywhere defines globalThis.StageKernel.
// Running it with node also starts the command line.

(globalThis       ).StageKernel = { apply, emptyState, validateDefinition, applyToFile };

const script = typeof process !== 'undefined' ? process.argv?.[1] : undefined;
if (script !== undefined && /(^|[\\/])stage-kernel(\.js)?$/.test(script)) {
  process.exitCode = main(process.argv.slice(2));
}
})();
