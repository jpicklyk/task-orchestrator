#!/usr/bin/env node
// PostToolUse:ExitPlanMode — stashes the just-approved plan as a plan document (docs_write upsert,
// kind plan) over the REST API,
// so post-plan-workflow can materialize items from a stored docRef instead of the model re-typing
// the plan body into note text.
//
// Fail-open by design: ANY error, missing env, non-2xx response, or unreachable API results in exit 0
// - it must never block ExitPlanMode or the plan-approval flow. A session with no project config stays
// silent, and so does a knowledge session (lib/session-profile.mjs), which sends no request; in a
// project session a no-op emits one 'plan not stashed' context line saying why.
//
// Requires (all optional — absent = no-op):
//   TASK_ORCHESTRATOR_API_URL    base URL of the REST API, e.g. http://localhost:3001 (no URL = "no REST
//                                API configured": a silent no-op)
//   TASK_ORCHESTRATOR_API_TOKEN  bearer token with the write-docs capability, scoped to this root.
//                                Optional: an unauthenticated server (API_AUTH_MODE=none +
//                                API_ALLOW_UNAUTHENTICATED=true) needs no token at all — when
//                                absent, requests are sent with no Authorization header.

import { readFileSync } from 'fs';
import { randomBytes } from 'crypto';
import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { locateConfig } from './config-locator.mjs';
import { readHookInput } from './lib/stdin.mjs';
import { emitContext } from './lib/emit.mjs';
import { callOp } from './lib/api-client.mjs';
import { isKnowledgeSession } from './lib/session-profile.mjs';

const MAX_SLUG_LENGTH = 64;
const SUFFIX_LENGTH = 6;

/**
 * Derives a URL-safe slug from the plan's first H1 heading (a timestamp slug without one) and appends `-` plus a
 * random hex suffix, so two plans with the same heading, or approved in the same minute, never share a slug. The
 * whole slug stays within MAX_SLUG_LENGTH.
 */
function deriveSlug(planText) {
  return `${deriveBaseSlug(planText)}-${randomBytes(SUFFIX_LENGTH / 2).toString('hex')}`;
}

function deriveBaseSlug(planText) {
  const headingMatch = planText.match(/^#\s+(.+)$/m);
  if (headingMatch) {
    const slug = headingMatch[1]
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, MAX_SLUG_LENGTH - SUFFIX_LENGTH - 1)
      .replace(/-+$/g, '');
    if (slug) return slug;
  }
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp =
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
  return `plan-${stamp}`;
}

function emit(line) {
  emitContext('PostToolUse', line);
}

/** Reads a plan file the hook input points at; null when the path is unusable, missing or empty. */
function readPlanFile(path) {
  try {
    if (typeof path !== 'string' || path.trim() === '') return null;
    const text = readFileSync(path, 'utf8');
    return text.trim() === '' ? null : text;
  } catch {
    return null;
  }
}

/**
 * The approved plan text: tool_input.plan, else tool_response.plan, else the file at
 * tool_input.planFilePath, else the file at tool_response.filePath. Null when none carries text.
 */
function findPlanText(hookInput) {
  const input = hookInput?.tool_input;
  const response = hookInput?.tool_response;
  for (const candidate of [input?.plan, response?.plan]) {
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate;
  }
  return readPlanFile(input?.planFilePath) ?? readPlanFile(response?.filePath);
}

function notStashed(why) {
  emit(`Task Orchestrator: plan not stashed (${why}). Materialize from the plan text in this conversation.`);
}

async function main() {
  if (typeof fetch !== 'function') return; // node < 18 — no global fetch; nothing we can do, stay silent

  const hookInput = readHookInput();
  if (!hookInput) return;

  const loc = locateConfig();
  if (isKnowledgeSession({ configText: loc?.text })) return; // knowledge session: no plan document
  if (loc.scope !== 'project') return; // user scope or no config → silent
  const rootId = loc.rootId;
  if (!rootId) return; // not project-scoped → no root to stash under

  // From here a project root is known, so a no-op says why in one context line (never blocks).
  const planText = findPlanText(hookInput);
  if (planText === null) return notStashed('no plan text or readable plan file in the hook input');

  const slug = deriveSlug(planText);

  // One create-only upsert (expectedVersion 0: it never overwrites a document that already holds the slug; the
  // random suffix makes that a collision only by chance, and a collision reports 'write failed' like any other
  // failure). callOp resolves null when no REST API is configured (stdio/local setups) and never rejects.
  try {
    const res = await callOp('docs_write', {
      ops: [{ op: 'upsert', rootId, kind: 'plan', slug, body: planText, expectedVersion: 0 }],
    });
    if (res === null) return notStashed('no REST API URL configured');
    const first = res.results && res.results[0];
    if (first && first.ok === true) {
      emit(
        `Task Orchestrator: plan stashed as plan document '${slug}' (root ${rootId}). ` +
          `Prefer referencing this docRef during materialization instead of re-authoring note bodies.`,
      );
      return;
    }
    const code = (first && first.error && first.error.code) || (res.error && res.error.code) || (res.httpStatus ? `http ${res.httpStatus}` : 'unknown');
    notStashed(`write failed: ${String(code).replace(/[^A-Za-z0-9 _.-]/g, '').slice(0, 40)}`);
  } catch {
    // fail-open: never block plan approval.
  }
}

// Only auto-run when invoked directly as a hook (`node plan-capture.mjs`), not when imported
// (e.g. by a test) — importing must never
// trigger a synchronous stdin read as a side effect.
// Fail-open: swallow every error so the hook always exits 0 and never blocks ExitPlanMode.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {});
}
