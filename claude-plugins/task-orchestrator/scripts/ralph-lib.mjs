// ralph-lib.mjs - pure helpers extracted from ralph-loop.mjs for unit testing.
//
// ralph-loop.mjs runs its CLI parsing and main loop at module top level (including a
// top-level `await` and `process.exit` calls), so it isn't importable by tests. These are
// the pure, side-effect-free pieces factored out so they can be exercised in isolation:
// claude's JSON envelope parsing, the RALPH_OUTCOME marker scan, the resume-continuation
// decision, and the 4.0 run plumbing (run open op, selection over items_read next, the
// per-loop skip list, the outcome table shared by the three prompt sources, seat-outcome and
// loop-effect mapping, token redaction).
//
// Stdlib-only. Node 18+.

import path from "node:path";
import { statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ERROR_KINDS } from "../hooks/lib/tool-names.mjs";
import { escalate } from "./lib/dispatch-policy.mjs";
import { projectForClass } from "./lib/dispatch-overlay.mjs";
import { extractLastBalancedJson, scanBalancedObject } from "./lib/balanced-json.mjs";

/**
 * Absolute path to the iteration system prompt appended to every iteration via
 * `--append-system-prompt-file`. Resolved from this module's own location so it
 * works from the plugin cache as well as the source tree.
 */
export const ITERATION_SYSTEM_PROMPT_PATH = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../skills/ralph/iteration-system-prompt.md",
);

/**
 * The model and effort one iteration runs at. Both default to the dispatch policy's
 * `implementation` class; a retry of the seat (the assign result's `attempt` > 1) runs one effort
 * level higher per earlier attempt, capped at the policy's escalation ceiling. An explicit
 * `--model` / `--effort` flag wins as given and is never escalated.
 */
export function iterationDispatch({ model, effort, attempt } = {}, policy = { forClass: projectForClass, escalate }) {
    const base = policy.forClass("implementation");
    const cycle = Number.isInteger(attempt) && attempt > 1 ? attempt - 1 : 0;
    return {
        model: model || base.model,
        effort: effort || policy.escalate(base.effort, cycle),
    };
}

/** `--effort <level>` when the iteration cfg names one, else nothing. */
function effortArgs(cfg) {
    return cfg && cfg.effort ? ["--effort", cfg.effort] : [];
}

/**
 * Settings JSON shared by the initial and resume spawns. Pins the output style
 * to `default` so a user's own configured style never leaks into an iteration.
 */
const ITERATION_SETTINGS = JSON.stringify({ outputStyle: "default" });

/**
 * Build the argv for the initial iteration spawn. The prompt is the last element.
 */
export function buildIterationArgs({
    worktreeName,
    cfg,
    prompt,
    systemPromptPath = ITERATION_SYSTEM_PROMPT_PATH,
}) {
    return [
        "-p",
        `--worktree=${worktreeName}`,
        "--append-system-prompt-file",
        systemPromptPath,
        "--settings",
        ITERATION_SETTINGS,
        // Ralph runs autonomously; in -p mode there's no interactive prompt for MCP/tool
        // permissions, so unpermitted tools auto-deny and the iteration aborts. Bypass
        // permission prompts so the iteration agent can complete its work. Risk surface is
        // bounded by: the worktree boundary (file edits stay inside), the MCP server's own
        // ACL, the --max-budget-usd cap, and the schema-driven scope of the iteration.
        "--permission-mode",
        "bypassPermissions",
        "--max-budget-usd",
        String(cfg.budget),
        "--output-format",
        "json",
        "--model",
        cfg.model,
        ...effortArgs(cfg),
        prompt,
    ];
}

/**
 * Parse claude's stdout (--output-format json) into the result envelope.
 * Tries a direct parse first (handles both compact and pretty-printed JSON),
 * then falls back to extracting the last balanced top-level object - which
 * tolerates streamed log lines preceding the JSON envelope.
 */
export function parseClaudeJson(stdout) {
    const trimmed = stdout.trim();
    if (!trimmed) return {};
    try {
        return JSON.parse(trimmed);
    } catch {
        // fall through
    }
    const lastObj = extractLastBalancedJson(trimmed);
    if (lastObj) {
        try {
            return JSON.parse(lastObj);
        } catch {
            // fall through
        }
    }
    return {};
}

/**
 * Locate the `RALPH_OUTCOME:` marker in `text` and return the JSON substring
 * that follows. Uses balanced-brace scanning so the JSON body may contain
 * newlines, nested objects, or escaped quotes - all of which broke the
 * original single-line regex. Returns null if no valid marker is found.
 *
 * Uses lastIndexOf so a stray "RALPH_OUTCOME:" appearing earlier in the
 * agent's reasoning text doesn't shadow the real final-message marker.
 */
export function extractOutcomeMarker(text) {
    const markerIdx = text.lastIndexOf("RALPH_OUTCOME:");
    if (markerIdx === -1) return null;
    const startBrace = text.indexOf("{", markerIdx);
    if (startBrace === -1) return null;
    const closeIdx = scanBalancedObject(text, startBrace);
    if (closeIdx < 0) return null;
    return text.slice(startBrace, closeIdx + 1);
}

/**
 * Parse the iteration agent's outcome from an already-parsed claude result
 * envelope (see `parseClaudeJson`). Expected: a `RALPH_OUTCOME: {...}` marker
 * in the agent's final message (`envelope.result`). Falls back to inferring
 * outcome from claude's exit code / stop_reason when no marker is found, or
 * when the marker's JSON body fails to parse - a malformed marker counts as
 * absent, not as an error result.
 *
 * Returns `{ outcome, markerFound }`. Callers decide resume-continuation
 * eligibility on `markerFound` alone, never on `outcome.status` - an
 * agent-emitted `RALPH_OUTCOME {"status":"error"}` HAS a marker and must not
 * be continued, while a marker-less clean exit is what's continuation-eligible.
 */
export function parseOutcome(envelope, exitCode) {
    const finalText = envelope?.result || "";
    const markerJson = extractOutcomeMarker(finalText);
    if (markerJson) {
        try {
            return { outcome: JSON.parse(markerJson), markerFound: true };
        } catch {
            // Malformed marker JSON counts as absent - fall through to inference.
        }
    }

    // Inference fallback - claude exit code or stop_reason gives us a hint.
    if (exitCode === 0) {
        // No marker but a clean process exit - this is the case ralph-loop.mjs's
        // continuation loop resumes (see decideContinuation). If no continuation
        // is available or all continuations are exhausted, this stands as the
        // final outcome.
        return {
            outcome: {
                status: "error",
                reason: "iteration agent exited cleanly without RALPH_OUTCOME marker",
            },
            markerFound: false,
        };
    }
    if (envelope?.stop_reason === "max_budget") {
        return {
            outcome: { status: "error", reason: "iteration hit --max-budget-usd cap" },
            markerFound: false,
        };
    }
    return {
        outcome: {
            status: "error",
            reason: `iteration failed (exit ${exitCode}, stop_reason: ${envelope?.stop_reason || "unknown"})`,
        },
        markerFound: false,
    };
}

/**
 * Track cumulative iteration spend across resumes. A resumed run's
 * `total_cost_usd` reports the WHOLE conversation total (earlier runs
 * included, per claude's headless-mode JSON output), so spend is the latest
 * reported total, not a sum across runs - summing would double-count.
 * Guards against a stray lower reading and a missing/non-numeric field by
 * taking `max(prev, latest)`, treating a missing or non-numeric latest value
 * as absent (spend stays unchanged).
 */
export function updateSpend(prevSpent, envelope) {
    const latest = envelope?.total_cost_usd;
    if (typeof latest !== "number" || Number.isNaN(latest)) return prevSpent;
    return Math.max(prevSpent, latest);
}

/**
 * USD floor below which a resume continuation is not attempted, even if the
 * continuation-count budget would otherwise allow one - resuming for pennies
 * of headroom isn't worth the process spin-up.
 */
export const MIN_CONTINUATION_BUDGET_USD = 0.25;

/**
 * Decide whether a marker-less clean exit should be resumed with
 * `claude -p --resume <session_id>`.
 *
 * Keys ONLY on marker absence (`markerFound`) - never on `outcome.status`.
 * An agent that emits `RALPH_OUTCOME {"status":"error"}` has a marker and
 * must not be continued; only a clean exit with no marker at all is
 * continuation-eligible, regardless of what fallback status `parseOutcome`
 * inferred for it.
 */
export function decideContinuation({
    exitCode,
    markerFound,
    sessionId,
    continuationsUsed,
    maxContinuations,
    budget,
    spentUsd,
}) {
    const remainingUsd = budget - spentUsd;

    if (markerFound) {
        return { continue: false, remainingUsd, reason: null };
    }
    if (exitCode !== 0) {
        return { continue: false, remainingUsd, reason: "non-zero exit" };
    }
    if (!sessionId) {
        return { continue: false, remainingUsd, reason: "no session_id in envelope" };
    }
    if (continuationsUsed >= maxContinuations) {
        return {
            continue: false,
            remainingUsd,
            reason: `continuation budget exhausted (${maxContinuations} continuation(s))`,
        };
    }
    if (remainingUsd < MIN_CONTINUATION_BUDGET_USD) {
        return {
            continue: false,
            remainingUsd,
            reason: `remaining budget ($${remainingUsd.toFixed(2)}) below the $${MIN_CONTINUATION_BUDGET_USD.toFixed(2)} continuation floor`,
        };
    }
    return { continue: true, remainingUsd, reason: null };
}

/**
 * Build the argv for a resume continuation: same `--append-system-prompt-file` /
 * `--settings` / `--model` / `--effort` / `--output-format` / `--permission-mode` as the initial
 * iteration spawn (the system prompt is passed again because it is unverified whether
 * a resumed session retains it),
 * `--resume <sessionId>` in place of `--worktree=<name>` - a resume must
 * NEVER pass `--worktree`, which would create a new worktree instead of
 * continuing in the existing one - and `--max-budget-usd` set to the
 * REMAINING budget (the flag counts only new spend on a resumed run; see
 * `updateSpend`). The follow-up message is the last argument, matching the
 * initial iteration's prompt-last convention.
 */
export function buildResumeArgs({
    sessionId,
    cfg,
    remainingBudget,
    message,
    systemPromptPath = ITERATION_SYSTEM_PROMPT_PATH,
}) {
    return [
        "-p",
        "--resume",
        sessionId,
        "--append-system-prompt-file",
        systemPromptPath,
        "--settings",
        ITERATION_SETTINGS,
        "--permission-mode",
        "bypassPermissions",
        "--max-budget-usd",
        String(remainingBudget),
        "--output-format",
        "json",
        "--model",
        cfg.model,
        ...effortArgs(cfg),
        message,
    ];
}

/** Fallback backoff (ms) when `retryAfterMs` is absent or not a usable number. */
export const DEFAULT_IDLE_BACKOFF_MS = 30_000;

/** Floor clamp for the backoff wait - never sleep for less than this. */
export const MIN_IDLE_BACKOFF_MS = 1_000;

/** Ceiling clamp for the backoff wait - never sleep for longer than this. */
export const MAX_IDLE_BACKOFF_MS = 300_000;

/**
 * Decide how the drain loop should react to an idle selection (an empty `items_read next` page
 * with a reason, or every candidate skip-listed): sleep and retry, or give up after too many
 * consecutive idles.
 *
 * `retryAfterMs` comes from the selection decision and is clamped to
 * `[MIN_IDLE_BACKOFF_MS, MAX_IDLE_BACKOFF_MS]`; a missing, non-numeric, non-finite (`NaN`/`+/-Infinity`),
 * or negative value falls back to `DEFAULT_IDLE_BACKOFF_MS` before clamping. `idleBudget` is the
 * `--idle-budget` count of consecutive idles the loop tolerates before exiting - reaching it
 * (`consecutiveIdle >= idleBudget`, checked BEFORE computing a wait) exits immediately with
 * `waitMs: 0`, including on the very first idle when `idleBudget` is 0.
 */
export function decideIdleBackoff({ retryAfterMs, consecutiveIdle, idleBudget }) {
    if (consecutiveIdle >= idleBudget) {
        return { exit: true, waitMs: 0 };
    }

    let waitMs = retryAfterMs;
    if (typeof waitMs !== "number" || !Number.isFinite(waitMs) || waitMs < 0) {
        waitMs = DEFAULT_IDLE_BACKOFF_MS;
    }
    waitMs = Math.min(MAX_IDLE_BACKOFF_MS, Math.max(MIN_IDLE_BACKOFF_MS, waitMs));

    return { exit: false, waitMs };
}

/**
 * Sentinel env var recognized by hooks/execution-mode.mjs's `isHeadlessIteration` to distinguish
 * a headless ralph iteration from an interactive session. No documented Claude Code hook-input
 * field distinguishes `claude -p`, hence this explicit signal.
 */
export const HEADLESS_ITERATION_MODE = 'headless-iteration';

/**
 * Env var naming the FILE that holds the iteration's seat token. The token value itself never
 * enters the env, argv, prompt text or any console line: only this path does.
 */
export const SEAT_TOKEN_FILE_ENV = "TASK_ORCHESTRATOR_SEAT_TOKEN_FILE";

/**
 * Builds the env object passed to every `claude -p` iteration spawn (initial and resume):
 * `base` plus `TASK_ORCHESTRATOR_MODE=headless-iteration`, plus `TASK_ORCHESTRATOR_SEAT_TOKEN_FILE`
 * when `seatTokenFile` is a non-empty string (the PATH of the token file, never the token). Never
 * mutates `base`; returns a new object so the caller's own env reference (typically `process.env`)
 * is left untouched. A `TASK_ORCHESTRATOR_SEAT_TOKEN_FILE` inherited from `base` is dropped when no
 * file is given, so a stale path never leaks into an iteration.
 */
export function buildIterationEnv(base, { seatTokenFile } = {}) {
    const env = { ...base, TASK_ORCHESTRATOR_MODE: HEADLESS_ITERATION_MODE };
    delete env[SEAT_TOKEN_FILE_ENV];
    if (typeof seatTokenFile === "string" && seatTokenFile) env[SEAT_TOKEN_FILE_ENV] = seatTokenFile;
    return env;
}

// ---------------------------------------------------------------------------
// 4.0 run plumbing: one run per loop, one work seat per iteration.
// ---------------------------------------------------------------------------

/** Default `--iteration-timeout`, in seconds (45 minutes). */
export const DEFAULT_ITERATION_TIMEOUT_SECONDS = 2700;

/** Grace between SIGTERM and SIGKILL for a timed-out or interrupted iteration child. */
export const KILL_GRACE_MS = 10_000;

/** Arguments of the Windows `taskkill` that ends a process and every process it started. */
export function taskkillArgs(pid) {
    return ["/pid", String(pid), "/T", "/F"];
}

function runTaskkill(pid) {
    const r = spawnSync("taskkill", taskkillArgs(pid), { stdio: "ignore", windowsHide: true, timeout: 5000 });
    return r.status === 0;
}

/**
 * Stop an iteration child. On win32 a signal does not end the child's own children, so the whole
 * tree is killed with `taskkill /T /F` ("tree": nothing is left to escalate); on POSIX, or when
 * taskkill fails, the signal goes to the child ("signal"). `platform` and `taskkill` are the test seams.
 */
export function killChild(child, signal, { platform = process.platform, taskkill = runTaskkill } = {}) {
    if (platform === "win32" && Number.isInteger(child.pid) && taskkill(child.pid)) return "tree";
    child.kill(signal);
    return "signal";
}

/**
 * Stop an iteration child: kill it now, and when that was only a signal, follow with SIGKILL once the
 * grace passes if it is still running. A tree kill (win32) is final, so no timer is set.
 * `kill` and `setTimer` are the test seams.
 */
export function stopChild(child, { kill = killChild, setTimer = setTimeout } = {}) {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    let how = "signal";
    try {
        how = kill(child, "SIGTERM");
    } catch {
        // best effort
    }
    if (how === "tree") return;
    const t = setTimer(() => {
        if (child.exitCode === null && child.signalCode === null) {
            try {
                kill(child, "SIGKILL");
            } catch {
                // best effort
            }
        }
    }, KILL_GRACE_MS);
    t.unref();
}

const WINDOWS_SPAWNABLE = [".exe", ".com"];
const WINDOWS_SHIM = [".cmd", ".bat"];

function isFile(p) {
    try {
        return statSync(p).isFile();
    } catch {
        return false;
    }
}

/**
 * Work out what to spawn for `--claude-bin`: `{ command, args }` (args go before the iteration's own),
 * or `{ error }` when it cannot be started without a shell. POSIX uses the name as given. On win32 a
 * bare name is looked up on PATH with the PATHEXT extensions (a directly spawnable .exe or .com wins
 * over a shim); a .cmd or .bat shim cannot be spawned without a shell, so the npm package's
 * bin/claude.exe next to it is run directly, or for an older install its cli.js under node. A name
 * found nowhere passes through, so the spawn error reports it. Quotes around a PATH entry are dropped.
 * `platform`, `env`, `exists` and `nodePath` are the test seams.
 */
export function resolveClaudeCommand(bin, { platform = process.platform, env = process.env, exists = isFile, nodePath = process.execPath } = {}) {
    if (platform !== "win32") return { command: bin, args: [] };
    const p = path.win32;
    const key = Object.keys(env).find((k) => k.toLowerCase() === "path");
    const extKey = Object.keys(env).find((k) => k.toLowerCase() === "pathext");
    const pathExt = String(extKey ? env[extKey] : "").split(";").map((e) => e.trim().toLowerCase()).filter(Boolean);
    const exts = [...new Set([...(pathExt.length ? pathExt : [".com", ".exe", ".bat", ".cmd"]), ...WINDOWS_SPAWNABLE, ...WINDOWS_SHIM])];
    const ordered = [...exts.filter((e) => WINDOWS_SPAWNABLE.includes(e)), ...exts.filter((e) => !WINDOWS_SPAWNABLE.includes(e))];
    const hasDir = bin.includes("/") || bin.includes(p.sep);
    const dirs = hasDir ? [""] : String(key ? env[key] : "").split(";").map((d) => d.trim().replace(/^"(.*)"$/, "$1")).filter(Boolean);
    const hasExt = exts.includes(p.extname(bin).toLowerCase());
    for (const dir of dirs) {
        const base = hasDir ? bin : p.join(dir, bin);
        for (const ext of hasExt ? [""] : ordered) {
            const found = base + ext;
            if (!exists(found)) continue;
            const kind = p.extname(found).toLowerCase();
            if (!WINDOWS_SHIM.includes(kind)) return { command: found, args: [] };
            const pkg = p.join(p.dirname(found), "node_modules", "@anthropic-ai", "claude-code");
            const packaged = p.join(pkg, "bin", "claude.exe");
            if (exists(packaged)) return { command: packaged, args: [] };
            const cli = p.join(pkg, "cli.js");
            if (exists(cli)) return { command: nodePath, args: [cli] };
            return { error: `${found} is a ${kind} shim, which cannot be started without a shell; pass --claude-bin <path to claude.exe>` };
        }
    }
    return { command: bin, args: [] };
}

/** Wait for an empty `next` page that carries a reason (matches exist, none ready yet). */
export const NEXT_EMPTY_WAIT_MS = 30_000;

/** The seat ralph assigns per iteration. */
export const RALPH_SEAT = "implementer";

/**
 * ralphSeatOf(schemaData) -> the seat ralph assigns for an item: the first served seat whose phase is work and
 * that enters, else the first work-phase seat, else RALPH_SEAT (no seats, or an unreadable schema answer).
 * schemaData is the data of an items_read schema answer.
 */
export function ralphSeatOf(schemaData) {
    const seats = schemaData && typeof schemaData === "object" && Array.isArray(schemaData.seats) ? schemaData.seats : [];
    const work = seats.filter((s) => s && typeof s === "object" && s.phase === "work" && typeof s.name === "string" && s.name !== "");
    const entering = work.find((s) => s.enters === true);
    if (entering) return entering.name;
    return work.length > 0 ? work[0].name : RALPH_SEAT;
}

/** Placeholder written over every known token value in streamed child output and records. */
export const REDACTED_TOKEN = "[redacted-token]";

/** Filter keys `--filter` accepts. */
export const FILTER_KEYS = Object.freeze(["tag", "type", "priority", "parentId", "ancestorId"]);

/**
 * Parse a `--filter` expression ("tag=bug-fix priority=high ancestorId=ce064d2c") into
 * `{filter: {tags?, type?, priority?, parentId?, ancestorId?}, errors: string[]}`. `tag` may repeat
 * and may hold a comma-separated list; every other key takes its last value. Terms without `=`,
 * empty values and unknown keys are reported in `errors` (the caller exits 64).
 */
export function parseFilter(expr) {
    const filter = {};
    const errors = [];
    const parts = String(expr ?? "").trim().split(/\s+/).filter(Boolean);
    for (const part of parts) {
        const eq = part.indexOf("=");
        if (eq <= 0) {
            errors.push(`filter term "${part}" is not key=value`);
            continue;
        }
        const key = part.slice(0, eq);
        const value = part.slice(eq + 1);
        if (!FILTER_KEYS.includes(key)) {
            errors.push(`unknown filter key "${key}" (keys: ${FILTER_KEYS.join(", ")})`);
            continue;
        }
        if (!value) {
            errors.push(`filter key "${key}" has an empty value`);
            continue;
        }
        if (key === "tag") {
            const tags = value.split(",").map((t) => t.trim()).filter(Boolean);
            filter.tags = [...new Set([...(filter.tags || []), ...tags])];
        } else {
            filter[key] = value;
        }
    }
    return { filter, errors };
}

/**
 * The `items_read next` request body for one selection. Ranks oldest first in the queue, scoped to
 * `filter.ancestorId` else `rootId`. `limit` is `skipCount + 1` (capped at 200) so one candidate
 * past every skip-listed item is always on the page; with a fixed member set (`--items`) the page
 * is the maximum 200 so members ranked behind non-members still show up for the client-side filter.
 */
export function buildNextQuery({ filter = {}, rootId, skipCount = 0, members = null }) {
    const q = { select: "next", role: "queue", orderBy: "oldest" };
    const ancestorId = filter.ancestorId || rootId;
    if (ancestorId) q.ancestorId = ancestorId;
    if (Array.isArray(filter.tags) && filter.tags.length) q.tags = [...filter.tags];
    if (filter.type) q.type = filter.type;
    if (filter.priority) q.priority = filter.priority;
    if (filter.parentId) q.parentId = filter.parentId;
    q.limit = members ? 200 : Math.min(200, Math.max(0, skipCount) + 1);
    return q;
}

/**
 * The `runs_write` `open` op. `items` is sent only when a non-empty member list is given (`--items`);
 * otherwise the run opens empty and each picked item is added with `update addItems`. `budget` is
 * sent only when `maxAttempts` (-> attemptsPerSeat) is a finite number; `maxActiveSeats` is never
 * sent and there is no default cap. `hints` values are strings: `{tool: 'ralph', filter, pid}`.
 */
export function buildRunOpenOp({ rootId, items, label, title, filter, pid, maxAttempts }) {
    const op = { op: "open", rootId };
    if (Array.isArray(items) && items.length) op.items = [...items];
    if (label) op.label = String(label).slice(0, 64);
    if (title) op.title = String(title).slice(0, 200);
    op.hints = { tool: "ralph", filter: filter ? String(filter) : "any", pid: String(pid ?? "") };
    const budget = {};
    if (typeof maxAttempts === "number" && Number.isFinite(maxAttempts)) budget.attemptsPerSeat = maxAttempts;
    if (Object.keys(budget).length) op.budget = budget;
    return op;
}

/** Codes that skip the item instead of backing the loop off. */
export const TRANSIENT_SKIP_CODES = Object.freeze(["claim_held", "resource_unavailable"]);

/**
 * Add (or replace) a skip row `{itemId, code, until}` and return a NEW list; `list` is not mutated.
 * `itemId` is lowercased. A code whose catalog kind (`ERROR_KINDS[code]`) is `transient` or
 * `shedding` (`claim_held`, `resource_unavailable`, `unavailable`, `internal`, `run_at_capacity`)
 * skips until `now + retryAfterMs`, where a missing, non-numeric, non-finite or negative
 * `retryAfterMs` falls back to `DEFAULT_IDLE_BACKOFF_MS` (30000). Every other code
 * (`invalid_transition`, `not_found`, `duplicate`, unknown codes, ...) is permanent for the loop:
 * `until = Infinity`.
 */
export function addSkip(list, { itemId, code, retryAfterMs, now }) {
    const id = String(itemId).toLowerCase();
    let until = Infinity;
    const kind = ERROR_KINDS[code];
    if (kind === "transient" || kind === "shedding") {
        const ms = typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs) && retryAfterMs >= 0
            ? retryAfterMs
            : DEFAULT_IDLE_BACKOFF_MS;
        until = now + ms;
    }
    return [...(list || []).filter((r) => r.itemId !== id), { itemId: id, code, until }];
}

/**
 * True when a driver call's error should back the loop off and repeat the same step instead of
 * skip-listing the item. Code first: a code in `TRANSIENT_SKIP_CODES` skips the item (false). Then
 * kind: `transient` or `shedding` (`unavailable`, `internal`, `run_at_capacity`, the api-client's
 * network/timeout `client_error`) backs off (true). Anything else, and a null or empty error, is false.
 */
export function isBackoffError(error) {
    if (!error || typeof error !== "object") return false;
    if (TRANSIENT_SKIP_CODES.includes(error.code)) return false;
    return error.kind === "transient" || error.kind === "shedding";
}

/** True while the item has a skip row whose `until` is strictly later than `now`. */
export function isSkipped(list, itemId, now) {
    const id = String(itemId).toLowerCase();
    return (list || []).some((r) => r.itemId === id && r.until > now);
}

/**
 * True when two item ids name the same item: lowercased, hyphens stripped, equal when one is a
 * prefix of the other (`items_read next` answers 8-hex ids; `--items` and the server also take
 * full UUIDs). An empty id matches nothing.
 */
export function sameItemId(a, b) {
    const x = String(a ?? "").toLowerCase().replace(/-/g, "");
    const y = String(b ?? "").toLowerCase().replace(/-/g, "");
    if (!x || !y) return false;
    return x.startsWith(y) || y.startsWith(x);
}

/** True when `id` matches any id of `ids` (a Set or array) per `sameItemId`. */
export function hasItemId(ids, id) {
    for (const m of ids || []) if (sameItemId(m, id)) return true;
    return false;
}

/**
 * Pure selection over one `items_read next` page. `candidates` are the page's items (each with an
 * `id`), `reason` the page's `reason` (only on an empty page), `members` a Set or array of member
 * ids when the run has a fixed member set (`--items`), else null.
 * - the first candidate that is a member (when `members` is set) and not skipped -> `{pick: item}`
 * - empty page with reason `claim_held`/`dependency_unmet` -> `{idle: true, waitMs: 30000, reason}`
 *   (transient: matches exist, none ready; never "drained")
 * - empty page with no reason -> `{drained: true}`
 * - every member candidate skipped -> `{idle: true, waitMs, reason: 'skipped'}` with `waitMs` the
 *   earliest finite `until - now`, clamped to [1000, 300000]; when every such skip is permanent
 *   there is nothing left to wait for -> `{drained: true}`
 * - candidates present but none is a member -> `{idle: true, waitMs: 30000, reason: 'no-member-ready'}`
 */
export function decideSelection({ candidates, reason, skipList, members = null, now }) {
    const page = Array.isArray(candidates) ? candidates.filter((c) => c && typeof c.id === "string") : [];
    if (page.length === 0) {
        if (reason === "claim_held" || reason === "dependency_unmet") {
            return { idle: true, waitMs: NEXT_EMPTY_WAIT_MS, reason };
        }
        return { drained: true };
    }
    const inRun = members ? page.filter((c) => hasItemId(members, c.id)) : page;
    if (inRun.length === 0) return { idle: true, waitMs: NEXT_EMPTY_WAIT_MS, reason: "no-member-ready" };
    const pick = inRun.find((c) => !isSkipped(skipList, c.id, now));
    if (pick) return { pick };
    let earliest = Infinity;
    for (const c of inRun) {
        const row = (skipList || []).find((r) => r.itemId === c.id.toLowerCase());
        if (row && Number.isFinite(row.until) && row.until < earliest) earliest = row.until;
    }
    if (!Number.isFinite(earliest)) return { drained: true };
    const waitMs = Math.min(MAX_IDLE_BACKOFF_MS, Math.max(MIN_IDLE_BACKOFF_MS, earliest - now));
    return { idle: true, waitMs, reason: "skipped" };
}

/**
 * The one outcome table, rendered into skills/ralph/SKILL.md, iteration-prompt.md and
 * iteration-system-prompt.md by scripts/render-ralph-prompts.mjs. Rows `{code, kind, by, status,
 * action, loop}`:
 * - `code`: an error-catalog code (its `kind` is ERROR_KINDS[code]), a ralph-local code
 *   (`iteration_timeout`, `spawn_error`, kind `local`), or, for the plain RALPH_OUTCOME status rows,
 *   the status itself (kind `outcome`). Each code appears in exactly one row.
 * - `by`: who observes it: `driver` (ralph-loop.mjs, from a REST answer or the child process) or
 *   `iteration` (the agent, reported through the RALPH_OUTCOME `code` field).
 * - `status`: the RALPH_OUTCOME status the row resolves to.
 * - `loop`: `continue` (counts terminal, resets breakers), `gate` (gate-failure breaker), `error`
 *   (error breaker), `skip` (skip-list the item, no breaker change), `backoff` (idle wait, idle
 *   budget), `wait-retry` (wait, then retry the same assign), `drained` (exit, nothing left), `exit`
 *   (end the loop now: end the seat, close the run), `pause-wait` (end the seat, poll the run until it is open again or closed).
 */
export const OUTCOME_TABLE = Object.freeze([
    { code: "ready-to-complete", kind: "outcome", by: "iteration", status: "ready-to-complete", action: "All notes are filled and the work is committed, but the iteration did NOT send the move into terminal. The driver sends the complete transition itself while the claim is still held, then ends the seat done.", loop: "continue" },
    { code: "terminal", kind: "outcome", by: "iteration", status: "terminal", action: "The item already reached terminal per its schema (legacy; prefer ready-to-complete). The driver ends the seat done.", loop: "continue" },
    { code: "gate-blocked", kind: "outcome", by: "iteration", status: "gate-blocked", action: "A required note cannot be filled autonomously. The driver ends the seat abandoned.", loop: "gate" },
    { code: "error", kind: "outcome", by: "iteration", status: "error", action: "Tool error, build failure, or a marker-less exit after every continuation. The driver ends the seat failed.", loop: "error" },
    { code: "skip", kind: "outcome", by: "iteration", status: "skip", action: "The item cannot be worked now; put the catalog code in `code`. The driver ends the seat abandoned and skip-lists the item.", loop: "skip" },
    { code: "idle", kind: "outcome", by: "driver", status: "idle", action: "No item is ready: an empty next page with a reason, or every candidate skip-listed. The driver waits, then selects again.", loop: "backoff" },
    { code: "no-item", kind: "outcome", by: "driver", status: "no-item", action: "An empty next page with no reason: nothing matches the filter. The driver closes the run completed.", loop: "drained" },
    { code: "claim_held", kind: ERROR_KINDS.claim_held, by: "driver", status: "skip", action: "The driver's claim under the seat token found another holder. It ends the seat abandoned and skip-lists the item for retryAfterMs.", loop: "skip" },
    { code: "resource_unavailable", kind: ERROR_KINDS.resource_unavailable, by: "iteration", status: "skip", action: "advance transition into work found a declared resource leased elsewhere. Emit skip with code and retryAfterMs; do not retry, do not release. The driver skip-lists the item for retryAfterMs.", loop: "skip" },
    { code: "dependency_unmet", kind: ERROR_KINDS.dependency_unmet, by: "driver", status: "idle", action: "An empty next page whose reason is dependency_unmet: matches exist but are blocked. The driver waits 30s, then selects again.", loop: "backoff" },
    { code: "invalid_transition", kind: ERROR_KINDS.invalid_transition, by: "driver", status: "skip", action: "The item cannot be claimed or moved from its role (for example already terminal). Skip-listed for the rest of the loop. A `complete` the driver sends from queue or work with `start` allowed means the item still owes its review: `gate-blocked`.", loop: "skip" },
    { code: "duplicate", kind: ERROR_KINDS.duplicate, by: "driver", status: "skip", action: "update addItems found the item in another open run. Skip-listed for the rest of the loop.", loop: "skip" },
    { code: "gate_blocked", kind: ERROR_KINDS.gate_blocked, by: "iteration", status: "gate-blocked", action: "advance transition reported missing required notes the iteration cannot fill. Emit gate-blocked with code.", loop: "gate" },
    { code: "seat_forbidden", kind: ERROR_KINDS.seat_forbidden, by: "iteration", status: "gate-blocked", action: "The item's schema does not let this seat make this move. Emit gate-blocked with code; the run's orchestrator or a human advances it.", loop: "gate" },
    { code: "note_owned_by_other", kind: ERROR_KINDS.note_owned_by_other, by: "iteration", status: "gate-blocked", action: "A note this seat may not write belongs to another seat. Never take it over. Emit gate-blocked with code and the note key in reason; that seat or a human fills it.", loop: "gate" },
    { code: "not_claim_holder", kind: ERROR_KINDS.not_claim_holder, by: "iteration", status: "error", action: "A write was refused because the call does not hold the claim (claim lapsed, or the call went out without the seat token). Emit error with code.", loop: "error" },
    { code: "unauthenticated", kind: ERROR_KINDS.unauthenticated, by: "iteration", status: "error", action: "The seat token was refused: the iteration must reach the server as the same principal as the driver. Emit error with code. On a driver call with the run token the loop exits 2.", loop: "error" },
    { code: "run_paused", kind: ERROR_KINDS.run_paused, by: "driver", status: "error", action: "The run paused (attempt cap or manual). Never retried and never closes the run: the driver ends the seat, then polls the run every 30s until a director or human answers the pause decision (or resumes a manual pause) and the loop continues, or closes the run (exit 0).", loop: "pause-wait" },
    { code: "run_closed", kind: ERROR_KINDS.run_closed, by: "driver", status: "error", action: "The run was closed elsewhere (a closed run's tokens may also answer unauthenticated; the driver probes the run to tell the two apart). The driver ends the seat and exits 0 without closing.", loop: "exit" },
    { code: "run_at_capacity", kind: ERROR_KINDS.run_at_capacity, by: "driver", status: "idle", action: "assign hit the run's maxActiveSeats. The driver waits 30s, then retries the assign, up to 10 times, then ends the loop.", loop: "wait-retry" },
    { code: "unavailable", kind: ERROR_KINDS.unavailable, by: "driver", status: "idle", action: "The server shed load on a driver call. The driver waits retryAfterMs, then tries again.", loop: "backoff" },
    { code: "internal", kind: ERROR_KINDS.internal, by: "driver", status: "idle", action: "A driver call failed inside the server (transient, no retryAfterMs). The driver waits 30s, then repeats the same step.", loop: "backoff" },
    { code: "iteration_timeout", kind: "local", by: "driver", status: "error", action: "The iteration outlived --iteration-timeout: SIGTERM, then SIGKILL after 10s; on Windows its process tree is killed at once. The driver ends the seat failed.", loop: "error" },
    { code: "spawn_error", kind: "local", by: "driver", status: "error", action: "The iteration process could not start (for example --claude-bin missing). The driver ends the seat failed.", loop: "error" },
].map((row) => Object.freeze(row)));

function mdCell(s) {
    return String(s).replace(/\|/g, "\\|");
}

/** The outcome table as markdown with one trailing newline: the exact text between the generated markers. */
export function renderOutcomeTable(rows = OUTCOME_TABLE) {
    const lines = [
        "| Code | Kind | By | Status | Action | Loop |",
        "|---|---|---|---|---|---|",
        ...rows.map((r) => `| \`${r.code}\` | ${r.kind} | ${r.by} | \`${r.status}\` | ${mdCell(r.action)} | ${r.loop} |`),
    ];
    return lines.join("\n") + "\n";
}

/** The `end_seat` outcome for a final RALPH_OUTCOME status: terminal -> done; gate-blocked, skip -> abandoned; error (and anything else) -> failed. */
export function endSeatOutcome(status) {
    if (status === "terminal" || status === "ready-to-complete") return "done";
    if (status === "gate-blocked" || status === "skip") return "abandoned";
    return "failed";
}

/**
 * How a finished iteration's outcome moves the loop. Keys on `outcome.code` first:
 * `run_paused` -> `{effect: 'pause', pauseReason?, decisionId?}` (the run stays open),
 * `run_closed` -> `{effect: 'exit', exitReason: 'run closed...', closeReason: 'completed'}`;
 * `unauthenticated`, `not_claim_holder` -> `{effect: 'error', hint}`. Otherwise on `outcome.status`:
 * ready-to-complete -> `ready-to-complete`, terminal -> `terminal`, gate-blocked -> `gate`, skip -> `{effect: 'skip', skipCode, retryAfterMs}`
 * (skipCode is the outcome's code, else 'skip'), error and any unknown status -> `error`.
 */
export function loopEffect(outcome) {
    const code = outcome && typeof outcome.code === "string" ? outcome.code : null;
    const status = outcome && typeof outcome.status === "string" ? outcome.status : null;
    if (code === "run_paused") {
        return {
            effect: "pause",
            pauseReason: typeof outcome.pauseReason === "string" && outcome.pauseReason ? outcome.pauseReason : undefined,
            decisionId: typeof outcome.decisionId === "string" && outcome.decisionId ? outcome.decisionId : undefined,
        };
    }
    if (code === "run_closed") {
        return { effect: "exit", exitReason: "run closed elsewhere", closeReason: "completed" };
    }
    if (code === "unauthenticated") {
        return {
            effect: "error",
            hint: "the iteration's seat token was refused: its MCP connection must reach the server as the same principal as the driver's REST credential (local mode satisfies this)",
        };
    }
    if (code === "not_claim_holder") {
        return {
            effect: "error",
            hint: "a write was refused as not_claim_holder: every iteration call must carry the seat token from the token file, and --ttl must outlast the iteration",
        };
    }
    switch (status) {
        case "ready-to-complete":
            return { effect: "ready-to-complete" };
        case "terminal":
            return { effect: "terminal" };
        case "gate-blocked":
            return { effect: "gate" };
        case "skip":
            return { effect: "skip", skipCode: code || "skip", retryAfterMs: outcome.retryAfterMs };
        default:
            return { effect: "error" };
    }
}

/**
 * Resolve `--heartbeat-interval` (seconds). `value` undefined -> floor(ttl/2). Returns
 * `{seconds}` or `{error}` when the value is not an integer in [1, ttl - 1].
 */
export function resolveHeartbeatInterval(value, ttl) {
    if (value === undefined || value === null || value === "") return { seconds: Math.max(1, Math.floor(ttl / 2)) };
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n >= ttl) {
        return { error: `--heartbeat-interval must be an integer from 1 to ${ttl - 1} (below --ttl); got: ${value}` };
    }
    return { seconds: n };
}

/** Replace every occurrence of every non-empty known token value in `text` with `[redacted-token]`. */
export function redactTokens(text, tokens) {
    let out = String(text ?? "");
    // Longest first, so a token that is a prefix of another leaves no tail.
    const list = (tokens || []).filter((t) => typeof t === "string" && t.length > 0).sort((x, y) => y.length - x.length);
    for (const t of list) out = out.split(t).join(REDACTED_TOKEN);
    return out;
}

/** Path of the seat token file for one iteration: `<scratchDir>/tokens/<iter>.implementer.token`. */
export function seatTokenFilePath(scratchDir, iterIndex) {
    return path.join(scratchDir, "tokens", `${iterIndex}.${RALPH_SEAT}.token`);
}

/**
 * Normalize one REST answer (hooks/lib/api-client.mjs `callOp`) for a single-element ops call or a
 * select into `{ok: true, value}` or `{ok: false, error: {code, kind, message, retryAfterMs,
 * detail}}`. A null answer (no REST API configured) is `client_error`. A batch whose only element
 * failed (`partial_failure` with `results[0].ok === false`) reports that element's error.
 */
export function firstOpResult(res) {
    if (!res) return { ok: false, error: { code: "client_error", kind: "permanent", message: "no REST API configured", retryAfterMs: null, detail: null } };
    const r0 = Array.isArray(res.results) && res.results.length ? res.results[0] : null;
    if (res.ok) return { ok: true, value: r0 && r0.ok !== false ? r0 : res.data };
    const raw = r0 && r0.ok === false && r0.error ? r0.error : res.error || {};
    const detail = raw.detail && typeof raw.detail === "object" ? raw.detail : null;
    return {
        ok: false,
        error: {
            code: raw.code ?? null,
            kind: raw.kind ?? null,
            message: raw.message ?? null,
            retryAfterMs: raw.retryAfterMs ?? detail?.retryAfterMs ?? null,
            detail,
        },
    };
}

// ---------------------------------------------------------------------------
// Worktree naming / rename / cleanup. Git access is injected as `io.git(args)`, which takes an
// argv array (never a shell string) and resolves `{ stdout }` or rejects with `{ stderr, message }`.
// ralph-loop.mjs supplies a promisified `execFile('git', args)`; tests supply a recording fake.
// ---------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const HEX_ID_RE = /^[0-9a-f]{8,32}$/i;

/**
 * `ralph-<first 8 hex of itemId>-<iter>` only when `itemId` is a UUID or 8-32 hex characters
 * (the form `items_read next` answers); any other value (non-string, model-emitted junk) keeps
 * `tempName`.
 */
export function worktreeNameForOutcome(itemId, iterIndex, tempName) {
    if (typeof itemId !== "string" || !(UUID_RE.test(itemId) || HEX_ID_RE.test(itemId))) return tempName;
    return `ralph-${itemId.slice(0, 8)}-${iterIndex}`;
}

/** Absolute cwd for resuming an iteration that ran in the worktree named `tempName`. */
export function resumeCwd(tempName) {
    return path.resolve(".claude", "worktrees", tempName);
}

/**
 * Rename a worktree via `git worktree move`. Returns { ok: true } or { ok: false, reason }
 * where reason is the first non-blank line of git's stderr (or 'unknown error').
 */
export async function renameWorktree(io, oldName, newName) {
    if (oldName === newName) return { ok: true };
    const oldPath = path.posix.join(".claude", "worktrees", oldName);
    const newPath = path.posix.join(".claude", "worktrees", newName);
    try {
        await io.git(["worktree", "move", oldPath, newPath]);
        return { ok: true };
    } catch (err) {
        const reason = (err?.stderr || err?.message || "")
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean)[0] || "unknown error";
        return { ok: false, reason };
    }
}

/**
 * Smart-cleanup decision for a finished iteration's worktree: removed | preserved | absent |
 * failed. Preserves on uncommitted changes, commits ahead of `baseRef`, or an unresolvable
 * `baseRef` (safer than removing a worktree with real commits).
 */
export async function maybeCleanupWorktree(io, worktreeName, baseRef) {
    const worktreePath = path.posix.join(".claude", "worktrees", worktreeName);

    try {
        const { stdout: listOut } = await io.git(["worktree", "list", "--porcelain"]);
        if (!listOut.includes(worktreePath) && !listOut.includes(worktreePath.replace(/\//g, path.sep))) {
            return { action: "absent" };
        }
    } catch (err) {
        return { action: "failed", reason: `git worktree list failed: ${err.message}` };
    }

    try {
        const { stdout: statusOut } = await io.git(["-C", worktreePath, "status", "--porcelain"]);
        if (statusOut.trim().length > 0) {
            return { action: "preserved", reason: "uncommitted changes present" };
        }
    } catch (err) {
        return { action: "failed", reason: `git status failed: ${err.message}` };
    }

    try {
        const { stdout: aheadOut } = await io.git(["-C", worktreePath, "rev-list", "--count", `${baseRef}..HEAD`]);
        const ahead = parseInt(aheadOut.trim(), 10);
        if (Number.isFinite(ahead) && ahead > 0) {
            return { action: "preserved", reason: `${ahead} commit(s) ahead of ${baseRef}` };
        }
    } catch {
        return { action: "preserved", reason: `could not compare against ${baseRef}` };
    }

    try {
        await io.git(["worktree", "remove", worktreePath]);
        return { action: "removed" };
    } catch (err) {
        return { action: "failed", reason: `git worktree remove failed: ${err.message}` };
    }
}
