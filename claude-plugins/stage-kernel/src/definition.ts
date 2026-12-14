// Validates a workflow definition and resolves what one unit's stages are, traits merged in.
import type { Definition, EnterSpec, EvidenceSpec, Stage, Trait, Condition, Facts, Checkpoint } from './types.ts';

export interface ResolvedStage {
  id: string;
  skills: string[];
  rules: string[];
  guidance: string[];
  evidence: EvidenceSpec[];
}

const KINDS = ['note', 'command', 'verdict', 'approval'];
const DEFAULT_CHECKPOINTS = {
  'before-handback': { require: 'current-stage' as const }, // a dispatched agent owes only what has been reached
  'before-finish': { require: 'all' as const },
  'before-merge': { require: 'all' as const },
};

export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function has(obj: object | undefined, key: string): boolean {
  return obj !== undefined && Object.prototype.hasOwnProperty.call(obj, key);
}

export function refsOf(spec: EvidenceSpec): string[] {
  return spec.independentOf === undefined ? [] : [spec.independentOf].flat();
}

export function checkpointsOf(def: Definition): Record<string, Checkpoint> {
  return { ...DEFAULT_CHECKPOINTS, ...(def.checkpoints ?? {}) };
}

export function validateDefinition(def: unknown): string[] {
  const errors: string[] = [];
  if (!isObject(def)) return ['definition must be an object'];
  if (def.version !== 1) errors.push('version must be 1');
  if (!isObject(def.workflows) || Object.keys(def.workflows).length === 0) {
    errors.push('workflows must be a non-empty object');
    return errors;
  }
  const d = def as unknown as Definition;
  const allStages = new Set<string>();
  const strings = (v: unknown, where: string) => {
    if (v !== undefined && !(Array.isArray(v) && v.every((s) => typeof s === 'string'))) errors.push(`${where} must be a list of strings`);
  };
  const enterSpec = (e: EnterSpec | undefined, where: string) => {
    if (e === undefined) return;
    strings(e.skills, `${where}.skills`);
    strings(e.rules, `${where}.rules`);
  };
  const evidenceList = (list: unknown, where: string): EvidenceSpec[] => {
    if (list === undefined) return [];
    if (!Array.isArray(list)) {
      errors.push(`${where}.evidence must be a list`);
      return [];
    }
    for (const spec of list as EvidenceSpec[]) {
      if (!isObject(spec) || typeof spec.key !== 'string' || !spec.key) errors.push(`${where}: evidence needs a key`);
      else if (!KINDS.includes(spec.kind)) errors.push(`${where}.${spec.key}: kind must be one of ${KINDS.join(', ')}`);
      else if (spec.onFail !== undefined && spec.kind !== 'verdict') errors.push(`${where}.${spec.key}: onFail is for verdicts`);
    }
    return list as EvidenceSpec[];
  };
  const unique = (keys: string[], where: string) => {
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
    if (c !== undefined && !(isObject(c) && (Array.isArray((c as any).anyPath) || typeof (c as any).fact === 'string'))) {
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
  const everyStage: Stage[] = [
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
    const ok = r === 'current-stage' || r === 'all' || (isObject(r) && allStages.has((r as { through: string }).through));
    if (!ok) errors.push(`checkpoints.${name}.require is not valid`);
  }
  return errors;
}

function globToRegExp(glob: string): RegExp {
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

export function conditionHolds(condition: Condition, facts: Facts): boolean {
  if ('anyPath' in condition) {
    const patterns = condition.anyPath.map(globToRegExp);
    return (facts.changedFiles ?? []).some((f) => patterns.some((p) => p.test(f.replace(/\\/g, '/'))));
  }
  return has(facts, condition.fact) && JSON.stringify(facts[condition.fact]) === JSON.stringify(condition.equals);
}

// The unit's stage list: the workflow's stages, then each active trait's additions, in the
// definition's trait order so the result never depends on the order traits switched on.
export function resolveStages(def: Definition, workflow: string, active: string[]): ResolvedStage[] {
  const blank = (s: Stage): ResolvedStage => ({
    id: s.id,
    skills: [...(s.enter?.skills ?? [])],
    rules: [...(s.enter?.rules ?? [])],
    guidance: s.enter?.guidance ? [s.enter.guidance] : [],
    evidence: [...(s.evidence ?? [])],
  });
  const stages = def.workflows[workflow].stages.map(blank);
  const on: Trait[] = Object.entries(def.traits ?? {}).filter(([n]) => active.includes(n)).map(([, t]) => t);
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
