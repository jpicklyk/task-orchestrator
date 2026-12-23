// Unit + CLI coverage for run-planner-lib.mjs / run-planner.mjs (item 9cdd207d, B2a).
//
// BLIND test author: this file was written from the frozen `test-plan` note on 9cdd207d,
// the b2-b3-front-door.md plan (§3, §4), the master workflows-integration.md (§6.2, §6.3),
// the b2-dispatch-contract.md Appendix C (frozen B2a signatures), and a scanned DECLARATIONS
// file — never from reading run-planner.mjs / run-planner-lib.mjs source. Oracles are cited
// inline as [source] where not obvious from the scenario id.
//
// Scenario ids (S1-S22 + probes) match the item's `test-plan` note.

import '../../hooks/tests/hermetic-home.mjs';
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { planFixture, itemFixture } from "./workflow-harness.mjs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { forClass } from "../lib/dispatch-policy.mjs";

import {
    SNAPSHOT_CONTRACT,
    PLAN_DOC_MAX_BYTES,
    validateSnapshot,
    compareVersions,
    probeFrom,
    ownership,
    resolveDispatch,
    deriveStages,
    lastWritingWorkSeat,
    classifyEdge,
    orderItems,
    applyCap,
    resourceDeferrals,
    lockSourceDeferrals,
    buildPlanDoc,
    validatePlanDoc,
    explainPlan,
    sharedFileEdgeWarnings,
} from "../run-planner-lib.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIB_PATH = path.join(HERE, "..", "run-planner-lib.mjs");
const CLI_PATH = path.join(HERE, "..", "run-planner.mjs");
const FIXTURES = path.join(HERE, "fixtures", "run-planner");

function loadFixture(name) {
    return JSON.parse(readFileSync(path.join(FIXTURES, name), "utf8"));
}
function clone(x) {
    return JSON.parse(JSON.stringify(x));
}
function runCli(args, { input } = {}) {
    return spawnSync(process.execPath, [CLI_PATH, ...args], {
        input: input === undefined ? undefined : typeof input === "string" ? input : JSON.stringify(input),
        encoding: "utf8",
    });
}

const NOW = "2026-09-28T12:00:00Z";
// Stage dispatch falls back to the dispatch-policy class for the seat; oracles read the policy.
const cls = (name) => forClass(name);

// ── Snapshot-building helpers (fixture invariants: constructed literals must satisfy
//    validateSnapshot's schema by construction; the shipped fixtures are used where they fit). ──

function baseSnapshot(overrides = {}) {
    return {
        contract: SNAPSHOT_CONTRACT,
        rootId: "00000000-0000-4000-8000-000000000000",
        ancestorId: null,
        capturedAt: NOW,
        features: ["seats", "dispatchBySeat", "seatDispatch", "independent_of", "rules"],
        rulesServed: [{ key: "commit-discipline", rulesVersion: "1" }],
        candidates: [],
        blocked: [],
        schemas: {},
        noteOwners: {},
        parents: {},
        profile: {
            shell: "bash",
            verify: [],
            searchScope: ["/repo"],
            worktreeRoot: ".claude/worktrees",
            branchPrefix: { shared: "feat/", perItem: "fix/" },
            maxItems: 5,
        },
        git: { originMain: "e77c3e95", repoRoot: "/repo", worktrees: {} },
        probe: { phase0Hooks: true, pluginVersion: "3.8.0", workflowSizeGuideline: "medium" },
        ...overrides,
    };
}

// 4.0 (cac1bffa D6): a note's owner is a seat, not an actor id. The snapshot row shape is not in the
// declarations, so each row carries every public spelling of "owned by <seat>": `seat`, `ownerSeat`
// (note_owned_by_other detail) and `owner.seat` (notes_read). Arbitration recorded in test-manifest.
function ownerRow(key, seat) {
    return { key, seat, ownerSeat: seat, owner: { id: "principal-x", seat } };
}

function plainCandidate({ id, short, parentId = null, priority = "high", complexity = 2, role = "queue", source = "ready", traits = [] }) {
    return {
        id, short, title: `Item ${short}`, priority, complexity, type: "scratch-a", role, parentId, traits,
        hasChildren: false, source,
    };
}

function plainSchema(fingerprint = "fp1") {
    // Decision 0024: a type whose items run in a run declares its seats, with their dispatch.
    return {
        status: "ok",
        type: "scratch-a",
        configFingerprint: fingerprint,
        configSource: "per-root",
        seats: [
            { name: "planner", phase: "queue", model: "opus", effort: "high" },
            { name: "implementer", phase: "work", enters: true, model: "sonnet", effort: "medium" },
        ],
        notes: [
            { key: "specification", role: "queue", required: true, seat: "planner" },
            { key: "session-tracking", role: "work", required: true, seat: "implementer" },
        ],
    };
}

function bugFixLikeCandidate({ id, short, parentId, priority = "high", role = "queue", source = "ready" }) {
    return {
        id, short, title: `Item ${short}`, priority, complexity: 2, type: "scratch-bug", role, parentId,
        traits: ["delegated", "session-tracked", "needs-test-author"], hasChildren: false, source,
    };
}

function bugFixLikeSchema(fingerprint = "fp-bug") {
    return {
        status: "ok",
        type: "scratch-bug",
        configFingerprint: fingerprint,
        configSource: "per-root",
        notes: [
            { key: "diagnosis", role: "queue", required: true, seat: "planner" },
            { key: "test-plan", role: "queue", required: true, seat: "planner", skill: "test-author" },
            { key: "implementation-notes", role: "work", required: true, seat: "implementer" },
            { key: "session-tracking", role: "work", required: true, seat: "orchestrator" },
            { key: "test-manifest", role: "work", required: true, seat: "test-author", skill: "test-author", independentOf: ['implementer'] },
        ],
        seats: [
            { name: "planner", phase: "queue", model: 'opus', effort: 'high' },
            { name: "implementer", phase: "work", model: 'sonnet', effort: 'medium', enters: true },
            { name: "orchestrator", phase: "work", model: 'sonnet', effort: 'medium' },
            { name: "test-author", phase: "work", model: 'sonnet', effort: 'medium', after: ["implementer"], readsExclude: ["implementation-notes", "session-tracking"] },
        ],
        dispatch: { work: { agent: "task-orchestrator:implementer" } },
        dispatchBySeat: { work: { "test-author": { agent: null, model: "sonnet" } } },
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// S1 — orderItems: topological (blockers first), then priority desc,
// complexity asc (null last), id asc. [b2-b3-front-door.md §4.2 step 5]
// ═══════════════════════════════════════════════════════════════════════════

test("S1: orderItems orders by priority desc, complexity asc (null last), id asc", () => {
    const byId = {
        a: { id: "a", priority: "medium", complexity: 5 },
        b: { id: "b", priority: "high", complexity: 3 },
        c: { id: "c", priority: "high", complexity: null },
        d: { id: "d", priority: "high", complexity: 3 },
    };
    const ordered = orderItems(["a", "c", "d", "b"], byId, {});
    // high+complexity3 ties (b,d) -> id asc; high+null sorts after high+3; medium last.
    assert.deepEqual(ordered, ["b", "d", "c", "a"]);
});

test("S1: orderItems places blockers before dependents ahead of priority (topological)", () => {
    const byId = {
        low: { id: "low", priority: "low", complexity: 1 },
        high: { id: "high", priority: "high", complexity: 1 },
    };
    const waitsFor = { high: [{ item: "low", milestone: "implementer" }] };
    const ordered = orderItems(["high", "low"], byId, waitsFor);
    assert.deepEqual(ordered, ["low", "high"]);
});

test("S1 (integration): 2 ready independent items, no edges -> 2 items, no waitsFor, ordered by complexity", () => {
    const snap = loadFixture("independent-two.json");
    const result = buildPlanDoc(clone(snap), { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    const items = result.doc.args.items;
    assert.equal(items.length, 2);
    // Item B has complexity 1, Item A has complexity 3; both priority high -> B first.
    assert.deepEqual(items.map((it) => it.short), ["bbbbbbbb", "aaaaaaaa"]);
    for (const it of items) assert.deepEqual(it.waitsFor ?? [], []);
});

// ═══════════════════════════════════════════════════════════════════════════
// S2 — classifyEdge / lastWritingWorkSeat: work-level unsatisfied blocker inside
// the run, same (shared) parent -> in-run, dependent waits on blocker's last
// writing work seat. [master §6.3.2, DEC-9]
// ═══════════════════════════════════════════════════════════════════════════

test("S2: classifyEdge classifies a work-level unsatisfied in-run blocker as in-run, echoing the given milestone", () => {
    const edge = { itemId: "A", role: "work", effectiveUnblockRole: "work", satisfied: false };
    const result = classifyEdge(edge, { runIds: new Set(["A", "B"]), mode: "shared", milestone: "test-author" });
    assert.deepEqual(result, { class: "in-run", item: "A", milestone: "test-author" });
});

test("S2: classifyEdge ignores a satisfied edge", () => {
    const edge = { itemId: "A", role: "work", effectiveUnblockRole: "work", satisfied: true };
    const result = classifyEdge(edge, { runIds: new Set(["A", "B"]), mode: "shared", milestone: "test-author" });
    assert.deepEqual(result, { class: "none" });
});

test("S2: lastWritingWorkSeat returns the last writes:true work-phase stage's seat", () => {
    const stages = [
        { seat: "planner", phase: "queue", writes: false },
        { seat: "implementer", phase: "work", writes: true },
        { seat: "declarations-extractor", phase: "work", writes: false, inserted: true },
        { seat: "test-author", phase: "work", writes: true },
    ];
    assert.equal(lastWritingWorkSeat(stages), "test-author");
});

test("S2: lastWritingWorkSeat returns null when no work stage writes", () => {
    const stages = [{ seat: "planner", phase: "queue", writes: false }];
    assert.equal(lastWritingWorkSeat(stages), null);
});

const A_ID = "aaaaaaaa-1111-4111-8111-111111111111";
const B_ID = "bbbbbbbb-2222-4222-8222-222222222222";
const PARENT_ID = "cccccccc-3333-4333-8333-333333333333";

function s2Snapshot() {
    return baseSnapshot({
        ancestorId: PARENT_ID,
        rulesServed: [
            { key: "commit-discipline", rulesVersion: "1" },
            { key: "declarations-extractor", rulesVersion: "1" },
        ],
        candidates: [
            bugFixLikeCandidate({ id: A_ID, short: "aaaaaaaa", parentId: PARENT_ID }),
            plainCandidate({ id: B_ID, short: "bbbbbbbb", parentId: PARENT_ID }),
        ],
        blocked: [
            {
                itemId: B_ID, role: "queue", blockType: "dependency",
                blockedBy: [{ itemId: A_ID, role: "work", effectiveUnblockRole: "work", satisfied: false }],
            },
        ],
        schemas: { [A_ID]: bugFixLikeSchema(), [B_ID]: plainSchema() },
        parents: { [PARENT_ID]: { role: "work", canAdvance: true, missing: [] } },
    });
}

test("S2 (integration): B waits on A's last writing work seat (test-author); meta.inRunEdges records the edge", () => {
    const result = buildPlanDoc(s2Snapshot(), { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    const items = result.doc.args.items;
    assert.deepEqual(items.map((it) => it.short), ["aaaaaaaa", "bbbbbbbb"]); // topological: A before B
    const bItem = items.find((it) => it.short === "bbbbbbbb");
    assert.deepEqual(bItem.waitsFor, [{ item: A_ID, milestone: "test-author" }]);
    const aItem = items.find((it) => it.short === "aaaaaaaa");
    assert.deepEqual(aItem.waitsFor ?? [], []);

    assert.ok(Array.isArray(result.doc.meta.inRunEdges));
    assert.equal(result.doc.meta.inRunEdges.length, 1);
    const edge = result.doc.meta.inRunEdges[0];
    assert.equal(edge.milestone, "test-author");
    assert.deepEqual(new Set([edge.from, edge.to]), new Set([A_ID, B_ID]));
});

// ═══════════════════════════════════════════════════════════════════════════
// S3 — applyCap: drop from the tail; a dropped blocker cascades its dependents;
// reason "run size cap" lands in args.deferred (excluded is reserved for
// explicit/container/config-unavailable per S12). [§4.2 step 6]
// ═══════════════════════════════════════════════════════════════════════════

test("S3: applyCap drops from the tail, cascading dependents", () => {
    const waitsFor = { B: [{ item: "A", milestone: "implementer" }], C: [{ item: "B", milestone: "implementer" }] };
    const capped2 = applyCap(["A", "B", "C"], 2, waitsFor);
    assert.deepEqual(capped2.kept, ["A", "B"]);
    assert.deepEqual(capped2.dropped, [{ id: "C", reason: "run size cap" }]);

    const capped1 = applyCap(["A", "B", "C"], 1, waitsFor);
    assert.deepEqual(capped1.kept, ["A"]);
    assert.deepEqual(new Set(capped1.dropped.map((d) => d.id)), new Set(["B", "C"]));
    for (const d of capped1.dropped) assert.equal(d.reason, "run size cap");
});

const CHAIN_A = "a0000000-0000-4000-8000-000000000000";
const CHAIN_B = "b0000000-0000-4000-8000-000000000000";
const CHAIN_C = "c0000000-0000-4000-8000-000000000000";
const CHAIN_PARENT = "d0000000-0000-4000-8000-000000000000";

function chainSnapshot() {
    return baseSnapshot({
        ancestorId: CHAIN_PARENT,
        candidates: [
            plainCandidate({ id: CHAIN_A, short: "a0000000", parentId: CHAIN_PARENT }),
            plainCandidate({ id: CHAIN_B, short: "b0000000", parentId: CHAIN_PARENT }),
            plainCandidate({ id: CHAIN_C, short: "c0000000", parentId: CHAIN_PARENT }),
        ],
        blocked: [
            { itemId: CHAIN_B, role: "queue", blockType: "dependency", blockedBy: [{ itemId: CHAIN_A, role: "work", effectiveUnblockRole: "work", satisfied: false }] },
            { itemId: CHAIN_C, role: "queue", blockType: "dependency", blockedBy: [{ itemId: CHAIN_B, role: "work", effectiveUnblockRole: "work", satisfied: false }] },
        ],
        schemas: { [CHAIN_A]: plainSchema(), [CHAIN_B]: plainSchema(), [CHAIN_C]: plainSchema() },
        parents: { [CHAIN_PARENT]: { role: "work", canAdvance: true, missing: [] } },
    });
}

test("S3 (integration): chain A->B->C admits all three in topological order at default maxItems", () => {
    const result = buildPlanDoc(chainSnapshot(), { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual(result.doc.args.items.map((it) => it.short), ["a0000000", "b0000000", "c0000000"]);
});

test("S3 (integration): chain A->B->C, maxItems 2 drops only C (run size cap, in args.deferred)", () => {
    const result = buildPlanDoc(chainSnapshot(), { now: NOW, maxItems: 2 });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual(result.doc.args.items.map((it) => it.short), ["a0000000", "b0000000"]);
    assert.ok(result.doc.args.deferred.some((d) => d.id === CHAIN_C && d.reason === "run size cap"));
});

test("S3 (integration): chain A->B->C, maxItems 1 drops B and C (cascade)", () => {
    const result = buildPlanDoc(chainSnapshot(), { now: NOW, maxItems: 1 });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual(result.doc.args.items.map((it) => it.short), ["a0000000"]);
    const deferredIds = result.doc.args.deferred.map((d) => d.id);
    assert.ok(deferredIds.includes(CHAIN_B));
    assert.ok(deferredIds.includes(CHAIN_C));
});

// ═══════════════════════════════════════════════════════════════════════════
// S4 — deriveStages: mixed seat-aware stage derivation, extractor insertion,
// orchestrator seat excluded from stages. [§4.3 S5, S6, OQ-1]
// ═══════════════════════════════════════════════════════════════════════════

function mixedTypesFixture() {
    return loadFixture("mixed-types.json");
}

test("S4: deriveStages on a seat-aware bug-fix-like schema produces planner, implementer, extractor, test-author; orchestrator seat excluded from stages", () => {
    const snap = mixedTypesFixture();
    const candidate = snap.candidates[0]; // scratch-bug, seat-aware, needs-test-author
    const schemaEntry = snap.schemas[candidate.id];
    const result = deriveStages(candidate, schemaEntry, { rulesServed: snap.rulesServed, noteOwners: [], profile: snap.profile });

    assert.equal(result.exclude, null);
    assert.equal(result.schemaFree, false);
    const seats = result.stages.map((s) => s.seat);
    assert.deepEqual(seats, ["planner", "implementer", "declarations-extractor", "test-author"]);
    assert.ok(!seats.includes("orchestrator"), "orchestrator must never be a stage");
    assert.deepEqual(result.orchestratorNotes, ["session-tracking"]);

    const extractor = result.stages.find((s) => s.seat === "declarations-extractor");
    assert.equal(extractor.inserted, true);
    assert.equal(extractor.writes, false);
    assert.equal(extractor.output, "declarations-v1");
    const testAuthorIdx = result.stages.findIndex((s) => s.seat === "test-author");
    const extractorIdx = result.stages.findIndex((s) => s.seat === "declarations-extractor");
    assert.ok(extractorIdx < testAuthorIdx, "extractor must be inserted immediately before test-author");

    const implementer = result.stages.find((s) => s.seat === "implementer");
    assert.equal(implementer.enters, true);
    assert.equal(implementer.writes, true);
    assert.equal(implementer.output, "implementer-v1");
});

test("S4 / P9: run-planner-lib.mjs contains no per-type name branches", () => {
    const text = readFileSync(LIB_PATH, "utf8");
    for (const forbidden of ["bug-fix", "feature-task", "plugin-change"]) {
        assert.ok(!text.includes(forbidden), `lib text must not reference type name "${forbidden}"`);
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// S5 — resolveDispatch: dispatchBySeat > dispatch[phase] (entry/implicit only)
// > defaults, field-wise; explicit null agent kept; model always set.
// [Appendix C, DEC "S9 dispatch"]
// ═══════════════════════════════════════════════════════════════════════════

test("S5: resolveDispatch — dispatchBySeat wins for a non-entry seat (live 01bb5ffb test-author)", () => {
    const snap = loadFixture("unowned-note.json");
    const schemaEntry = snap.schemas["01bb5ffb-56f8-4886-ab2e-2659627e35a9"];
    const result = resolveDispatch(schemaEntry, "test-author", "work", { enters: false, implicitOwner: false });
    assert.deepEqual(result, { agent: null, model: "sonnet", effort: cls("test-authoring").effort });
});

test("S5: resolveDispatch — dispatch[phase] applies only to the entry/implicitOwner seat", () => {
    const schemaEntry = bugFixLikeSchema();
    const entrySeatResult = resolveDispatch(schemaEntry, "implementer", "work", { enters: true, implicitOwner: false });
    assert.equal(entrySeatResult.agent, "task-orchestrator:implementer");
    assert.equal(entrySeatResult.model, cls("implementation").model); // policy class, dispatch.work has no model
    assert.equal(entrySeatResult.effort, cls("implementation").effort);

    // A non-entry, non-implicit-owner seat must NOT inherit dispatch[phase].agent.
    const otherSeatResult = resolveDispatch(schemaEntry, "orchestrator", "work", { enters: false, implicitOwner: false });
    assert.notEqual(otherSeatResult.agent, "task-orchestrator:implementer");
});

test("S5 (0024): resolveDispatch falls back to no class: with no seat entry and no trait dispatch, model and effort are null", () => {
    const schemaEntry = { status: "ok" }; // no seats, no dispatch/dispatchBySeat at all
    const result = resolveDispatch(schemaEntry, "planner", "queue", { enters: false, implicitOwner: false });
    assert.deepEqual(result, { agent: null, model: null, effort: null });
    // Twin: the seat entry's own dispatch answers.
    const declared = { status: "ok", seats: [{ name: "planner", phase: "queue", model: "opus", effort: "high" }] };
    assert.deepEqual(resolveDispatch(declared, "planner", "queue", {}), { agent: null, model: "opus", effort: "high" });
});

test("S5: resolveDispatch preserves an explicit null agent from dispatchBySeat", () => {
    const schemaEntry = { dispatchBySeat: { work: { "test-author": { agent: null, model: "sonnet" } } } };
    const result = resolveDispatch(schemaEntry, "test-author", "work", { enters: false, implicitOwner: false });
    assert.equal(result.agent, null);
    assert.equal(result.model, "sonnet");
});

// ═══════════════════════════════════════════════════════════════════════════
// S6 — rules vs skills: a note's `skill` pointer resolves to rules[] when the
// key is in rulesServed, else skills[]; extractor rules ["declarations-extractor"]
// iff served, else a degradation. [§4.3 S7/S8 rules vs skills, OQ-1]
// ═══════════════════════════════════════════════════════════════════════════

test("S6: deriveStages routes a note's skill pointer to rules[] when served, skills[] otherwise", () => {
    const snap = mixedTypesFixture();
    const candidate = snap.candidates[0];
    const schemaEntry = snap.schemas[candidate.id];

    const servedResult = deriveStages(candidate, schemaEntry, {
        rulesServed: [{ key: "test-author", rulesVersion: "1" }, { key: "commit-discipline", rulesVersion: "1" }],
        noteOwners: [], profile: snap.profile,
    });
    const plannerServed = servedResult.stages.find((s) => s.seat === "planner");
    assert.ok(plannerServed.rules.includes("test-author"));
    assert.ok(!(plannerServed.skills ?? []).includes("test-author"));

    const unservedResult = deriveStages(candidate, schemaEntry, {
        rulesServed: [{ key: "commit-discipline", rulesVersion: "1" }],
        noteOwners: [], profile: snap.profile,
    });
    const plannerUnserved = unservedResult.stages.find((s) => s.seat === "planner");
    assert.ok(!(plannerUnserved.rules ?? []).includes("test-author"));
    assert.ok(plannerUnserved.skills.includes("test-author"));
});

test("S6: extractor gets rules:['declarations-extractor'] when served, else a degradation and no rule", () => {
    const snap = mixedTypesFixture();
    const candidate = snap.candidates[0];
    const schemaEntry = snap.schemas[candidate.id];

    const served = deriveStages(candidate, schemaEntry, {
        rulesServed: [{ key: "declarations-extractor", rulesVersion: "1" }],
        noteOwners: [], profile: snap.profile,
    });
    const extractorServed = served.stages.find((s) => s.seat === "declarations-extractor");
    assert.deepEqual(extractorServed.rules, ["declarations-extractor"]);
    assert.ok(!served.degradations.includes("extractor without accuracy rule"));

    const unserved = deriveStages(candidate, schemaEntry, {
        rulesServed: [{ key: "commit-discipline", rulesVersion: "1" }],
        noteOwners: [], profile: snap.profile,
    });
    const extractorUnserved = unserved.stages.find((s) => s.seat === "declarations-extractor");
    assert.deepEqual(extractorUnserved.rules, []);
    assert.ok(unserved.degradations.includes("extractor without accuracy rule"));
});

// ═══════════════════════════════════════════════════════════════════════════
// S7 — args assembly: traits === itemTraits === the candidate's raw traits.
// [§4.4, Appendix C "traits", D5/S12]
// ═══════════════════════════════════════════════════════════════════════════

test("S7 (integration): args items' traits and itemTraits both equal the candidate's raw traits array", () => {
    const snap = mixedTypesFixture();
    const result = buildPlanDoc(clone(snap), { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    const bugItem = result.doc.args.items.find((it) => it.short === "11111111");
    assert.deepEqual(bugItem.traits, ["delegated", "session-tracked", "needs-test-author"]);
    assert.deepEqual(bugItem.itemTraits, ["delegated", "session-tracked", "needs-test-author"]);
    assert.deepEqual(bugItem.traits, bugItem.itemTraits);
    assert.equal(bugItem.configFingerprint, "fp-bug");
    assert.equal(bugItem.configSource, "per-root");
});

// ═══════════════════════════════════════════════════════════════════════════
// S8 — args validity: produced args satisfy the frozen B1 §3.1 schema fixture.
// [Appendix C args-v1.schema.json, B1 plan §3.1]
// ═══════════════════════════════════════════════════════════════════════════

test("S8: buildPlanDoc's args satisfy the frozen args-v1 schema fixture (validatePlanDoc ok:true, errors:[])", () => {
    const argsSchema = loadFixture("args-v1.schema.json");
    const snap = loadFixture("independent-two.json");
    const result = buildPlanDoc(clone(snap), { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    const validation = validatePlanDoc(result.doc, argsSchema);
    assert.deepEqual(validation, { ok: true, errors: [] });
});

test("S8: runId matches the pattern; short is 8 hex chars; worktree is absolute and forward-slashed; unownedRequired is []", () => {
    const snap = loadFixture("independent-two.json");
    const result = buildPlanDoc(clone(snap), { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.match(result.doc.args.runId, /^r-[A-Za-z0-9-]{4,40}$/);
    for (const item of result.doc.args.items) {
        assert.match(item.short, /^[0-9a-f]{8}$/);
        assert.match(item.worktree, /^([A-Za-z]:)?\/.*$/);
        assert.ok(!item.worktree.includes("\\"), "worktree must be forward-slashed");
        assert.deepEqual(item.unownedRequired ?? [], []);
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// S9 — a review/terminal-threshold blocker is always cross-run, even in-run,
// with reason "blocked by <short> until <role> (cross-run)" in args.deferred.
// [§6.3.2 edge table]
// ═══════════════════════════════════════════════════════════════════════════

const S9_ADMITTED_ID = "90000000-0000-4000-8000-000000000000";
const S9_DEFERRED_ID = "91000000-0000-4000-8000-000000000000";
const S9_BLOCKER_ID = "92000000-0000-4000-8000-000000000000";

function s9Snapshot() {
    // Two candidates so the run is non-empty (a lone cross-run-deferred candidate would trigger
    // the separate "zero admitted" refusal, covered by S16 instead of this reason text).
    return baseSnapshot({
        candidates: [
            plainCandidate({ id: S9_ADMITTED_ID, short: "90000000" }),
            plainCandidate({ id: S9_DEFERRED_ID, short: "91000000" }),
        ],
        blocked: [
            {
                itemId: S9_DEFERRED_ID, role: "queue", blockType: "dependency",
                blockedBy: [{ itemId: S9_BLOCKER_ID, role: "review", effectiveUnblockRole: "terminal", satisfied: false }],
            },
        ],
        schemas: { [S9_ADMITTED_ID]: plainSchema(), [S9_DEFERRED_ID]: plainSchema() },
    });
}

test("S9 (integration): terminal-threshold blocker -> deferred 'blocked by <short> until terminal (cross-run)'", () => {
    const result = buildPlanDoc(s9Snapshot(), { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual(result.doc.args.items.map((it) => it.short), ["90000000"]);
    assert.deepEqual(result.doc.args.deferred, [
        { id: S9_DEFERRED_ID, reason: "blocked by 92000000 until terminal (cross-run)" },
    ]);
});

test("S9 (CLI, zero-admitted variant): a lone terminal-threshold-blocked candidate surfaces the same reason in meta.deferred on refusal", () => {
    const snap = loadFixture("cross-run-edge-terminal.json");
    const res = runCli(["plan"], { input: JSON.stringify(snap) });
    assert.equal(res.status, 3);
    const doc = JSON.parse(res.stdout);
    assert.equal(doc.args, null);
    assert.deepEqual(doc.meta.deferred, [
        { id: "bbbbbbbb-2222-4222-8222-222222222222", reason: "blocked by aaaaaaaa until terminal (cross-run)" },
    ]);
});

// ═══════════════════════════════════════════════════════════════════════════
// S10 — the same work-level edge shape as S2, but the blocker and dependent
// have different parents (per-item mode) -> cross-run (DEC-9).
// ═══════════════════════════════════════════════════════════════════════════

test("S10 (integration): work-level edge, different parents (per-item mode) -> cross-run deferral, not in-run", () => {
    const snap = loadFixture("per-item-overlap.json");
    const result = buildPlanDoc(clone(snap), { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    const shorts = result.doc.args.items.map((it) => it.short);
    assert.deepEqual(shorts, ["aaaaaaaa"]); // A admitted, B deferred
    assert.deepEqual(result.doc.args.deferred, [
        { id: "bbbbbbbb-2222-4222-8222-222222222222", reason: "blocked by aaaaaaaa until work (cross-run)" },
    ]);
    assert.deepEqual(result.doc.meta.inRunEdges ?? [], []);
});

// ═══════════════════════════════════════════════════════════════════════════
// S11 — a blocker outside the run set (not itself a candidate) defers the
// dependent; a satisfied edge on another candidate is ignored.
// ═══════════════════════════════════════════════════════════════════════════

const EXTERNAL_ID = "e0000000-0000-4000-8000-000000000000";
const S11_C_ID = "c1000000-0000-4000-8000-000000000000";
const S11_D_ID = "d1000000-0000-4000-8000-000000000000";
const S11_E_ID = "e1000000-0000-4000-8000-000000000000";

function s11Snapshot() {
    return baseSnapshot({
        candidates: [
            plainCandidate({ id: S11_C_ID, short: "c1000000" }),
            plainCandidate({ id: S11_D_ID, short: "d1000000" }),
        ],
        blocked: [
            {
                itemId: S11_C_ID, role: "queue", blockType: "dependency",
                blockedBy: [{ itemId: EXTERNAL_ID, role: "work", effectiveUnblockRole: "work", satisfied: false }],
            },
            {
                itemId: S11_D_ID, role: "queue", blockType: "dependency",
                blockedBy: [{ itemId: S11_E_ID, role: "work", effectiveUnblockRole: "work", satisfied: true }],
            },
        ],
        schemas: { [S11_C_ID]: plainSchema(), [S11_D_ID]: plainSchema() },
    });
}

test("S11 (integration): blocker outside the run set defers the dependent; satisfied edges are ignored", () => {
    const result = buildPlanDoc(s11Snapshot(), { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    const shorts = result.doc.args.items.map((it) => it.short);
    assert.deepEqual(shorts, ["d1000000"]); // D admitted (satisfied edge ignored)
    assert.deepEqual(result.doc.args.deferred, [
        { id: S11_C_ID, reason: "blocked by e0000000 until work (cross-run)" },
    ]);
    const dItem = result.doc.args.items.find((it) => it.short === "d1000000");
    assert.deepEqual(dItem.waitsFor ?? [], []);
});

// ═══════════════════════════════════════════════════════════════════════════
// S12 — explicit block / container / config-unavailable exclusions land in
// meta.excluded, never in args.deferred. [§4.2 step 1-2, S12 test-plan text]
// ═══════════════════════════════════════════════════════════════════════════

const S12_ADMITTED_ID = "f0000000-0000-4000-8000-000000000000";
const S12_EXPLICIT_ID = "f1000000-0000-4000-8000-000000000000";
const S12_BLOCKER_ID = "f2000000-0000-4000-8000-000000000000";
const S12_CONTAINER_ID = "f3000000-0000-4000-8000-000000000000";
const S12_UNAVAILABLE_ID = "f4000000-0000-4000-8000-000000000000";

function s12Snapshot() {
    return baseSnapshot({
        candidates: [
            // A normally-admitted candidate keeps the run non-empty, so the three exclusions
            // below surface in meta.excluded instead of tripping the separate "zero admitted"
            // refusal (covered by S16).
            plainCandidate({ id: S12_ADMITTED_ID, short: "f0000000" }),
            plainCandidate({ id: S12_EXPLICIT_ID, short: "f1000000" }),
            { ...plainCandidate({ id: S12_CONTAINER_ID, short: "f3000000" }), hasChildren: true },
            plainCandidate({ id: S12_UNAVAILABLE_ID, short: "f4000000" }),
        ],
        blocked: [
            {
                itemId: S12_EXPLICIT_ID, role: "queue", blockType: "explicit",
                blockedBy: [{ itemId: S12_BLOCKER_ID, role: "work", effectiveUnblockRole: "work", satisfied: false }],
            },
        ],
        schemas: {
            [S12_ADMITTED_ID]: plainSchema(),
            [S12_EXPLICIT_ID]: plainSchema(),
            [S12_CONTAINER_ID]: plainSchema(),
            [S12_UNAVAILABLE_ID]: { status: "unavailable" },
        },
    });
}

test("S12 (integration): explicit block, container, and config-unavailable are all excluded (meta.excluded), never deferred", () => {
    const result = buildPlanDoc(s12Snapshot(), { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual(result.doc.args.items.map((it) => it.short), ["f0000000"]);
    assert.deepEqual(result.doc.args.deferred, []);

    const excluded = result.doc.meta.excluded;
    assert.ok(excluded.some((e) => e.id === S12_EXPLICIT_ID && e.reason === "explicitly blocked"));
    assert.ok(excluded.some((e) => e.id === S12_CONTAINER_ID && e.reason === "container"));
    assert.ok(excluded.some((e) => e.id === S12_UNAVAILABLE_ID && e.reason === "config-unavailable"));
});

const S12_DEC = "3f2a9c1e-0000-4000-8000-000000000000";

function s12Reason(extra) {
    const snap = s12Snapshot();
    Object.assign(snap.blocked[0], extra);
    const result = buildPlanDoc(snap, { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    return result.doc.meta.excluded.find((e) => e.id === S12_EXPLICIT_ID).reason;
}

test("S12: explicit block names the pending decision, the answered-unresumed decision, or the block reason", () => {
    assert.equal(s12Reason({ reason: "awaiting_decision", decisionId: S12_DEC, resumable: false }), "awaiting decision 3f2a9c1e");
    assert.equal(s12Reason({ reason: "awaiting_decision", decisionId: S12_DEC }), "awaiting decision 3f2a9c1e");
    assert.equal(s12Reason({ reason: "awaiting_decision", decisionId: S12_DEC, resumable: true }), "decision 3f2a9c1e answered: resume first");
    assert.equal(s12Reason({ reason: "manual" }), "explicitly blocked (manual)");
    assert.equal(s12Reason({}), "explicitly blocked");
});

test("S12: validateSnapshot rejects a non-boolean resumable and non-string reason or decisionId on a blocked entry", () => {
    for (const bad of [{ resumable: "yes" }, { reason: 5 }, { decisionId: 7 }]) {
        const snap = s12Snapshot();
        Object.assign(snap.blocked[0], bad);
        const validation = validateSnapshot(snap);
        assert.equal(validation.ok, false, JSON.stringify(bad));
        assert.ok(validation.errors.some((e) => /resumable|reason|decisionId/.test(e)), JSON.stringify(validation.errors));
    }
    const ok = s12Snapshot();
    Object.assign(ok.blocked[0], { reason: "awaiting_decision", decisionId: S12_DEC, resumable: true });
    assert.equal(validateSnapshot(ok).ok, true);
});

// ═══════════════════════════════════════════════════════════════════════════
// S13 — ownership: a required note whose seat is null, undeclared, or declared
// for another phase excludes the item (DEC-11); optional notes are ignored.
// Live 01bb5ffb (unowned-note.json). [Appendix C correction (1)]
// ═══════════════════════════════════════════════════════════════════════════

test("S13: ownership — a required note with seat:null, an undeclared seat, or another-phase seat is unowned (schema order); optional notes ignored", () => {
    const snap = loadFixture("unowned-note.json");
    const schemaEntry = snap.schemas["01bb5ffb-56f8-4886-ab2e-2659627e35a9"];
    const result = ownership(schemaEntry, ["queue", "work", "review"]);
    // schema.notes order: specification, session-tracking, delegation-metadata(optional),
    // test-plan, test-manifest(owned by declared seat test-author), test-independence-audit.
    // Only "test-author" is declared in seats[]; "planner"/"orchestrator"/"reviewer" are not.
    assert.deepEqual(result.unowned, ["specification", "session-tracking", "test-plan", "test-independence-audit"]);
});

const S13_ADMITTED_ID = "93000000-0000-4000-8000-000000000000";

test("S13 (integration): unowned required note excludes the item from the run (meta.excluded), not args.items", () => {
    const snap = loadFixture("unowned-note.json");
    // Add a normally-admitted candidate so the run is non-empty (the fixture's sole candidate
    // is itself the unowned-note exclusion, which alone would trip the "zero admitted" refusal
    // covered by S16 rather than surface meta.excluded for inspection here).
    snap.candidates.push(plainCandidate({ id: S13_ADMITTED_ID, short: "93000000" }));
    snap.schemas[S13_ADMITTED_ID] = plainSchema();
    const result = buildPlanDoc(clone(snap), { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual(result.doc.args.items.map((it) => it.short), ["93000000"]);
    const entry = result.doc.meta.excluded.find((e) => e.id === "01bb5ffb-56f8-4886-ab2e-2659627e35a9");
    assert.ok(entry, "the item must be excluded");
    assert.match(entry.reason, /^unowned required note\(s\)/);
    assert.match(entry.reason, /specification/);
    assert.match(entry.reason, /session-tracking/);
    assert.match(entry.reason, /test-plan/);
    assert.match(entry.reason, /test-independence-audit/);
    assert.ok(!entry.reason.includes("test-manifest"), "test-manifest is owned by the declared test-author seat");
    assert.ok(!entry.reason.includes("delegation-metadata"), "delegation-metadata is optional, must be ignored");
});

// ═══════════════════════════════════════════════════════════════════════════
// S14 — resourceDeferrals: exclusive keys admit the highest-priority item;
// others deferred "resource <key>"; advisory keys recorded, not gated.
// ═══════════════════════════════════════════════════════════════════════════

test("S14: resourceDeferrals admits the higher-priority holder of an exclusive key; defers the other; records advisory", () => {
    const snap = loadFixture("exclusive-resource.json");
    const aId = "aaaaaaaa-1111-4111-8111-111111111111";
    const bId = "bbbbbbbb-2222-4222-8222-222222222222";
    const result = resourceDeferrals([aId, bId], snap.schemas);
    assert.deepEqual(result.kept, [aId]);
    assert.deepEqual(result.deferred, [{ id: bId, reason: "resource scratch-db" }]);
    assert.deepEqual(result.advisory, [{ id: aId, key: "notes-index" }]);
});

test("S14 (integration): exclusive resource contention -> higher priority admitted, other deferred 'resource <key>'", () => {
    const snap = loadFixture("exclusive-resource.json");
    const result = buildPlanDoc(clone(snap), { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual(result.doc.args.items.map((it) => it.short), ["aaaaaaaa"]);
    assert.ok(result.doc.args.deferred.some((d) => d.id === "bbbbbbbb-2222-4222-8222-222222222222" && d.reason === "resource scratch-db"));
    assert.ok(result.doc.meta.advisoryResources.some((a) => a.id === "aaaaaaaa-1111-4111-8111-111111111111" && a.key === "notes-index"));
});

// ═══════════════════════════════════════════════════════════════════════════
// S15 — validatePlanDoc: bad contract, missing short, and (with a snapshot)
// configFingerprint / traits / not-a-candidate drift. [Appendix C, plan-doc-stale fixture]
// ═══════════════════════════════════════════════════════════════════════════

test("S15: validatePlanDoc — bad top-level contract is an error", () => {
    const argsSchema = loadFixture("args-v1.schema.json");
    const snap = loadFixture("independent-two.json");
    const built = buildPlanDoc(clone(snap), { now: NOW });
    assert.equal(built.ok, true);
    const bad = clone(built.doc);
    bad.contract = "run-wave/wrong-contract";
    const result = validatePlanDoc(bad, argsSchema);
    assert.equal(result.ok, false);
    assert.ok(result.errors.length > 0);
});

test("S15: validatePlanDoc — a missing item.short is an error", () => {
    const argsSchema = loadFixture("args-v1.schema.json");
    const snap = loadFixture("independent-two.json");
    const built = buildPlanDoc(clone(snap), { now: NOW });
    assert.equal(built.ok, true);
    const bad = clone(built.doc);
    delete bad.args.items[0].short;
    const result = validatePlanDoc(bad, argsSchema);
    assert.equal(result.ok, false);
    assert.ok(result.errors.length > 0);
});

test("S15: validatePlanDoc with a snapshot flags a configFingerprint drift, naming the short", () => {
    const argsSchema = loadFixture("args-v1.schema.json");
    const staleDoc = loadFixture("plan-doc-stale.json");
    // "Fresh" snapshot: both items now resolve to fp1 (item bbbbbbbb's plan doc says "stale-fingerprint").
    const freshSnapshot = baseSnapshot({
        candidates: [
            plainCandidate({ id: "bbbbbbbb-2222-4222-8222-222222222222", short: "bbbbbbbb" }),
            plainCandidate({ id: "aaaaaaaa-1111-4111-8111-111111111111", short: "aaaaaaaa" }),
        ],
        schemas: {
            "bbbbbbbb-2222-4222-8222-222222222222": plainSchema("fp1"),
            "aaaaaaaa-1111-4111-8111-111111111111": plainSchema("fp1"),
        },
    });
    const result = validatePlanDoc(staleDoc, argsSchema, freshSnapshot);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.includes("bbbbbbbb") && e.includes("configFingerprint")));
});

test("S15: validatePlanDoc with a snapshot flags 'not a candidate' when a plan item is absent from the snapshot", () => {
    const argsSchema = loadFixture("args-v1.schema.json");
    const staleDoc = loadFixture("plan-doc-stale.json");
    const emptySnapshot = baseSnapshot({ candidates: [], schemas: {} });
    const result = validatePlanDoc(staleDoc, argsSchema, emptySnapshot);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.includes("bbbbbbbb") && e.includes("not a candidate")));
    assert.ok(result.errors.some((e) => e.includes("aaaaaaaa") && e.includes("not a candidate")));
});

test("S15: validatePlanDoc — a fresh, matching plan validates ok:true, errors:[]", () => {
    const argsSchema = loadFixture("args-v1.schema.json");
    const snap = loadFixture("independent-two.json");
    const built = buildPlanDoc(clone(snap), { now: NOW });
    assert.equal(built.ok, true);
    const result = validatePlanDoc(built.doc, argsSchema, snap);
    assert.deepEqual(result, { ok: true, errors: [] });
});

// ═══════════════════════════════════════════════════════════════════════════
// S16 — CLI: bad JSON / bad contract -> exit 2 with {error,detail} on stderr;
// zero admitted / oversize / forced seat entry without phase0Hooks -> exit 3.
// ═══════════════════════════════════════════════════════════════════════════

test("S16: CLI plan with malformed JSON on stdin -> exit 2, stderr is {error,detail}", () => {
    const res = runCli(["plan"], { input: "{not valid json" });
    assert.equal(res.status, 2);
    const parsed = JSON.parse(res.stderr);
    assert.ok(typeof parsed.error === "string");
    assert.ok("detail" in parsed);
});

test("S16: CLI plan with a wrong snapshot contract -> exit 2", () => {
    const snap = loadFixture("independent-two.json");
    snap.contract = "run-wave/not-a-snapshot";
    const res = runCli(["plan"], { input: JSON.stringify(snap) });
    assert.equal(res.status, 2);
    const parsed = JSON.parse(res.stderr);
    assert.ok(typeof parsed.error === "string");
});

test("S16: CLI plan with zero admitted items -> exit 3, stdout carries the doc with args:null, stderr names the refusal", () => {
    const snap = loadFixture("cross-run-edge-terminal.json"); // only candidate is cross-run deferred
    const res = runCli(["plan"], { input: JSON.stringify(snap) });
    assert.equal(res.status, 3);
    const doc = JSON.parse(res.stdout);
    assert.equal(doc.contract, "run-wave/plan-doc-v1");
    assert.equal(doc.args, null);
    const stderrParsed = JSON.parse(res.stderr);
    assert.equal(stderrParsed.error, "refused");
    assert.ok(stderrParsed.detail.some((d) => d.includes("no items admitted")));
});

test("S16: CLI plan over PLAN_DOC_MAX_BYTES -> exit 3", () => {
    const snap = loadFixture("independent-two.json");
    // Inflate the project profile far past the 61440-byte cap without changing item count.
    snap.profile.searchScope = Array.from({ length: 900 }, (_, i) => `/repo/very/long/search/scope/entry/number/${i}/${"x".repeat(60)}`);
    const res = runCli(["plan"], { input: JSON.stringify(snap) });
    assert.equal(res.status, 3);
});

test("S16: CLI plan forcing seat entry without phase0Hooks -> exit 3, 'seat entry requires phase0Hooks'", () => {
    const snap = loadFixture("independent-two.json");
    snap.probe.phase0Hooks = false;
    const res = runCli(["plan", "--entry", "seat"], { input: JSON.stringify(snap) });
    assert.equal(res.status, 3);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.ok, false);
    assert.ok(parsed.errors.some((e) => e.includes("seat entry requires phase0Hooks")));
});

test("S16: CLI plan succeeds (exit 0) on a valid snapshot and emits a valid plan-doc-v1 on stdout", () => {
    const snap = loadFixture("independent-two.json");
    const res = runCli(["plan", "--now", NOW], { input: JSON.stringify(snap) });
    assert.equal(res.status, 0, res.stderr);
    const doc = JSON.parse(res.stdout);
    assert.equal(doc.contract, "run-wave/plan-doc-v1");
    assert.equal(doc.args.items.length, 2);
});

// ═══════════════════════════════════════════════════════════════════════════
// S17 — schema-free (not-found): single implicit implementer stage, schemaFree,
// fingerprint null, warning naming /task-orchestrator:tune. [§4.3 S2]
// ═══════════════════════════════════════════════════════════════════════════

test("S17 (0024): deriveStages on a not-found schema derives no stage: excluded with no declared seats, schemaFree, and a /task-orchestrator:tune warning", () => {
    const snap = loadFixture("schema-free.json");
    const candidate = snap.candidates[0];
    const schemaEntry = snap.schemas[candidate.id];
    const result = deriveStages(candidate, schemaEntry, { rulesServed: [], noteOwners: [], profile: snap.profile });

    assert.equal(result.schemaFree, true);
    assert.deepEqual(result.stages, []);
    assert.equal(result.exclude, "no declared seats");
    assert.ok(result.warnings.some((w) => w.includes("/task-orchestrator:tune")));
});

test("S17 (integration, 0024): a schema-free item alone admits nothing and is excluded with no declared seats", () => {
    const snap = loadFixture("schema-free.json");
    const result = buildPlanDoc(clone(snap), { now: NOW });
    assert.equal(result.ok, false);
    assert.deepEqual(result.errors, ["no items admitted"]);
    assert.deepEqual(result.doc.meta.excluded.map((e) => e.reason), ["no declared seats"]);
});

// ═══════════════════════════════════════════════════════════════════════════
// S18 — resume in work: queue stages skipped; a seat whose notes were all
// already written and owned by its own seat is skipped; a
// shared-mode resumed item with no planner-v1 stage defers unless it is the
// run's only writer. [§4.3 S4 resume; Appendix C shared-mode lock source]
// ═══════════════════════════════════════════════════════════════════════════

test("S18: deriveStages on a work-role item skips the queue stage and any seat whose notes are already owned by that seat", () => {
    const snap = mixedTypesFixture();
    const candidate = { ...snap.candidates[0], role: "work", source: "work" };
    const schemaEntry = snap.schemas[candidate.id];
    const noteOwners = [ownerRow("implementation-notes", "implementer")];
    const result = deriveStages(candidate, schemaEntry, { rulesServed: snap.rulesServed, noteOwners, profile: snap.profile });

    const seats = result.stages.map((s) => s.seat);
    assert.ok(!seats.includes("planner"), "queue stage must be skipped when the item is already in work");
    assert.ok(!seats.includes("implementer"), "a seat whose notes are all already written and owned by that seat is skipped");
    assert.ok(seats.includes("test-author"), "test-author's note is not yet written, so it must remain");
    assert.ok(seats.includes("declarations-extractor"), "the extractor is still inserted before the remaining test-author seat");
});

test("S18: lockSourceDeferrals defers a shared-mode resumed item with no planner-v1 stage when another writer is present", () => {
    const resumedNoPlanner = { id: "x1", stages: [{ seat: "test-author", phase: "work", writes: true, output: "independent-author-v1" }] };
    const otherWriter = { id: "x2", stages: [{ seat: "planner", phase: "queue", writes: false, output: "planner-v1" }, { seat: "implementer", phase: "work", writes: true, output: "implementer-v1" }] };
    const derivedById = { x1: resumedNoPlanner, x2: otherWriter };
    const result = lockSourceDeferrals(["x1", "x2"], derivedById, "shared");
    assert.deepEqual(result.kept, ["x2"]);
    assert.deepEqual(result.deferred, [{ id: "x1", reason: "no planning stage for lock keys" }]);
});

test("S18: lockSourceDeferrals keeps a resumed item with no planner-v1 stage when it is the run's only writer", () => {
    const resumedNoPlanner = { id: "x1", stages: [{ seat: "test-author", phase: "work", writes: true, output: "independent-author-v1" }] };
    const derivedById = { x1: resumedNoPlanner };
    const result = lockSourceDeferrals(["x1"], derivedById, "shared");
    assert.deepEqual(result.kept, ["x1"]);
    assert.deepEqual(result.deferred, []);
});

test("S18: lockSourceDeferrals is a no-op in per-item mode", () => {
    const resumedNoPlanner = { id: "x1", stages: [{ seat: "test-author", phase: "work", writes: true, output: "independent-author-v1" }] };
    const otherWriter = { id: "x2", stages: [{ seat: "implementer", phase: "work", writes: true, output: "implementer-v1" }] };
    const derivedById = { x1: resumedNoPlanner, x2: otherWriter };
    const result = lockSourceDeferrals(["x1", "x2"], derivedById, "per-item");
    assert.deepEqual(result.kept, ["x1", "x2"]);
    assert.deepEqual(result.deferred, []);
});

// ═══════════════════════════════════════════════════════════════════════════
// S19 — pre-entered mode: waitsFor cleared for every item; S2's in-run
// dependent B becomes cross-run deferred instead. [§4.2 step 7, F-7]
// ═══════════════════════════════════════════════════════════════════════════

test("S19 (integration): pre-entered mode clears waitsFor and turns S2's in-run edge cross-run", () => {
    const result = buildPlanDoc(s2Snapshot(), { now: NOW, entry: "pre-entered" });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    for (const item of result.doc.args.items) {
        assert.deepEqual(item.waitsFor ?? [], []);
    }
    assert.deepEqual(result.doc.args.items.map((it) => it.short), ["aaaaaaaa"]);
    assert.deepEqual(result.doc.args.deferred, [
        { id: B_ID, reason: "blocked by aaaaaaaa until work (cross-run)" },
    ]);
    assert.equal(result.doc.args.entryMode, "pre-entered");
});

// ═══════════════════════════════════════════════════════════════════════════
// S20 — the declarations-extractor is inserted ONLY before a work seat NAMED
// "test-author" that has a non-empty readsExclude. The seat name decides, not a
// note skill; either condition alone must not trigger insertion.
// ═══════════════════════════════════════════════════════════════════════════

function schemaWithSeat(seatExtra, noteExtra, seatName = "reviewer2") {
    return {
        status: "ok", type: "scratch-x", configFingerprint: "fpx", configSource: "per-root",
        notes: [
            { key: "implementation-notes", role: "work", required: true, seat: "implementer" },
            { key: "review-note", role: "work", required: true, seat: seatName, ...noteExtra },
        ],
        seats: [
            { name: "implementer", phase: "work", model: 'sonnet', effort: 'medium', enters: true },
            { name: seatName, phase: "work", after: ["implementer"], ...seatExtra },
        ],
    };
}

test("S20: extractor is NOT inserted when readsExclude is present but the seat is not named test-author", () => {
    const candidate = { id: "z1", short: "z1000000", title: "Z", priority: "high", complexity: 1, type: "scratch-x", role: "queue", parentId: null, traits: [], hasChildren: false, source: "ready" };
    const schemaEntry = schemaWithSeat({ readsExclude: ["implementation-notes"] }, {});
    const result = deriveStages(candidate, schemaEntry, { rulesServed: [{ key: "declarations-extractor", rulesVersion: "1" }], noteOwners: [] });
    assert.ok(!result.stages.some((s) => s.seat === "declarations-extractor"));
});

test("S20: extractor is NOT inserted when the seat is named test-author but readsExclude is empty", () => {
    const candidate = { id: "z2", short: "z2000000", title: "Z", priority: "high", complexity: 1, type: "scratch-x", role: "queue", parentId: null, traits: [], hasChildren: false, source: "ready" };
    const schemaEntry = schemaWithSeat({}, {}, "test-author");
    const result = deriveStages(candidate, schemaEntry, { rulesServed: [{ key: "declarations-extractor", rulesVersion: "1" }], noteOwners: [] });
    assert.ok(!result.stages.some((s) => s.seat === "declarations-extractor"));
});

test("S20 (0024): extractor IS inserted when the seat owns a note declaring independentOf AND readsExclude is non-empty (note has no skill)", () => {
    const candidate = { id: "z3", short: "z3000000", title: "Z", priority: "high", complexity: 1, type: "scratch-x", role: "queue", parentId: null, traits: [], hasChildren: false, source: "ready" };
    const schemaEntry = schemaWithSeat({ readsExclude: ["implementation-notes"] }, { independentOf: ["implementer"] });
    const result = deriveStages(candidate, schemaEntry, { rulesServed: [{ key: "declarations-extractor", rulesVersion: "1" }], noteOwners: [] });
    assert.ok(result.stages.some((s) => s.seat === "declarations-extractor" && s.inserted === true));
});

// ═══════════════════════════════════════════════════════════════════════════
// S21 — determinism: same snapshot + flags -> byte-identical stdout; the lib
// never reads the clock or randomness. [master §3.1, Appendix C "Determinism"]
// ═══════════════════════════════════════════════════════════════════════════

test("S21: buildPlanDoc is byte-identical across two runs of the same snapshot and flags", () => {
    const snap = mixedTypesFixture();
    const doc1 = buildPlanDoc(clone(snap), { now: NOW });
    const doc2 = buildPlanDoc(clone(snap), { now: NOW });
    assert.equal(doc1.ok, true);
    assert.equal(doc2.ok, true);
    assert.equal(JSON.stringify(doc1.doc), JSON.stringify(doc2.doc));
});

test("S21: buildPlanDoc output does not depend on the input candidates' array order", () => {
    const snap = mixedTypesFixture();
    const permuted = clone(snap);
    permuted.candidates = [...snap.candidates].reverse();
    const doc1 = buildPlanDoc(clone(snap), { now: NOW });
    const doc2 = buildPlanDoc(permuted, { now: NOW });
    assert.equal(doc1.ok, true);
    assert.equal(doc2.ok, true);
    assert.equal(JSON.stringify(doc1.doc), JSON.stringify(doc2.doc));
});

test("S21: CLI plan produces byte-identical stdout across two invocations with the same --now", () => {
    const snap = loadFixture("independent-two.json");
    const res1 = runCli(["plan", "--now", NOW], { input: JSON.stringify(snap) });
    const res2 = runCli(["plan", "--now", NOW], { input: JSON.stringify(snap) });
    assert.equal(res1.status, 0, res1.stderr);
    assert.equal(res2.status, 0, res2.stderr);
    assert.equal(res1.stdout, res2.stdout);
});

test("S21: run-planner-lib.mjs source contains no Date.now(), Math.random(), or no-arg new Date()", () => {
    const text = readFileSync(LIB_PATH, "utf8");
    assert.ok(!text.includes("Date.now("), "must not call Date.now()");
    assert.ok(!text.includes("Math.random("), "must not call Math.random()");
    assert.ok(!/new Date\s*\(\s*\)/.test(text), "must not call a no-arg new Date()");
});

// ═══════════════════════════════════════════════════════════════════════════
// S22 — probeFrom: version + marker gating for phase0Hooks; guideline from
// settings precedence; allow flags from permissions.allow. [Appendix C probeFrom]
// ═══════════════════════════════════════════════════════════════════════════

const PLUGIN_JSON_380 = JSON.stringify({ version: "3.8.0" });
const PLUGIN_JSON_3100 = JSON.stringify({ version: "3.10.0" });
const PLUGIN_JSON_379 = JSON.stringify({ version: "3.7.9" });
const BOTH_MARKERS = { subagentStartText: "matcher for 'workflow-subagent' here", phaseGuardText: "if (!input.seatToken) return;" };
const WORKFLOW_PARENT_ONLY = { subagentStartText: "matcher for 'workflow-subagent' here", phaseGuardText: "parent.startsWith('workflow:')" };
const MISSING_ONE_MARKER = { subagentStartText: "matcher for 'workflow-subagent' here", phaseGuardText: "no marker here" };

test("S22: compareVersions orders 3.10.0 after 3.8.0 (not lexicographic)", () => {
    assert.equal(compareVersions("3.10.0", "3.8.0"), 1);
    assert.equal(compareVersions("3.8.0", "3.10.0"), -1);
    assert.equal(compareVersions("3.8.0", "3.8.0"), 0);
});

test("S22: probeFrom — version 3.8.0 with both markers -> phase0Hooks true", () => {
    const result = probeFrom({
        pluginRoot: "/plugin", pluginJsonText: PLUGIN_JSON_380,
        ...BOTH_MARKERS, configYamlText: "", settings: ["{}", "{}", "{}"],
    });
    assert.equal(result.phase0Hooks, true);
});

test("S22: probeFrom — version 3.10.0 with both markers -> phase0Hooks true (version compare, not lexicographic)", () => {
    const result = probeFrom({
        pluginRoot: "/plugin", pluginJsonText: PLUGIN_JSON_3100,
        ...BOTH_MARKERS, configYamlText: "", settings: ["{}", "{}", "{}"],
    });
    assert.equal(result.phase0Hooks, true);
});

test("S22: probeFrom — version 3.7.9 with both markers -> phase0Hooks false (below 3.8.0)", () => {
    const result = probeFrom({
        pluginRoot: "/plugin", pluginJsonText: PLUGIN_JSON_379,
        ...BOTH_MARKERS, configYamlText: "", settings: ["{}", "{}", "{}"],
    });
    assert.equal(result.phase0Hooks, false);
});

test("S22 (D8): probeFrom — version 3.9.0 with the seatToken marker and the subagent marker -> phase0Hooks true", () => {
    const result = probeFrom({
        pluginRoot: "/plugin", pluginJsonText: JSON.stringify({ version: "3.9.0" }),
        ...BOTH_MARKERS, configYamlText: "", settings: ["{}", "{}", "{}"],
    });
    assert.equal(result.phase0Hooks, true);
});

test("S22 (D8): probeFrom — the retired workflow: parent marker alone no longer proves phase0Hooks", () => {
    const result = probeFrom({
        pluginRoot: "/plugin", pluginJsonText: PLUGIN_JSON_380,
        ...WORKFLOW_PARENT_ONLY, configYamlText: "", settings: ["{}", "{}", "{}"],
    });
    assert.equal(result.phase0Hooks, false);
});

test("S22 (D8): probeFrom — serverCompat is null when absent and passes a supplied warning through verbatim", () => {
    const base = { pluginRoot: "/plugin", pluginJsonText: PLUGIN_JSON_380, ...BOTH_MARKERS, configYamlText: "", settings: ["{}", "{}", "{}"] };
    assert.equal(probeFrom(base).serverCompat, null);
    const warning = "server 3.9.0 is older than the plugin floor";
    assert.equal(probeFrom({ ...base, serverCompat: warning }).serverCompat, warning);
});

test("S22: probeFrom — version 3.8.0 with a missing marker -> phase0Hooks false", () => {
    const result = probeFrom({
        pluginRoot: "/plugin", pluginJsonText: PLUGIN_JSON_380,
        ...MISSING_ONE_MARKER, configYamlText: "", settings: ["{}", "{}", "{}"],
    });
    assert.equal(result.phase0Hooks, false);
});

test("S22: probeFrom — workflowSizeGuideline takes the first defined value across local, project, user settings (settings are raw JSON text per file)", () => {
    const result = probeFrom({
        pluginRoot: "/plugin", pluginJsonText: PLUGIN_JSON_380,
        ...BOTH_MARKERS, configYamlText: "",
        settings: ["{}", JSON.stringify({ workflowSizeGuideline: "large" }), JSON.stringify({ workflowSizeGuideline: "medium" })],
    });
    assert.equal(result.workflowSizeGuideline, "large");
});

test("S22: probeFrom — workflowSizeGuideline falls through to user settings when local and project are silent", () => {
    const result = probeFrom({
        pluginRoot: "/plugin", pluginJsonText: PLUGIN_JSON_380,
        ...BOTH_MARKERS, configYamlText: "",
        settings: ["{}", "{}", JSON.stringify({ workflowSizeGuideline: "medium" })],
    });
    assert.equal(result.workflowSizeGuideline, "medium");
});

test("S22: probeFrom — workflowSizeGuideline is null when no settings file defines it", () => {
    const result = probeFrom({
        pluginRoot: "/plugin", pluginJsonText: PLUGIN_JSON_380,
        ...BOTH_MARKERS, configYamlText: "", settings: ["{}", "{}", "{}"],
    });
    assert.equal(result.workflowSizeGuideline, null);
});

test("S22: probeFrom — allow flags reflect permissions.allow entries; empty settings -> all false", () => {
    const allAllowed = probeFrom({
        pluginRoot: "/plugin", pluginJsonText: PLUGIN_JSON_380,
        ...BOTH_MARKERS, configYamlText: "",
        settings: [
            JSON.stringify({
                permissions: {
                    allow: [
                        "Workflow(task-orchestrator:implement-wave)",
                        "mcp__mcp-task-orchestrator__*",
                        "Bash(git:*)",
                        "Bash(node:*)",
                    ],
                },
            }),
            "{}",
            "{}",
        ],
    });
    assert.equal(allAllowed.allow.workflow, true);
    assert.equal(allAllowed.allow.mcp, true);
    assert.equal(allAllowed.allow.bashGit, true);
    assert.equal(allAllowed.allow.bashNode, true);

    const noneAllowed = probeFrom({
        pluginRoot: "/plugin", pluginJsonText: PLUGIN_JSON_380,
        ...BOTH_MARKERS, configYamlText: "", settings: ["{}", "{}", "{}"],
    });
    assert.equal(noneAllowed.allow.workflow, false);
    assert.equal(noneAllowed.allow.mcp, false);
    assert.equal(noneAllowed.allow.bashGit, false);
    assert.equal(noneAllowed.allow.bashNode, false);
});

test("S22: probeFrom returns pluginVersion and pluginRoot verbatim", () => {
    const result = probeFrom({
        pluginRoot: "/some/plugin/root", pluginJsonText: PLUGIN_JSON_380,
        ...BOTH_MARKERS, configYamlText: "", settings: ["{}", "{}", "{}"],
    });
    assert.equal(result.pluginRoot, "/some/plugin/root");
    assert.equal(result.pluginVersion, "3.8.0");
});

test("S22 (CLI): probe subcommand exits 0 and emits phase0Hooks/allow fields", () => {
    const res = runCli(["probe", "--plugin-root", HERE, "--no-server-check"]);
    assert.equal(res.status, 0, res.stderr);
    const parsed = JSON.parse(res.stdout);
    assert.ok("phase0Hooks" in parsed);
    assert.ok("allow" in parsed);
});

// ═══════════════════════════════════════════════════════════════════════════
// Probes: maxItems 0, role "Work" (wrong case), duplicate id in ready+work,
// absent vs [] traits, backslash repoRoot -> forward slashes.
// ═══════════════════════════════════════════════════════════════════════════

test("Probe: --max-items 0 is invalid input (exit 2)", () => {
    const snap = loadFixture("independent-two.json");
    const res = runCli(["plan", "--max-items", "0"], { input: JSON.stringify(snap) });
    assert.equal(res.status, 2);
});

test("Probe: a candidate role 'Work' (wrong case) fails validateSnapshot", () => {
    const snap = loadFixture("independent-two.json");
    snap.candidates[0].role = "Work";
    const result = validateSnapshot(snap);
    assert.equal(result.ok, false);
    assert.ok(result.errors.length > 0);
});

test("Probe: the same id present in both ready and work collapses to one item, not an error", () => {
    const dupId = "dddddddd-1111-4111-8111-111111111111";
    const snap = baseSnapshot({
        candidates: [
            plainCandidate({ id: dupId, short: "dddddddd", role: "queue", source: "ready" }),
            plainCandidate({ id: dupId, short: "dddddddd", role: "work", source: "work" }),
        ],
        schemas: { [dupId]: plainSchema() },
    });
    const validation = validateSnapshot(snap);
    assert.equal(validation.ok, true, JSON.stringify(validation.errors));
    const result = buildPlanDoc(snap, { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.equal(result.doc.args.items.filter((it) => it.id === dupId).length, 1);
});

test("Probe: absent traits behaves identically to traits: [] downstream", () => {
    const idNoTraits = "e2000000-0000-4000-8000-000000000000";
    const idEmptyTraits = "e3000000-0000-4000-8000-000000000000";
    const candNoTraits = plainCandidate({ id: idNoTraits, short: "e2000000" });
    delete candNoTraits.traits;
    const candEmptyTraits = plainCandidate({ id: idEmptyTraits, short: "e3000000" });
    candEmptyTraits.traits = [];

    const snapA = baseSnapshot({ candidates: [candNoTraits], schemas: { [idNoTraits]: plainSchema() } });
    const snapB = baseSnapshot({ candidates: [candEmptyTraits], schemas: { [idEmptyTraits]: plainSchema() } });

    const resultA = buildPlanDoc(snapA, { now: NOW });
    const resultB = buildPlanDoc(snapB, { now: NOW });
    assert.equal(resultA.ok, true, JSON.stringify(resultA.errors));
    assert.equal(resultB.ok, true, JSON.stringify(resultB.errors));
    assert.deepEqual(resultA.doc.args.items[0].traits, []);
    assert.deepEqual(resultB.doc.args.items[0].traits, []);
});

test("Probe: a backslashed git.repoRoot never leaks a backslash into item worktree paths", () => {
    const snap = loadFixture("independent-two.json");
    snap.git.repoRoot = "C:\\repo";
    const result = buildPlanDoc(snap, { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    for (const item of result.doc.args.items) {
        assert.ok(!item.worktree.includes("\\"), `worktree must be forward-slashed: ${item.worktree}`);
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// Follow-up (reviewer's test-independence-audit, keys=["test-independence-audit"]).
// Oracles: b2-dispatch-contract.md Appendix C, b2-b3-front-door.md §3.1/§3.4, B1 plan §3.1.
// Reds against HEAD are expected here (implementer concurrently fixing B1-B4/O4/O7);
// they are reported, never weakened.
// ═══════════════════════════════════════════════════════════════════════════

// ── (1) CLI `plan` without --now uses the CLI clock; runId embeds yyyymmddHHMM (UTC) close
//        to wall-clock time; `validate` on the resulting doc exits 0. [Appendix C "--now defaults
//        to the CLI clock"; assembleArgs runId = r-<yyyymmddHHMM UTC of now>-<items[0].short>]

test("(1) CLI plan without --now: runId's UTC yyyymmddHHMM is within a minute of wall-clock time; format ^r-\\d{12}-[0-9a-f]{8}$; validate exits 0", () => {
    const before = new Date();
    const snap = loadFixture("independent-two.json");
    const res = runCli(["plan"], { input: JSON.stringify(snap) }); // no --now
    const after = new Date();
    assert.equal(res.status, 0, res.stderr);
    const doc = JSON.parse(res.stdout);
    assert.match(doc.args.runId, /^r-\d{12}-[0-9a-f]{8}$/);

    const ts = doc.args.runId.slice(2, 14);
    const y = Number(ts.slice(0, 4));
    const mo = Number(ts.slice(4, 6));
    const d = Number(ts.slice(6, 8));
    const h = Number(ts.slice(8, 10));
    const mi = Number(ts.slice(10, 12));
    const parsedMs = Date.UTC(y, mo - 1, d, h, mi, 0);
    // Minute-truncation can put the embedded timestamp up to 59s before generation time;
    // allow slack for that plus test/process overhead on both sides.
    assert.ok(
        parsedMs >= before.getTime() - 65000 && parsedMs <= after.getTime() + 5000,
        `runId timestamp ${ts} (${new Date(parsedMs).toISOString()}) not within a minute of wall clock [${before.toISOString()}, ${after.toISOString()}]`
    );

    const validateRes = runCli(["validate"], { input: JSON.stringify(doc) });
    assert.equal(validateRes.status, 0, validateRes.stderr);
});

// ── (2) S18 'nothing to run': an item whose every seat's notes are already written under that
//        seat has nothing left to run and is EXCLUDED with reason 'nothing to run'
//        (not admitted, not deferred); a co-admitted sibling still satisfies args.items minItems 1;
//        with only such items, the run refuses (args:null, the existing zero-admitted shape).

const NOTHING_TO_RUN_ID = "9a000000-0000-4000-8000-000000000000";
const OTHER_ADMITTED_ID = "9b000000-0000-4000-8000-000000000000";

function fullyResumedNoteOwners() {
    return [
        ownerRow("diagnosis", "planner"),
        ownerRow("test-plan", "planner"),
        ownerRow("implementation-notes", "implementer"),
        ownerRow("test-manifest", "test-author"),
    ];
}

test("(2) deriveStages on a fully-resumed item (every seat's notes already written) yields zero stages, exclude:'nothing to run'", () => {
    const candidate = bugFixLikeCandidate({ id: NOTHING_TO_RUN_ID, short: "9a000000", parentId: null, role: "work", source: "work" });
    const schemaEntry = bugFixLikeSchema();
    const result = deriveStages(candidate, schemaEntry, {
        rulesServed: [{ key: "declarations-extractor", rulesVersion: "1" }],
        noteOwners: fullyResumedNoteOwners(),
    });
    assert.deepEqual(result.stages, []);
    assert.equal(result.exclude, "nothing to run");
});

function nothingToRunSnapshot({ withSibling }) {
    const candidates = [bugFixLikeCandidate({ id: NOTHING_TO_RUN_ID, short: "9a000000", parentId: null, role: "work", source: "work" })];
    const schemas = { [NOTHING_TO_RUN_ID]: bugFixLikeSchema() };
    const noteOwners = { [NOTHING_TO_RUN_ID]: fullyResumedNoteOwners() };
    if (withSibling) {
        candidates.push(plainCandidate({ id: OTHER_ADMITTED_ID, short: "9b000000" }));
        schemas[OTHER_ADMITTED_ID] = plainSchema();
    }
    return baseSnapshot({
        rulesServed: [{ key: "declarations-extractor", rulesVersion: "1" }, { key: "commit-discipline", rulesVersion: "1" }],
        candidates, schemas, noteOwners,
    });
}

test("(2) integration: a fully-resumed item is excluded 'nothing to run'; a co-admitted sibling still satisfies args.items minItems 1", () => {
    const result = buildPlanDoc(nothingToRunSnapshot({ withSibling: true }), { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual(result.doc.args.items.map((it) => it.short), ["9b000000"]);
    assert.ok(result.doc.args.items.length >= 1);
    assert.ok(result.doc.meta.excluded.some((e) => e.id === NOTHING_TO_RUN_ID && e.reason === "nothing to run"));
});

test("(2) integration: with ONLY a fully-resumed item, the run refuses (args:null, zero admitted)", () => {
    const result = buildPlanDoc(nothingToRunSnapshot({ withSibling: false }), { now: NOW });
    assert.equal(result.ok, false);
    assert.equal(result.doc?.args ?? null, null);
});

// ── (3) Placeholder substitution rules, corrected per Appendix C's own text: "`<worktree>`
//        substituted only in shared mode" and "`project.scratchDir` = `<scratchpad>/run-wave/<runId>`"
//        where `<scratchpad>` is the session scratchpad ROOT (`opts.scratchpad`, where the gradle
//        lock helper lives) — never `scratchDir` itself. So: shared mode substitutes `<worktree>`
//        with the shared feature worktree; per-item mode LEAVES `<worktree>` literal (each seat
//        substitutes its own item worktree at dispatch time) and must not leak any one item's
//        worktree path into the shared project.* fields; both modes substitute `<scratchpad>`
//        with the scratchpad root, and `project.scratchDir` is built from that root.

function placeholderProfile() {
    return {
        shell: "bash",
        verify: [{ name: "compile", command: "cd <worktree> && node --check . && cat <scratchpad>/notes.txt", seats: ["implementer"] }],
        searchScope: ["<worktree>/current/src", "<scratchpad>/notes"],
        worktreeRoot: ".claude/worktrees",
        branchPrefix: { shared: "feat/", perItem: "fix/" },
        maxItems: 5,
    };
}

test("(3) shared mode: <worktree> is substituted with the shared feature worktree; <scratchpad> is substituted with the scratchpad ROOT (never scratchDir); project.scratchDir = <root>/run-wave/<runId>", () => {
    const parentId = "9c000000-0000-4000-8000-000000000000";
    const scratchpadRoot = "/scratch/run";
    const snap = baseSnapshot({
        ancestorId: parentId,
        candidates: [
            plainCandidate({ id: "9d000000-0000-4000-8000-000000000000", short: "9d000000", parentId }),
            plainCandidate({ id: "9e000000-0000-4000-8000-000000000000", short: "9e000000", parentId }),
        ],
        schemas: {
            "9d000000-0000-4000-8000-000000000000": plainSchema(),
            "9e000000-0000-4000-8000-000000000000": plainSchema(),
        },
        parents: { [parentId]: { role: "work", canAdvance: true, missing: [] } },
        profile: placeholderProfile(),
    });
    const result = buildPlanDoc(snap, { now: NOW, mode: "shared", scratchpad: scratchpadRoot });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    const doc = result.doc;

    const worktrees = new Set(doc.args.items.map((it) => it.worktree));
    assert.equal(worktrees.size, 1, "shared mode must use one worktree for every admitted item");
    const sharedWorktree = [...worktrees][0];

    // The fixture command carries BOTH placeholders on one line; each array entry in
    // searchScope carries only one. Check each string for the placeholders it could plausibly
    // contain, not that every entry contains both substituted values.
    for (const v of doc.args.project.verify ?? []) {
        assert.ok(!v.command.includes("<worktree>"), `shared mode must substitute <worktree>: ${v.command}`);
        assert.ok(!v.command.includes("<scratchpad>"), `<scratchpad> must be substituted: ${v.command}`);
    }
    assert.ok(
        (doc.args.project.verify ?? []).some((v) => v.command.includes(sharedWorktree)),
        "shared mode must substitute the shared worktree path into at least one verify command"
    );
    const searchScope = doc.args.project.searchScope ?? [];
    for (const s of searchScope) {
        assert.ok(!s.includes("<worktree>"), `shared mode must substitute <worktree>: ${s}`);
        assert.ok(!s.includes("<scratchpad>"), `<scratchpad> must be substituted: ${s}`);
    }
    assert.ok(searchScope.some((s) => s.includes(sharedWorktree)), "shared mode must substitute the shared worktree path into searchScope");
    assert.ok(searchScope.some((s) => s.includes(scratchpadRoot)), "the scratchpad root must be substituted into searchScope");

    assert.equal(doc.args.project.scratchDir, `${scratchpadRoot}/run-wave/${doc.args.runId}`);
});

test("(3) per-item mode: <worktree> is left literal for seats to substitute (no item worktree leaks in); <scratchpad> is still substituted with the scratchpad ROOT; project.scratchDir = <root>/run-wave/<runId>", () => {
    const scratchpadRoot = "/scratch/run";
    const snap = baseSnapshot({
        candidates: [plainCandidate({ id: "9f000000-0000-4000-8000-000000000000", short: "9f000000" })],
        schemas: { "9f000000-0000-4000-8000-000000000000": plainSchema() },
        profile: placeholderProfile(),
    });
    const result = buildPlanDoc(snap, { now: NOW, mode: "per-item", scratchpad: scratchpadRoot });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    const doc = result.doc;
    const itemWorktree = doc.args.items[0].worktree;

    for (const v of doc.args.project.verify ?? []) {
        assert.ok(!v.command.includes(itemWorktree), `per-item mode must not leak the item's own worktree path: ${v.command}`);
        assert.ok(!v.command.includes("<scratchpad>"), `<scratchpad> must be substituted: ${v.command}`);
    }
    assert.ok(
        (doc.args.project.verify ?? []).some((v) => v.command.includes("<worktree>")),
        "per-item mode must leave <worktree> literal in at least one verify command"
    );
    const searchScope = doc.args.project.searchScope ?? [];
    for (const s of searchScope) {
        assert.ok(!s.includes(itemWorktree), `per-item mode must not leak the item's own worktree path: ${s}`);
        assert.ok(!s.includes("<scratchpad>"), `<scratchpad> must be substituted: ${s}`);
    }
    assert.ok(searchScope.some((s) => s.includes("<worktree>")), "per-item mode must leave <worktree> literal in searchScope");
    assert.ok(searchScope.some((s) => s.includes(scratchpadRoot)), "the scratchpad root must be substituted into searchScope");

    assert.equal(doc.args.project.scratchDir, `${scratchpadRoot}/run-wave/${doc.args.runId}`);
});

// ── (4) the extractor stage takes the extraction class; a profile still carrying defaultModels
//        gets one warning and the key is ignored; every stage dispatch carries model AND effort.

test("(4) the declarations-extractor stage dispatch is the extraction policy class", () => {
    const snap = mixedTypesFixture();
    const candidate = snap.candidates[0];
    const schemaEntry = snap.schemas[candidate.id];
    const result = deriveStages(candidate, schemaEntry, { rulesServed: snap.rulesServed, noteOwners: [] });
    const extractor = result.stages.find((s) => s.seat === "declarations-extractor");
    assert.ok(extractor, "extractor stage must be present");
    assert.deepEqual({ model: extractor.dispatch.model, effort: extractor.dispatch.effort }, cls("extraction"));
});

test("(4) a profile carrying defaultModels gets one warning and its values are ignored", () => {
    const snap = mixedTypesFixture();
    const plain = buildPlanDoc(snap, { now: NOW });
    const legacy = buildPlanDoc({ ...snap, profile: { ...snap.profile, defaultModels: { queue: "haiku", work: "haiku", extractor: "haiku+max" } } }, { now: NOW });
    assert.equal(plain.ok, true);
    assert.equal(legacy.ok, true);
    const hits = legacy.doc.meta.warnings.filter((w) => w.includes("defaultModels"));
    assert.equal(hits.length, 1, JSON.stringify(legacy.doc.meta.warnings));
    assert.ok(!plain.doc.meta.warnings.some((w) => w.includes("defaultModels")));
    assert.deepEqual(legacy.doc.args.items.map((i) => i.stages.map((s) => s.dispatch)), plain.doc.args.items.map((i) => i.stages.map((s) => s.dispatch)));
});

test("(4) AC2: every stage dispatch in every fixture plan carries a model and an effort", () => {
    // schema-free.json is left out: its only item declares no seats, so it plans nothing (decision 0024).
    for (const name of ["independent-two.json", "mixed-types.json", "per-item-overlap.json", "in-run-edge-shared.json"]) {
        const res = buildPlanDoc(loadFixture(name), { now: NOW });
        assert.equal(res.ok, true, `${name}: ${JSON.stringify(res.errors)}`);
        for (const item of res.doc.args.items) {
            for (const stage of item.stages) {
                assert.equal(typeof stage.dispatch.model, "string", `${name} ${stage.seat} model`);
                assert.equal(typeof stage.dispatch.effort, "string", `${name} ${stage.seat} effort`);
            }
        }
    }
});

// ── (5) classifyEdge's cross-run reason names the blocker's 8-hex short, never the full UUID.

test("(5) classifyEdge cross-run reason uses the blocker's 8-hex short, never the full UUID", () => {
    const fullId = "12345678-90ab-4cde-8fed-cba098765432";
    const edge = { itemId: fullId, role: "review", effectiveUnblockRole: "terminal", satisfied: false };
    const result = classifyEdge(edge, { runIds: new Set([fullId]), mode: "shared", milestone: null });
    assert.equal(result.class, "cross-run");
    assert.ok(result.reason.includes("12345678"), result.reason);
    assert.ok(!result.reason.includes(fullId), result.reason);
});

// ── (6) O1 (4.0): resume-skip requires the note's owner seat to be THIS seat;
//        a note owned by a DIFFERENT seat must not skip the seat.

test("(6) O1: a note owned by a DIFFERENT seat does not skip this item's implementer seat", () => {
    const snap = mixedTypesFixture();
    const candidate = { ...snap.candidates[0], role: "work", source: "work" };
    const schemaEntry = snap.schemas[candidate.id];
    const noteOwners = [ownerRow("implementation-notes", "test-author")]; // wrong owner seat
    const result = deriveStages(candidate, schemaEntry, { rulesServed: snap.rulesServed, noteOwners, profile: snap.profile });
    const seats = result.stages.map((s) => s.seat);
    assert.ok(seats.includes("implementer"), "a note owned by another seat must not count as this seat's resume");
});

// ── (7) O9 (tightened S5): resolveDispatch's agent is exactly null, never undefined, when the
//        profile declares agent: null.

test("(7) O9: resolveDispatch's agent is strictly null (never undefined) when the profile declares agent: null", () => {
    const schemaEntry = { dispatchBySeat: { work: { "test-author": { agent: null, model: "sonnet" } } } };
    const result = resolveDispatch(schemaEntry, "test-author", "work", { enters: false, implicitOwner: false });
    assert.equal(result.agent, null);
    assert.notEqual(result.agent, undefined);
    assert.ok(Object.prototype.hasOwnProperty.call(result, "agent"), "agent key must be present on the result, not omitted");
});

// ═══════════════════════════════════════════════════════════════════════════
// Appendix E (container-review fixes, review-checklist 36b3419f on 5d33ea27).
// BLIND per the same rule as the rest of this file: written from
// b2-dispatch-contract.md Appendix E (E1, E3, E5) only, never from
// run-planner-lib.mjs / run-planner.mjs source. E5 scopes this file to exactly:
// validateSnapshot's two new error strings; `plan` exit 3 + message for the
// <scratchpad> case; `plan` exit 3 for --worktree/--branch in per-item mode;
// --worktree without --branch exit 3; assembleArgs' shared-mode worktree/branch
// override (normalized) and meta.worktreesToCreate empty-vs-non-empty depending
// on snap.git.worktrees[path]. The override/worktreesToCreate scenarios are
// driven through the `plan` CLI rather than a direct assembleArgs(snap, planned,
// opts) unit call: Appendix C never publishes the internal shape of `planned`
// (only assembleArgs' own opts/output contract), and `plan`'s frozen call chain
// (Appendix C) routes through assembleArgs, so a CLI-level assertion exercises
// the same frozen behaviour without guessing an unpublished internal shape.
// ═══════════════════════════════════════════════════════════════════════════

test("E1: validateSnapshot rejects an empty git.repoRoot with the exact frozen error string", () => {
    const snap = baseSnapshot({ git: { originMain: "e77c3e85", repoRoot: "", worktrees: {} } });
    const result = validateSnapshot(snap);
    assert.equal(result.ok, false);
    assert.ok(result.errors.includes("git.repoRoot must be a non-empty string"), JSON.stringify(result.errors));
});

test("E1: validateSnapshot rejects a non-plain-object profile (an array) with the exact frozen error string", () => {
    const snap = baseSnapshot({ profile: ["not", "a", "plain", "object"] });
    const result = validateSnapshot(snap);
    assert.equal(result.ok, false);
    assert.ok(result.errors.includes("profile must be an object"), JSON.stringify(result.errors));
});

test("E1: plan CLI refuses (exit 3) when --scratchpad is absent but a profile verify command uses the <scratchpad> literal", () => {
    const base = loadFixture("independent-two.json");
    const snap = {
        ...base,
        profile: {
            ...base.profile,
            verify: [{ name: "compile-self-check", command: "<scratchpad>/gradle-locked.ps1 -Worktree x" }],
        },
    };
    const res = runCli(["plan"], { input: JSON.stringify(snap) }); // no --scratchpad
    assert.equal(res.status, 3);
    const combined = `${res.stdout}\n${res.stderr}`;
    assert.ok(
        combined.includes("plan: --scratchpad is required because the profile uses <scratchpad>"),
        combined
    );
});

test("E3: plan CLI refuses (exit 3) when --worktree/--branch are passed together with --mode per-item", () => {
    const snap = loadFixture("independent-two.json");
    const res = runCli(
        ["plan", "--mode", "per-item", "--worktree", "/repo/.claude/worktrees/custom", "--branch", "feat/custom"],
        { input: JSON.stringify(snap) }
    );
    assert.equal(res.status, 3);
    const combined = `${res.stdout}\n${res.stderr}`;
    assert.ok(
        combined.includes("plan: --worktree/--branch apply to --mode shared only"),
        combined
    );
});

test("E3: plan CLI refuses (exit 3) when --worktree is passed without --branch (shared mode)", () => {
    const snap = loadFixture("independent-two.json");
    const res = runCli(
        ["plan", "--mode", "shared", "--worktree", "/repo/.claude/worktrees/custom"],
        { input: JSON.stringify(snap) }
    );
    assert.equal(res.status, 3);
});

test("E3: shared-mode --worktree/--branch override replaces every item's worktree/branch, normalizing a backslashed path", () => {
    const snap = loadFixture("in-run-edge-shared.json");
    const res = runCli(
        [
            "plan", "--now", NOW, "--mode", "shared",
            "--worktree", "C:\\repo\\shared-wt",
            "--branch", "feat/shared-override",
        ],
        { input: JSON.stringify(snap) }
    );
    assert.equal(res.status, 0, res.stderr);
    const doc = JSON.parse(res.stdout);
    assert.equal(doc.args.items.length, 2);
    for (const item of doc.args.items) {
        assert.equal(item.worktree, "C:/repo/shared-wt", JSON.stringify(item));
        assert.equal(item.branch, "feat/shared-override", JSON.stringify(item));
    }
});

test("E3: meta.worktreesToCreate contains the shared override pair when snap.git.worktrees does not have that path", () => {
    const base = loadFixture("in-run-edge-shared.json");
    const overridePath = "/repo/custom-shared-wt";
    const overrideBranch = "feat/custom-shared";
    const snap = { ...base, git: { ...base.git, worktrees: {} } };
    const res = runCli(
        ["plan", "--now", NOW, "--mode", "shared", "--worktree", overridePath, "--branch", overrideBranch],
        { input: JSON.stringify(snap) }
    );
    assert.equal(res.status, 0, res.stderr);
    const doc = JSON.parse(res.stdout);
    assert.ok(
        doc.meta.worktreesToCreate.some((w) => w.path === overridePath && w.branch === overrideBranch),
        JSON.stringify(doc.meta.worktreesToCreate)
    );
});

test("E3: meta.worktreesToCreate is empty when snap.git.worktrees already has the shared override path", () => {
    const base = loadFixture("in-run-edge-shared.json");
    const overridePath = "/repo/custom-shared-wt";
    const overrideBranch = "feat/custom-shared";
    const snap = {
        ...base,
        git: { ...base.git, worktrees: { [overridePath]: { branch: overrideBranch, head: "abc1234" } } },
    };
    const res = runCli(
        ["plan", "--now", NOW, "--mode", "shared", "--worktree", overridePath, "--branch", overrideBranch],
        { input: JSON.stringify(snap) }
    );
    assert.equal(res.status, 0, res.stderr);
    const doc = JSON.parse(res.stdout);
    assert.deepEqual(doc.meta.worktreesToCreate, []);
});

// ═══════════════════════════════════════════════════════════════════════════
// S5 — validateSnapshot: snap.probe must be an object. Absent, null, an array,
// or any non-object value is invalid with the exact error 'probe must be an
// object'; a plain object (even {}) passes. [D3, plans/fix-config-sync-busy.md]
// Blind regression: oracle is the brief's D3 text, not validateSnapshot's
// current behavior. Red-proof: today validateSnapshot accepts a missing probe
// (no such error appears), so these assertions fail against unfixed code.
// ═══════════════════════════════════════════════════════════════════════════

test("S5: validateSnapshot — a snapshot with no probe field is invalid with the exact error 'probe must be an object'", () => {
    const snap = baseSnapshot();
    delete snap.probe;
    const result = validateSnapshot(snap);
    assert.equal(result.ok, false);
    assert.ok(
        result.errors.includes("probe must be an object"),
        `expected 'probe must be an object' in ${JSON.stringify(result.errors)}`
    );
});

test("S5: validateSnapshot — probe: null is invalid with the exact error 'probe must be an object'", () => {
    const snap = baseSnapshot({ probe: null });
    const result = validateSnapshot(snap);
    assert.equal(result.ok, false);
    assert.ok(
        result.errors.includes("probe must be an object"),
        `expected 'probe must be an object' in ${JSON.stringify(result.errors)}`
    );
});

test("S5: validateSnapshot — probe: [] (an array) is invalid with the exact error 'probe must be an object'", () => {
    const snap = baseSnapshot({ probe: [] });
    const result = validateSnapshot(snap);
    assert.equal(result.ok, false);
    assert.ok(
        result.errors.includes("probe must be an object"),
        `expected 'probe must be an object' in ${JSON.stringify(result.errors)}`
    );
});

test("S5: validateSnapshot — probe: 'x' (a string) is invalid with the exact error 'probe must be an object'", () => {
    const snap = baseSnapshot({ probe: "x" });
    const result = validateSnapshot(snap);
    assert.equal(result.ok, false);
    assert.ok(
        result.errors.includes("probe must be an object"),
        `expected 'probe must be an object' in ${JSON.stringify(result.errors)}`
    );
});

test("S5: validateSnapshot — probe: {} (a plain, even empty, object) passes; no probe error", () => {
    const snap = baseSnapshot({ probe: {} });
    const result = validateSnapshot(snap);
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.ok(!(result.errors ?? []).includes("probe must be an object"));
});

// ═══════════════════════════════════════════════════════════════════════════
// S6 — CLI: a snapshot without probe fails validation (non-zero exit); the
// unchanged fixtures (which already carry probe) still exit 0.
// [D3, plans/fix-config-sync-busy.md]
// ═══════════════════════════════════════════════════════════════════════════

test("S6: CLI plan on a snapshot missing probe exits non-zero", () => {
    const snap = loadFixture("independent-two.json");
    delete snap.probe;
    const res = runCli(["plan"], { input: JSON.stringify(snap) });
    assert.notEqual(res.status, 0, "CLI must reject a snapshot with no probe field");
});

test("S6: CLI plan on the unchanged independent-two.json fixture (which already carries probe) still exits 0", () => {
    const snap = loadFixture("independent-two.json");
    const res = runCli(["plan", "--now", NOW], { input: JSON.stringify(snap) });
    assert.equal(res.status, 0, res.stderr);
});

// ── 1f00ae1e: optional notes + orchestrator-owned delegation-metadata in seat-less schemas ──

function optionalNotesCandidate() {
    return { id: "dddddddd-1111-4111-8111-111111111111", short: "dddddddd", title: "D", priority: "high", complexity: 1, type: "plugin-change", role: "queue", parentId: null, traits: [], hasChildren: false, source: "ready" };
}
function optionalNotesCtx() {
    const snap = loadFixture("independent-two.json");
    return { rulesServed: snap.rulesServed, noteOwners: [], profile: snap.profile };
}

test("1f00ae1e (0024): a seat-less schema is excluded with no declared seats, whatever its notes", () => {
    const schemaEntry = {
        status: "ok", type: "plugin-change", configFingerprint: "fp1", configSource: "per-root",
        notes: [
            { key: "specification", role: "queue", required: true, seat: null },
            { key: "session-tracking", role: "work", required: true, seat: null },
            { key: "delegation-metadata", role: "work", required: false, seat: null },
        ],
    };
    const result = deriveStages(optionalNotesCandidate(), schemaEntry, optionalNotesCtx());
    assert.equal(result.exclude, "no declared seats");
    assert.deepEqual(result.stages, []);
});

test("1f00ae1e: seat-aware schema - an optional seat-owned note sets optionalNotes on that stage, ownership unchanged", () => {
    const schemaEntry = {
        status: "ok", type: "plugin-change", configFingerprint: "fp1", configSource: "per-root",
        seats: [
            { name: "planner", phase: "queue", model: 'opus', effort: 'high' },
            { name: "implementer", phase: "work", model: 'sonnet', effort: 'medium', enters: true },
        ],
        notes: [
            { key: "specification", role: "queue", required: true, seat: "planner" },
            { key: "session-tracking", role: "work", required: true, seat: "implementer" },
            { key: "extra-observations", role: "work", required: false, seat: "implementer" },
        ],
    };
    const result = deriveStages(optionalNotesCandidate(), schemaEntry, optionalNotesCtx());
    const impl = result.stages.find((s) => s.seat === "implementer");
    assert.deepEqual(impl.notes, ["session-tracking", "extra-observations"]);
    assert.deepEqual(impl.optionalNotes, ["extra-observations"]);
    assert.equal("optionalNotes" in result.stages.find((s) => s.seat === "planner"), false);
});

test("1f00ae1e: schema-free item derives no stage and no orchestratorNotes", () => {
    const snap = loadFixture("schema-free.json");
    const candidate = snap.candidates[0];
    const result = deriveStages(candidate, snap.schemas[candidate.id], { rulesServed: snap.rulesServed, noteOwners: [], profile: snap.profile });
    assert.equal(result.schemaFree, true);
    assert.deepEqual(result.stages, []);
    assert.deepEqual(result.orchestratorNotes || [], []);
});

test("1f00ae1e: a note with no required field is NOT optional (stays audited)", () => {
    const schemaEntry = {
        status: "ok", type: "plugin-change", configFingerprint: "fp1", configSource: "per-root",
        seats: [
            { name: "planner", phase: "queue", model: "opus", effort: "high" },
            { name: "implementer", phase: "work", enters: true, model: "sonnet", effort: "medium" },
        ],
        notes: [
            { key: "specification", role: "queue", required: true, seat: "planner" },
            { key: "session-tracking", role: "work", required: true, seat: "implementer" },
            { key: "no-flag", role: "work", seat: "implementer" },
        ],
    };
    const result = deriveStages(optionalNotesCandidate(), schemaEntry, optionalNotesCtx());
    const impl = result.stages.find((s) => s.seat === "implementer");
    assert.deepEqual(impl.notes, ["session-tracking", "no-flag"]);
    assert.equal("optionalNotes" in impl, false);
});

test("(3) <ownedTests> is left literal in both modes (substituted per seat at prompt time, never by plan)", () => {
    for (const mode of ["shared", "per-item"]) {
        const snap = baseSnapshot({
            candidates: [plainCandidate({ id: "a1000000-0000-4000-8000-000000000000", short: "a1000000" })],
            schemas: { "a1000000-0000-4000-8000-000000000000": plainSchema() },
            profile: {
                ...placeholderProfile(),
                verify: [{ name: "owned", command: "node --test <ownedTests>", ownedTestsPattern: "\\.test\\.mjs$", seats: ["implementer"] }],
            },
        });
        const result = buildPlanDoc(snap, { now: NOW, mode, scratchpad: "/scratch/run" });
        assert.equal(result.ok, true, JSON.stringify(result.errors));
        const v = result.doc.args.project.verify.find((e) => e.name === "owned");
        assert.equal(v.command, "node --test <ownedTests>", `${mode}: <ownedTests> must stay literal`);
        assert.equal(v.ownedTestsPattern, "\\.test\\.mjs$");
    }
});

// ---- S13 (58facb39): probeFrom allow.mcp accepts any orchestrator server key ----
// Oracle: task-scope AC4 - allow.mcp is true for any permissions.allow entry mcp__<key>__* whose <key> contains
// the server-segment token 'task-orchestrator' (isOrchestratorServerKey); any other server key is false.

function allowMcpFor(entries) {
    return probeFrom({
        pluginRoot: "/plugin", pluginJsonText: PLUGIN_JSON_380,
        ...BOTH_MARKERS, configYamlText: "",
        settings: [JSON.stringify({ permissions: { allow: entries } }), "{}", "{}"],
    }).allow.mcp;
}

test("S13: probeFrom - mcp__mcp-task-orchestrator-http__* sets allow.mcp true", () => {
    assert.equal(allowMcpFor(["mcp__mcp-task-orchestrator-http__*"]), true);
});

test("S13: probeFrom - mcp__mcp-task-orchestrator__* (stdio key) still sets allow.mcp true", () => {
    assert.equal(allowMcpFor(["mcp__mcp-task-orchestrator__*"]), true);
});

test("S13: probeFrom - a plugin-qualified orchestrator key and the bare key set allow.mcp true", () => {
    assert.equal(allowMcpFor(["mcp__plugin_task-orchestrator_task-orchestrator__*"]), true);
    assert.equal(allowMcpFor(["mcp__task-orchestrator__*"]), true);
});

test("S13: probeFrom - a non-orchestrator server key leaves allow.mcp false", () => {
    assert.equal(allowMcpFor(["mcp__other__*"]), false);
    assert.equal(allowMcpFor(["mcp__tasks__*"]), false);
});

test("S13: probeFrom - an orchestrator entry among unrelated entries is found; unrelated entries alone are not", () => {
    assert.equal(allowMcpFor(["Bash(git:*)", "mcp__other__*", "mcp__mcp-task-orchestrator-http__*"]), true);
    assert.equal(allowMcpFor(["Bash(git:*)", "mcp__other__*", "Workflow(task-orchestrator:implement-wave)"]), false);
});




// -- shared-file edge warning (febaca71) --

const SF_PARENT = "f0000000-0000-4000-8000-0000000000f0";
const SF_A = "a5000000-0000-4000-8000-000000000000";
const SF_B = "b5000000-0000-4000-8000-000000000000";
const BS = String.fromCharCode(92);

function sharedFileSnapshot({ scopes, extra = {} } = {}) {
    return baseSnapshot({
        candidates: [
            plainCandidate({ id: SF_A, short: "a5000000", parentId: SF_PARENT }),
            plainCandidate({ id: SF_B, short: "b5000000", parentId: SF_PARENT }),
        ],
        blocked: [
            { itemId: SF_B, role: "queue", blockType: "dependency", blockedBy: [{ itemId: SF_A, role: "queue", effectiveUnblockRole: "terminal", satisfied: false }] },
        ],
        schemas: { [SF_A]: plainSchema(), [SF_B]: plainSchema() },
        parents: { [SF_PARENT]: { role: "work", canAdvance: true, missing: [] } },
        scopes,
        ...extra,
    });
}

const SF_SCOPES = () => ({
    [SF_A]: { files: ["/repo/docs/x.md"] },
    [SF_B]: { files: ["docs" + BS + "x.md", "y.md"] },
});

const SF_TEXT = "shared-file edge a5000000 -> b5000000: same feature, both scopes name docs/x.md, and b5000000 states no dependency on a5000000 - per-file locks already serialize a shared file in one run; drop the edge unless it is a semantic dependency (record it as \"Depends on a5000000: <reason>\")";

test("shared-file S1: same-feature edge with a shared file warns once and explain shows Warnings:", () => {
    const result = buildPlanDoc(sharedFileSnapshot({ scopes: SF_SCOPES() }), { now: NOW, mode: "shared" });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual(result.doc.meta.warnings, [SF_TEXT]);
    assert.match(explainPlan(result.doc), /Warnings: shared-file edge/);
});

test("shared-file S2: a stated dependsOn (short or upper-case full id) suppresses the warning", () => {
    for (const dep of ["a5000000", SF_A.toUpperCase()]) {
        const scopes = SF_SCOPES();
        scopes[SF_B].dependsOn = [dep];
        const result = buildPlanDoc(sharedFileSnapshot({ scopes }), { now: NOW, mode: "shared" });
        assert.equal(result.ok, true, JSON.stringify(result.errors));
        assert.deepEqual(result.doc.meta.warnings, []);
    }
});

test("shared-file S3: per-item mode never warns", () => {
    const result = buildPlanDoc(sharedFileSnapshot({ scopes: SF_SCOPES() }), { now: NOW, mode: "per-item" });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual(result.doc.meta.warnings, []);
    assert.deepEqual(sharedFileEdgeWarnings(sharedFileSnapshot({ scopes: SF_SCOPES() }), "per-item"), []);
});

test("shared-file S4: no scopes, disjoint files or a glob give no warning and no Warnings: line", () => {
    const cases = [
        undefined,
        { [SF_A]: { files: ["a.md"] }, [SF_B]: { files: ["b.md"] } },
        { [SF_A]: { files: ["docs/*.md"] }, [SF_B]: { files: ["docs/*.md"] } },
    ];
    for (const scopes of cases) {
        const result = buildPlanDoc(sharedFileSnapshot({ scopes }), { now: NOW, mode: "shared" });
        assert.equal(result.ok, true, JSON.stringify(result.errors));
        assert.deepEqual(result.doc.meta.warnings, []);
        assert.doesNotMatch(explainPlan(result.doc), /Warnings:/);
    }
});

test("shared-file S5: validateSnapshot rejects a non-candidate scopes key and non-string-array files", () => {
    const bad = sharedFileSnapshot({ scopes: { "c5000000-0000-4000-8000-000000000000": { files: [] } } });
    assert.ok(validateSnapshot(bad).errors.includes("scopes c5000000-0000-4000-8000-000000000000: not a candidate"));
    const bad2 = sharedFileSnapshot({ scopes: { [SF_A]: { files: "x.md" } } });
    assert.ok(validateSnapshot(bad2).errors.includes(`scopes ${SF_A}: files must be an array of strings`));
    const bad3 = sharedFileSnapshot({ scopes: { [SF_A]: { files: [], dependsOn: 3 } } });
    assert.ok(validateSnapshot(bad3).errors.includes(`scopes ${SF_A}: dependsOn must be an array of strings`));
    assert.ok(validateSnapshot(sharedFileSnapshot({ scopes: [] })).errors.includes("scopes must be an object"));
});


// -- args-v1 serverRunId (cac1bffa D4): optional, UUID-shaped, replaces planDocSlug --

test("D4: a plan built from a snapshot validates against the args-v1 fixture schema without a serverRunId (it is optional) and carries no planDocSlug", () => {
    const argsSchema = loadFixture("args-v1.schema.json");
    const snap = loadFixture("independent-two.json");
    const built = buildPlanDoc(clone(snap), { now: NOW });
    assert.equal(built.ok, true, JSON.stringify(built.errors));
    assert.equal(Object.hasOwn(built.doc.args, "serverRunId"), false, "unbound plan: no serverRunId yet");
    assert.equal(Object.hasOwn(built.doc.args, "planDocSlug"), false);
    assert.deepEqual(validatePlanDoc(built.doc, argsSchema, snap), { ok: true, errors: [] });
});

test("D4: validatePlanDoc accepts a full-UUID serverRunId and rejects an 8-hex prefix, a brace-wrapped UUID and a non-string", () => {
    const argsSchema = loadFixture("args-v1.schema.json");
    const snap = loadFixture("independent-two.json");
    const built = buildPlanDoc(clone(snap), { now: NOW });
    assert.equal(built.ok, true, JSON.stringify(built.errors));
    const withRun = (value) => ({ ...built.doc, args: { ...built.doc.args, serverRunId: value, project: { ...built.doc.args.project, scratchDir: "/tmp/scratch/run-wave/r-x" } } });
    assert.deepEqual(validatePlanDoc(withRun("8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10"), argsSchema, snap), { ok: true, errors: [] });
    for (const bad of ["8f14e45f", "{8f14e45f-ceea-4672-8a3e-5e8f4a9b7c10}", 12345]) {
        const result = validatePlanDoc(withRun(bad), argsSchema, snap);
        assert.equal(result.ok, false, JSON.stringify(bad));
        assert.ok(result.errors.some((e) => e.includes("serverRunId")), `error names serverRunId for ${JSON.stringify(bad)}: ${JSON.stringify(result.errors)}`);
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// Item ad3429e6 (Method A capacity). BLIND test author: written from the frozen `test-plan` and
// `task-scope` notes (Build D1, AC3) and RunLimits (a non-superseding assign is refused when active
// member seats >= maxActiveSeats; the coordinator is not counted). Scenario ids CAP-S1..CAP-S8 map to
// S1..S8 of that test-plan. n = the number of non-inserted stages over the ADMITTED items, read back
// from the plan doc's own stages[].inserted flags (the declared stage field), never hard-coded.
// ═══════════════════════════════════════════════════════════════════════════

const CAP_PARENT = "e0000000-0000-4000-8000-0000000000ff";
function capId(i) {
    return `e${i}000000-0000-4000-8000-000000000000`;
}
function capShort(i) {
    return `e${i}000000`;
}

// `count` independent bug-fix-like items under one shared parent. `runBudget` is placed on the profile
// verbatim when !== undefined (so a test can pass any value shape).
function capSnapshot(count, runBudget) {
    const candidates = [];
    const schemas = {};
    for (let i = 1; i <= count; i++) {
        candidates.push(bugFixLikeCandidate({ id: capId(i), short: capShort(i), parentId: CAP_PARENT }));
        schemas[capId(i)] = bugFixLikeSchema();
    }
    const snap = baseSnapshot({
        ancestorId: CAP_PARENT,
        rulesServed: [
            { key: "commit-discipline", rulesVersion: "1" },
            { key: "declarations-extractor", rulesVersion: "1" },
        ],
        candidates,
        schemas,
        parents: { [CAP_PARENT]: { role: "work", canAdvance: true, missing: [] } },
    });
    if (runBudget !== undefined) snap.profile = { ...snap.profile, runBudget };
    return snap;
}

function capPlan(snap, opts = {}) {
    return buildPlanDoc(clone(snap), { now: NOW, ...opts });
}
function nonInsertedStages(doc) {
    let n = 0;
    for (const it of doc.args.items) n += it.stages.filter((s) => s.inserted !== true).length;
    return n;
}
function totalStages(doc) {
    return doc.args.items.reduce((n, it) => n + it.stages.length, 0);
}
function capacityDegradations(doc) {
    return (doc.meta.degradations || []).filter((d) => String(d).includes("maxActiveSeats"));
}
// Reads n for an N-item snapshot from a plan built with no budget (stages do not depend on the budget).
function seatCount(count) {
    const base = capPlan(capSnapshot(count));
    assert.equal(base.ok, true, JSON.stringify(base.errors));
    return nonInsertedStages(base.doc);
}

test("CAP-S0 (fixture condition): the fixture items carry an inserted extractor stage and more than one schema seat, so m = n-1 is a real, positive cap", () => {
    const base = capPlan(capSnapshot(2));
    assert.equal(base.ok, true, JSON.stringify(base.errors));
    assert.ok(base.doc.args.items.every((it) => it.stages.some((s) => s.inserted === true)), "every item has an inserted stage");
    assert.ok(totalStages(base.doc) > nonInsertedStages(base.doc), "inserted stages exist, so total > non-inserted");
    assert.ok(nonInsertedStages(base.doc) >= 4, "two bug-fix-like items yield at least 4 schema seats");
});

test("CAP-S1: auto method, maxActiveSeats = n-1 -> Method B with the degradation `method B: runBudget.maxActiveSeats <m> < <n> schema seats` [task-scope D1; RunLimits: n pre-assigns succeed iff n <= max]", () => {
    const n = seatCount(2);
    const m = n - 1;
    const res = capPlan(capSnapshot(2, { maxActiveSeats: m }));
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.doc.meta.method, "B");
    const caps = capacityDegradations(res.doc);
    assert.equal(caps.length, 1, JSON.stringify(res.doc.meta.degradations));
    assert.equal(caps[0], `method B: runBudget.maxActiveSeats ${m} < ${n} schema seats`);
});

test("CAP-S1 (probe): maxActiveSeats = 1 (smallest positive cap) with several seats -> Method B", () => {
    const n = seatCount(2);
    const res = capPlan(capSnapshot(2, { maxActiveSeats: 1 }));
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.doc.meta.method, "B");
    assert.deepEqual(capacityDegradations(res.doc), [`method B: runBudget.maxActiveSeats 1 < ${n} schema seats`]);
});

test("CAP-S2: boundary maxActiveSeats = n -> Method A and no degradation naming maxActiveSeats [RunLimits: refused only when active >= max at assign time]", () => {
    const n = seatCount(2);
    const res = capPlan(capSnapshot(2, { maxActiveSeats: n }));
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.doc.meta.method, "A");
    assert.deepEqual(capacityDegradations(res.doc), []);
});

test("CAP-S2 (probe): maxActiveSeats = n+1 -> Method A, no capacity degradation", () => {
    const n = seatCount(2);
    const res = capPlan(capSnapshot(2, { maxActiveSeats: n + 1 }));
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.doc.meta.method, "A");
    assert.deepEqual(capacityDegradations(res.doc), []);
});

test("CAP-S3: explicit method A with maxActiveSeats < n -> refused; the error carries both numbers and `use --method B` [task-scope D1 error text]", () => {
    const n = seatCount(2);
    const m = n - 1;
    const res = capPlan(capSnapshot(2, { maxActiveSeats: m }), { method: "A" });
    assert.equal(res.ok, false);
    assert.equal(res.refused, true);
    const expected = `runBudget.maxActiveSeats ${m} < ${n} schema seats: Method A pre-assigns every seat; use --method B`;
    assert.ok(res.errors.some((e) => String(e).includes(expected)), JSON.stringify(res.errors));
});

test("CAP-S3 (CLI): `plan --method A` over a snapshot with maxActiveSeats < n exits 3, stdout is the refused doc, stderr names maxActiveSeats", () => {
    const n = seatCount(2);
    const res = runCli(["plan", "--method", "A", "--now", NOW], { input: capSnapshot(2, { maxActiveSeats: n - 1 }) });
    assert.equal(res.status, 3, res.stderr);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.ok, false);
    assert.ok(parsed.errors.some((e) => String(e).includes("maxActiveSeats") && String(e).includes("--method B")), JSON.stringify(parsed.errors));
    assert.ok(res.stderr.includes("maxActiveSeats"), "stderr carries the refusal detail");
});

test("CAP-S3 (CLI, boundary): `plan --method A` with maxActiveSeats = n exits 0 and the doc meta.method is A", () => {
    const n = seatCount(2);
    const res = runCli(["plan", "--method", "A", "--now", NOW], { input: capSnapshot(2, { maxActiveSeats: n }) });
    assert.equal(res.status, 0, res.stderr);
    assert.equal(JSON.parse(res.stdout).meta.method, "A");
});

test("CAP-S3 (CLI, auto): `plan` with no --method and maxActiveSeats < n exits 0 and emits Method B with the capacity degradation", () => {
    const n = seatCount(2);
    const res = runCli(["plan", "--now", NOW], { input: capSnapshot(2, { maxActiveSeats: n - 1 }) });
    assert.equal(res.status, 0, res.stderr);
    const doc = JSON.parse(res.stdout);
    assert.equal(doc.meta.method, "B");
    assert.deepEqual(capacityDegradations(doc), [`method B: runBudget.maxActiveSeats ${n - 1} < ${n} schema seats`]);
});

test("CAP-S4: inserted extractor stages are not counted: non-inserted count = maxActiveSeats while the total is one higher -> Method A", () => {
    const base = capPlan(capSnapshot(1));
    assert.equal(base.ok, true, JSON.stringify(base.errors));
    const n = nonInsertedStages(base.doc);
    const total = totalStages(base.doc);
    assert.equal(total, n + 1, "fixture condition: exactly one inserted stage, so counting inserted stages would see n+1 seats");
    const res = capPlan(capSnapshot(1, { maxActiveSeats: n }));
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.doc.meta.method, "A");
    assert.deepEqual(capacityDegradations(res.doc), []);
    // one below: now the cap binds
    const below = capPlan(capSnapshot(1, { maxActiveSeats: n - 1 }));
    assert.equal(below.doc.meta.method, "B");
});

test("CAP-S5: maxActiveSeats absent / 0 / -1 / string / null -> Method A and no capacity degradation (the open op sends a cap only for a number > 0)", () => {
    const shapes = [
        ["runBudget absent", undefined],
        ["runBudget without maxActiveSeats", { tokens: 1000 }],
        ["maxActiveSeats 0", { maxActiveSeats: 0 }],
        ["maxActiveSeats -1", { maxActiveSeats: -1 }],
        ["maxActiveSeats string 3", { maxActiveSeats: "3" }],
        ["maxActiveSeats null", { maxActiveSeats: null }],
    ];
    for (const [label, runBudget] of shapes) {
        const res = capPlan(capSnapshot(2, runBudget));
        assert.equal(res.ok, true, `${label}: ${JSON.stringify(res.errors)}`);
        assert.equal(res.doc.meta.method, "A", label);
        assert.deepEqual(capacityDegradations(res.doc), [], label);
    }
});

test("CAP-S5 (fixture condition): the same fixture with a positive cap below n does flip the method, so the shapes above are the only difference", () => {
    const n = seatCount(2);
    assert.equal(capPlan(capSnapshot(2, { maxActiveSeats: n - 1 })).doc.meta.method, "B");
});

test("CAP-S6: explicit method B with maxActiveSeats < n -> Method B and no capacity degradation (the caller already chose B)", () => {
    const n = seatCount(2);
    const res = capPlan(capSnapshot(2, { maxActiveSeats: n - 1 }), { method: "B" });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.doc.meta.method, "B");
    assert.deepEqual(capacityDegradations(res.doc), []);
});

test("CAP-S6 (CLI): `plan --method B` with a tight cap exits 0 and adds no capacity degradation", () => {
    const n = seatCount(2);
    const res = runCli(["plan", "--method", "B", "--now", NOW], { input: capSnapshot(2, { maxActiveSeats: n - 1 }) });
    assert.equal(res.status, 0, res.stderr);
    const doc = JSON.parse(res.stdout);
    assert.equal(doc.meta.method, "B");
    assert.deepEqual(capacityDegradations(doc), []);
});

test("CAP-S8: items dropped by the maxItems cap are not counted: maxActiveSeats = admitted-only count -> Method A, while the all-candidates count would bind", () => {
    const full = capPlan(capSnapshot(3));
    assert.equal(full.ok, true, JSON.stringify(full.errors));
    const nAll = nonInsertedStages(full.doc);
    const capped = capPlan(capSnapshot(3), { maxItems: 2 });
    assert.equal(capped.ok, true, JSON.stringify(capped.errors));
    assert.equal(capped.doc.args.items.length, 2, "fixture condition: the cap dropped one item");
    const nAdmitted = nonInsertedStages(capped.doc);
    assert.ok(nAdmitted < nAll, "fixture condition: the dropped item had seats, so nAdmitted < nAll");
    const res = capPlan(capSnapshot(3, { maxActiveSeats: nAdmitted }), { maxItems: 2 });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.equal(res.doc.meta.method, "A");
    assert.deepEqual(capacityDegradations(res.doc), []);
    // and one below the admitted count binds
    const tight = capPlan(capSnapshot(3, { maxActiveSeats: nAdmitted - 1 }), { maxItems: 2 });
    assert.equal(tight.doc.meta.method, "B");
    assert.deepEqual(capacityDegradations(tight.doc), [`method B: runBudget.maxActiveSeats ${nAdmitted - 1} < ${nAdmitted} schema seats`]);
});

test("CAP (probe): the same input planned twice yields the same method and the same degradations", () => {
    const n = seatCount(2);
    const snap = capSnapshot(2, { maxActiveSeats: n - 1 });
    const a = capPlan(snap);
    const b = capPlan(snap);
    assert.equal(a.doc.meta.method, b.doc.meta.method);
    assert.deepEqual(a.doc.meta.degradations, b.doc.meta.degradations);
});

// F1 (feature 416134d6): the plan carries noteLimits only from a snapshot note that has maxLength.
// Oracle: snapshot.md documents schemas[].notes[].maxLength as the integer copied from the schema answer; a note
// without it contributes no limit and a stage with no limited note carries no noteLimits field.
test("F1 (plan level): a snapshot note with maxLength gives its stage noteLimits, a note without it gives none", () => {
    const withLimit = () => {
        const schema = bugFixLikeSchema();
        for (const n of schema.notes) {
            if (n.key === "diagnosis") n.maxLength = 4000;
            if (n.key === "implementation-notes") n.maxLength = 3000;
        }
        return schema;
    };
    const planOf = (schema) => {
        const snap = baseSnapshot({
            candidates: [bugFixLikeCandidate({ id: A_ID, short: "aaaaaaaa", parentId: null })],
            schemas: { [A_ID]: schema },
        });
        const result = buildPlanDoc(snap, { now: NOW });
        assert.equal(result.ok, true, JSON.stringify(result.errors));
        return result.doc.args.items[0].stages;
    };
    const limited = planOf(withLimit());
    assert.deepEqual(limited.find((s) => s.seat === "planner").noteLimits, { diagnosis: 4000 });
    assert.deepEqual(limited.find((s) => s.seat === "implementer").noteLimits, { "implementation-notes": 3000 });
    assert.equal("noteLimits" in limited.find((s) => s.seat === "test-author"), false);
    const unlimited = planOf(bugFixLikeSchema());
    assert.equal(unlimited.some((s) => "noteLimits" in s), false, "no maxLength in the snapshot, no noteLimits on any stage");
});

// ═══════════════════════════════════════════════════════════════════════════
// Rank (decision 0013): the order is next's default order: priority, rank asc (unranked last),
// complexity asc (null last), createdAt asc by parsed instant (absent last), id asc.
// [0013 Decision; the server's claim order]
// ═══════════════════════════════════════════════════════════════════════════

test("T1: orderItems ranks before complexity at equal priority, ranked before unranked", () => {
    const byId = {
        a: { id: "a", priority: "high", complexity: 1, rank: 20 },
        b: { id: "b", priority: "high", complexity: 5, rank: 10 },
        c: { id: "c", priority: "high", complexity: 1 },
    };
    assert.deepEqual(orderItems(["a", "b", "c"], byId, {}), ["b", "a", "c"]);
});

test("T2: orderItems compares createdAt as an instant, not as a string", () => {
    const byId = {
        z1: { id: "z1", priority: "high", complexity: 2, createdAt: "2026-11-27T20:12:40Z" },
        a1: { id: "a1", priority: "high", complexity: 2, createdAt: "2026-11-27T20:12:40.491Z" },
    };
    assert.deepEqual(orderItems(["a1", "z1"], byId, {}), ["z1", "a1"]);
});

test("T3: orderItems puts an absent createdAt last and lets priority beat rank", () => {
    const withDate = { z2: { id: "z2", priority: "high", createdAt: "2026-11-27T20:12:40Z" }, a2: { id: "a2", priority: "high" } };
    assert.deepEqual(orderItems(["a2", "z2"], withDate, {}), ["z2", "a2"]);
    const mixed = { m: { id: "m", priority: "medium", rank: 1 }, h: { id: "h", priority: "high" } };
    assert.deepEqual(orderItems(["m", "h"], mixed, {}), ["h", "m"]);
});

test("T4: orderItems keeps a ranked-later blocker ahead of its dependent (topological first)", () => {
    const byId = {
        blocker: { id: "blocker", priority: "high", rank: 30 },
        dependent: { id: "dependent", priority: "high", rank: 10 },
    };
    const waitsFor = { dependent: [{ item: "blocker", milestone: "implementer" }] };
    assert.deepEqual(orderItems(["dependent", "blocker"], byId, waitsFor), ["blocker", "dependent"]);
});

test("T5: buildPlanDoc keeps the rank-10 item under a size cap of 1, not the lower-complexity one", () => {
    const snap = clone(loadFixture("independent-two.json"));
    // A has complexity 3, B has complexity 1: without rank B is kept.
    snap.candidates.find((c) => c.short === "aaaaaaaa").rank = 10;
    snap.candidates.find((c) => c.short === "bbbbbbbb").rank = 20;
    const result = buildPlanDoc(snap, { now: NOW, maxItems: 1 });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual(result.doc.args.items.map((it) => it.short), ["aaaaaaaa"]);
});

// Exit-code classification (item 9e1f5cde): 2 only for a bad argument, 1 for an internal crash.
test("R1: a filesystem crash while writing --out exits 1 internal error, not 2", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rp-r1-"));
    // --out names an existing directory: the write guard passes, writeFileSync throws EISDIR.
    const res = runCli(["plan", "--out", dir], { input: loadFixture("independent-two.json") });
    assert.equal(res.status, 1, res.stderr);
    assert.equal(JSON.parse(res.stderr.trim().split("\n").pop()).error, "internal error");
    assert.equal(res.stdout, "");
});

test("R2: an unreadable --in path is a bad argument (exit 2, names --in)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rp-r2-"));
    const res = runCli(["plan", "--in", path.join(dir, "missing.json")]);
    assert.equal(res.status, 2, res.stderr);
    const err = JSON.parse(res.stderr.trim().split("\n").pop());
    assert.equal(err.error, "invalid args");
    assert.match(err.detail, /^invalid args: --in /);
});

test("R3: provenance --extra-seats without --item is a bad argument (exit 2, prefixed detail)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rp-r3-"));
    const a = itemFixture({
        short: "aaaaaaaa",
        stages: [{ seat: "implementer", phase: "work", enters: true, writes: true, notes: [], dispatch: { model: "sonnet" }, output: "implementer-v1" }],
        worktree: "/repo/.claude/worktrees/x-aaaaaaaa",
    });
    const doc = { contract: "run-wave/plan-doc-v1", args: planFixture({ items: [a], runId: "r-test-r3" }), meta: { inRunEdges: [] } };
    const result = {
        contract: "implement-wave/result-v1", started: true, runId: "r-test-r3", planDocSlug: "run/r-test-r3",
        items: [{ id: a.id, short: a.short, status: "done", reason: "ok", outputs: {}, stages: [{ seat: "implementer", status: "done", reason: "ok", modelReported: "sonnet", notes: [], commits: { pre: "", post: "" }, files: [] }] }],
        refused: [], deferred: [],
    };
    const planPath = path.join(dir, "plan.json");
    const resultPath = path.join(dir, "result.json");
    writeFileSync(planPath, JSON.stringify(doc));
    writeFileSync(resultPath, JSON.stringify(result));
    const res = runCli(["provenance", "--plan", planPath, "--result", resultPath, "--method", "A", "--turns", "1", "--extra-seats", "x"]);
    assert.equal(res.status, 2, res.stderr);
    const err = JSON.parse(res.stderr.trim().split("\n").pop());
    assert.equal(err.error, "invalid args");
    assert.match(err.detail, /^invalid args: provenance: --extra-seats requires --item/);
    assert.doesNotMatch(err.detail, /invalid args: invalid args/);
});

// A --result that cannot be read is a bad argument on verify and provenance (review finding B1), not a crash on null.
function writeResultFixturePlan(tag) {
    const dir = mkdtempSync(path.join(tmpdir(), `rp-${tag}-`));
    const a = itemFixture({
        short: "aaaaaaaa",
        stages: [{ seat: "implementer", phase: "work", enters: true, writes: true, notes: [], dispatch: { model: "sonnet" }, output: "implementer-v1" }],
        worktree: "/repo/.claude/worktrees/x-aaaaaaaa",
    });
    const doc = { contract: "run-wave/plan-doc-v1", args: planFixture({ items: [a], runId: `r-test-${tag}` }), meta: { inRunEdges: [] } };
    const planPath = path.join(dir, "plan.json");
    writeFileSync(planPath, JSON.stringify(doc));
    return { dir, planPath };
}

function assertBadResultArg(res, resultPath) {
    assert.equal(res.status, 2, res.stderr);
    assert.equal(res.stdout, "");
    const err = JSON.parse(res.stderr.trim().split("\n").pop());
    assert.equal(err.error, "invalid args");
    assert.match(err.detail, /^invalid args: --result .* could not be read as JSON/);
    assert.ok(err.detail.includes(resultPath), err.detail);
    assert.doesNotMatch(err.detail, /invalid args: invalid args/);
}

test("R4: verify with a missing --result file is a bad argument (exit 2, names --result)", () => {
    const { dir, planPath } = writeResultFixturePlan("r4");
    const resultPath = path.join(dir, "missing.json");
    assertBadResultArg(runCli(["verify", "--plan", planPath, "--result", resultPath]), resultPath);
});

test("R5: verify with a --result file that is not JSON is a bad argument (exit 2, names --result)", () => {
    const { dir, planPath } = writeResultFixturePlan("r5");
    const resultPath = path.join(dir, "result.json");
    writeFileSync(resultPath, "this is not json");
    assertBadResultArg(runCli(["verify", "--plan", planPath, "--result", resultPath]), resultPath);
});

test("R6: provenance with a missing --result file is a bad argument (exit 2, names --result)", () => {
    const { dir, planPath } = writeResultFixturePlan("r6");
    const resultPath = path.join(dir, "missing.json");
    assertBadResultArg(runCli(["provenance", "--plan", planPath, "--result", resultPath, "--method", "A", "--turns", "1"]), resultPath);
});
