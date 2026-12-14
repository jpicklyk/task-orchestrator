// Turns a Task Orchestrator config.yaml into a kernel definition. Run with Node; `yaml` reads the YAML.
//   node tools/from-config.mjs <project folder> <out.json>
// Every config key it does not carry over is reported, so nothing is dropped silently.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { parse, parseDocument } from '../vendor/yaml/dist/index.js';
import '../dist/stage-kernel.js';

const ROLES = ['queue', 'work', 'review'];

// Asked of whoever fills the reviewer's seat. A request, not a gate: the agent judges the size.
const INDEPENDENT_REVIEW = 'Independent review requested: unless the change is small and low-risk, dispatch an agent that '
  + 'did not build it to review and to submit this itself. If you review your own work, say so and why.';

export function convert(
  config,
  readRule,
  skillExists = () => true,
  comments = {},
) {
  // A skill the project does not have could never be loaded, so it is left out and reported.
  const missingSkills = new Set();
  const present = (name) => skillExists(name) || (missingSkills.add(name), false);
  const dropped = new Set();
  const rules = {};
  const unknown = (obj, known, where) => {
    for (const k of Object.keys(obj ?? {})) if (!known.includes(k)) dropped.add(`${where}.${k}`);
  };
  // A seat is a role, and who fills it is the agent's call, so no note demands a different actor unless
  // the project asks for that.
  const strict = config.extensions?.['stage-kernel']?.enforceIndependence === true;
  // Seat name -> the stage and keys of its notes, to translate independent_of.
  const notesOf = {};
  const allNotes = [
    ...Object.values(config.work_item_schemas ?? {}).flatMap((s) => s.notes ?? []),
    ...Object.values(config.traits ?? {}).flatMap((t) => t.notes ?? []),
  ];
  for (const n of allNotes) if (n.seat) (notesOf[n.seat] ??= []).push(`${n.role}/${n.key}`);

  const evidence = (n) => {
    unknown(n, ['key', 'role', 'required', 'description', 'guidance', 'skill', 'maxLength', 'seat', 'purpose', 'independent_of', 'satisfied_by'], 'note');
    // Satisfied by a decision in Task Orchestrator, never by writing it: only the user can give it here.
    const approval = n.satisfied_by !== undefined;
    const review = n.purpose === 'findings-register';
    if (n.purpose && !review) dropped.add(`note.purpose: ${n.purpose}`);
    const independent = [...new Set((strict ? n.independent_of ?? [] : []).flatMap((seat) => notesOf[seat] ?? []))];
    return {
      key: n.key,
      // The findings register is the one note with a verdict, so it gets the pass or fail loop.
      kind: approval ? 'approval' : review ? 'verdict' : 'note',
      description: n.description ?? n.key,
      required: n.required === true,
      ...(n.maxLength ? { maxLength: n.maxLength } : {}),
      ...(review || n.guidance ? { guidance: [review ? INDEPENDENT_REVIEW : null, n.guidance].filter(Boolean).join(' ') } : {}),
      ...(n.skill && present(n.skill) ? { skill: n.skill } : {}),
      ...(n.seat ? { owner: n.seat } : {}),
      ...(review ? { onFail: 'work', bindsRevision: true, ...(strict ? { independentOf: ['work', ...independent] } : {}) }
        : independent.length ? { independentOf: independent } : {}),
    };
  };

  const enterFor = (seats, role) => {
    const here = seats.filter((s) => s.phase === role);
    for (const s of here) unknown(s, ['name', 'phase', 'skills', 'rules'], 'seat');
    const skills = [...new Set(here.flatMap((s) => s.skills ?? []))].filter(present);
    const names = [...new Set(here.flatMap((s) => s.rules ?? []))];
    for (const name of names) {
      const text = readRule(name);
      if (text === undefined) dropped.add(`rule text not found: ${name}`);
      else rules[name] = text;
    }
    return { ...(skills.length ? { skills } : {}), ...(names.length ? { rules: names } : {}) };
  };

  unknown(config, ['work_item_schemas', 'traits', 'note_limits', 'extensions'], 'config');
  for (const k of Object.keys(config.extensions ?? {})) if (k !== 'stage-kernel') dropped.add(`config.extensions.${k}`);
  const settings = config.extensions?.['stage-kernel'] ?? {};
  unknown(settings, ['enforceSkills', 'enforceIndependence', 'types'], 'config.extensions.stage-kernel');
  const workflows = {};
  for (const [type, schema] of Object.entries(config.work_item_schemas ?? {})) {
    unknown(schema, ['default_traits', 'seats', 'notes'], 'type');
    // What the type is for, so the agent can choose: said outright, or the comment written on it.
    const description = settings.types?.[type] ?? comments[type];
    workflows[type] = {
      ...(description ? { description } : {}),
      ...(schema.default_traits ? { traits: schema.default_traits } : {}),
      stages: ROLES.map((role) => ({
        id: role,
        enter: enterFor(schema.seats ?? [], role),
        evidence: (schema.notes ?? []).filter((n) => n.role === role).map(evidence),
      })),
    };
  }

  const traits = {};
  for (const [name, trait] of Object.entries(config.traits ?? {})) {
    unknown(trait, ['description', 'applies_when', 'seats', 'notes'], 'trait');
    const stages = {};
    for (const role of ROLES) {
      const enter = enterFor(trait.seats ?? [], role);
      const items = (trait.notes ?? []).filter((n) => n.role === role).map(evidence);
      if (Object.keys(enter).length || items.length) stages[role] = { enter, evidence: items };
    }
    // With no stage effect there is nothing for the kernel to do when it is switched on.
    if (Object.keys(stages).length === 0) {
      dropped.add(`trait (dispatch only): ${name}`);
      continue;
    }
    traits[name] = {
      ...(trait.description ? { description: trait.description } : {}),
      ...(trait.applies_when ? { appliesWhen: trait.applies_when } : {}),
      stages,
    };
  }

  const definition = {
    name: config.project?.name ?? 'converted',
    // Marks the file as ours to overwrite; a hand-written definition has no such key.
    generatedFrom: '.taskorchestrator/config.yaml',
    version: 1,
    ...(settings.enforceSkills === true ? { enforceSkills: true } : {}),
    ...(missingSkills.size ? { missingSkills: [...missingSkills].sort() } : {}),
    rules,
    workflows,
    traits,
    checkpoints: { 'before-finish': { require: 'all' }, 'before-merge': { require: 'all' } },
  };
  for (const name of missingSkills) dropped.add(`skill not found: ${name}`);
  return { definition, dropped: [...dropped].sort() };
}

// The comment written above a type's name, or above one of its own keys.
export function typeComments(text) {
  const out = {};
  for (const pair of parseDocument(text).get('work_item_schemas', true)?.items ?? []) {
    const said = [pair.key.commentBefore, pair.value?.commentBefore, ...(pair.value?.items ?? []).map((inner) => inner.key?.commentBefore)]
      .filter(Boolean).join('\n').replace(/\s*\n\s*/g, ' ').trim();
    if (said) out[pair.key.value] = said;
  }
  return out;
}

export function convertProject(project, settings) {
  const text = readFileSync(join(project, '.taskorchestrator', 'config.yaml'), 'utf8');
  const config = parse(text);
  const readRule = (name) => {
    const path = join(project, '.taskorchestrator', 'rules', `${name}.md`);
    return existsSync(path) ? readFileSync(path, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').replace(/\r\n/g, '\n').trim() : undefined;
  };
  if (settings) config.extensions = { ...config.extensions, 'stage-kernel': { ...config.extensions?.['stage-kernel'], ...settings } };
  return convert(config, readRule, skillFinder(project), typeComments(text));
}

// Built into Claude Code, so there is no folder to find.
const BUILT_IN = ['code-review', 'init', 'review', 'security-review', 'simplify'];

// A plugin's skill (plugin:name) cannot be checked from here, so it is taken as present.
export function skillFinder(project, home = homedir()) {
  return (name) => name.includes(':') || BUILT_IN.includes(name) ||
    [project, home].some((dir) => existsSync(join(dir, '.claude', 'skills', name, 'SKILL.md')));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [project, out] = process.argv.slice(2);
  if (!project || !out) {
    console.error('usage: node tools/from-config.mjs <project folder> <out.json>');
    process.exit(2);
  }
  const { definition, dropped } = convertProject(project);
  const errors = globalThis.StageKernel.validateDefinition(definition);
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
  writeFileSync(out, JSON.stringify(definition, null, 2) + '\n');
  console.log(`wrote ${out}\nworkflows: ${Object.keys(definition.workflows).join(', ')}\nnot carried over:\n  ${dropped.join('\n  ')}`);
}
