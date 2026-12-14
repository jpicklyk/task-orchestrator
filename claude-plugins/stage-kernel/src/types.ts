// Every shape that crosses the engine boundary. All of it is plain JSON.
// Only erasable TypeScript here and in the rest of src/ (no enum, namespace or parameter properties).

export type EvidenceKind = 'note' | 'command' | 'verdict' | 'approval';

export interface EvidenceSpec {
  key: string;
  kind: EvidenceKind;
  description: string;
  required?: boolean; // default true
  minLength?: number; // note, approval, verdict summary
  maxLength?: number;
  independentOf?: string | string[]; // 'stage' or 'stage/key': whoever submitted there may not submit this
  onFail?: string; // verdict only: stage the unit returns to on a fail
  bindsRevision?: boolean; // goes stale when facts.revision moves
  guidance?: string;
  skill?: string; // method for producing this one item
  owner?: string; // who is expected to submit it; advisory, used to scope a checkpoint
}

export interface EnterSpec {
  skills?: string[];
  rules?: string[];
  guidance?: string;
}

export interface Stage {
  id: string;
  enter?: EnterSpec;
  evidence?: EvidenceSpec[];
}

export type Condition = { anyPath: string[] } | { fact: string; equals: unknown };

export interface AddedStage extends Stage {
  after?: string;
  before?: string;
}

export interface Trait {
  description?: string;
  appliesWhen?: string; // prose, for the agent to judge
  when?: Condition; // data, for the engine to judge
  stages?: Record<string, { enter?: EnterSpec; evidence?: EvidenceSpec[] }>;
  addStages?: AddedStage[];
}

export interface Workflow {
  description?: string; // what kind of work it is for, shown when choosing
  stages: Stage[];
  traits?: string[]; // on by default
}

export interface Checkpoint {
  // 'current-stage': nothing the agent owes up to the stage it is in.
  // { through }: every stage up to and including this one is satisfied.
  require: 'current-stage' | 'all' | { through: string };
}

export interface Definition {
  name: string;
  version: 1;
  enforceSkills?: boolean;
  rules?: Record<string, string>; // optional inline rule text
  workflows: Record<string, Workflow>;
  traits?: Record<string, Trait>;
  checkpoints?: Record<string, Checkpoint>;
}

export interface Facts {
  revision?: string;
  changedFiles?: string[];
  [key: string]: unknown;
}

export interface EvidenceEntry {
  stage: string;
  key: string;
  attempt: number;
  actor: string | null;
  at: string | null;
  revision: string | null;
  data: Record<string, unknown>;
  superseded?: boolean;
}

export interface Unit {
  workflow: string;
  traits: string[];
  facts: Facts;
  current: string | null;
  abandoned: string | null;
  attempts: Record<string, number>;
  loadedSkills: string[];
  entered: string[]; // stages whose entry payload was handed out
  rejected: string[]; // revisions a verdict failed; bound evidence is never taken at these again
  evidence: EvidenceEntry[];
}

export interface State {
  active: string | null;
  units: Record<string, Unit>;
}

export interface EvidenceInput {
  key: string;
  text?: string;
  command?: string;
  exitCode?: number;
  outcome?: 'pass' | 'fail';
  findings?: string[];
}

export interface Operation {
  op: 'enter' | 'submit' | 'loaded' | 'status' | 'check' | 'abandon';
  unit?: string;
  stage?: string;
  workflow?: string;
  traits?: string[];
  facts?: Facts;
  actor?: string;
  at?: string; // the caller's clock; the engine has none
  evidence?: EvidenceInput[];
  skills?: string[];
  checkpoint?: string;
  owner?: string; // check: only what this owner, or nobody in particular, still owes
  reason?: string;
}

export interface Missing {
  unit?: string; // set by a checkpoint, which can span units
  stage: string;
  key: string;
  reason: string;
}

export interface KernelEvent {
  type: string;
  unit: string;
  at: string | null;
  [key: string]: unknown;
}

export interface Response {
  ok: boolean;
  state: State;
  events: KernelEvent[];
  result?: Record<string, unknown>;
  error?: { code: string; message: string; missing?: Missing[] };
}
