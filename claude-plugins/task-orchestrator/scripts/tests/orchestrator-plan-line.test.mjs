// The run plan carries the orchestrator's resolved line (args.orchestratorLine) and explain prints it; the tier-2b
// brief points at it. Oracles: the spec's key lists and hooks/lib/orchestrator-binding.mjs's text function and
// prefix constants (never a literal sentence), so a wording change there does not break these tests.
import '../../hooks/tests/hermetic-home.mjs';
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { buildPlanDoc, explainPlan, validateSnapshot, validatePlanDoc, planOrchestratorLine } from "../run-planner-lib.mjs";
import { projectSchema } from "../lib/snapshot-builder.mjs";
import { launchProfile } from "../coordinator-tiers.mjs";
import {
    ORCHESTRATOR_BINDING_FEATURE, ORCHESTRATOR_RULES_PREFIX, ORCHESTRATOR_SKILLS_PREFIX, orchestratorLineText,
} from "../../hooks/lib/orchestrator-binding.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(HERE, "fixtures", "run-planner");
const SNAP = path.join(FIXTURES, "independent-two.json");
const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "bbbbbbbb-2222-4222-8222-222222222222";
const NOW = "2026-09-28T12:00:00Z";
// 0024: the plugin keeps no orchestrator defaults, so no member (or a binding not read) binds no rule.
const DEFAULT_RULES = [];

const served = (...keys) => keys.map((key) => ({ key, rulesVersion: "1" }));
const L = (snap, o) => orchestratorLineText({ rootId: snap.rootId, ...o });

function snapWith({ aOrch, bOrch, rulesServed, advertise = true } = {}) {
    const snap = JSON.parse(readFileSync(SNAP, "utf8"));
    snap.features = (snap.features || []).filter((f) => f !== ORCHESTRATOR_BINDING_FEATURE);
    if (advertise) snap.features.push(ORCHESTRATOR_BINDING_FEATURE);
    if (rulesServed === undefined) delete snap.rulesServed;
    else snap.rulesServed = rulesServed;
    // The lower complexity plans first: A then B.
    snap.candidates.find((c) => c.id === A).complexity = 1;
    snap.candidates.find((c) => c.id === B).complexity = 3;
    if (aOrch !== undefined) snap.schemas[A].orchestrator = aOrch;
    if (bOrch !== undefined) snap.schemas[B].orchestrator = bOrch;
    return snap;
}
const AC1_A = { rules: ["x"], skills: ["s1"], traits: [{ name: "t1", rules: ["y"], skills: ["s2"] }] };
const AC1_B = { rules: ["z"], skills: ["s9"], traits: [{ name: "t2", skills: ["s3"] }, { name: "t1", rules: ["z"] }] };
const BASE_SERVED = served("orchestration-discipline", "closure-notes", "x", "y", "z");

function plan(snap, opts = {}) {
    const r = buildPlanDoc(snap, { now: NOW, ...opts });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    return r.doc;
}

test("PL1: root lists of the first member, traits of every member in order, one line", () => {
    const snap = snapWith({ aOrch: AC1_A, bOrch: AC1_B, rulesServed: BASE_SERVED });
    const doc = plan(snap);
    assert.deepEqual(doc.args.items.map((i) => i.short), ["aaaaaaaa", "bbbbbbbb"]);
    const line = doc.args.orchestratorLine;
    assert.equal(line, L(snap, { rules: ["x", "y"], skills: ["s1", "s2", "s3"], degradations: [], servedKnown: true, state: "read" }));
    assert.ok(!line.includes("\n"));
    assert.ok(line.startsWith(ORCHESTRATOR_RULES_PREFIX));
    assert.equal(planOrchestratorLine(snap, [A, B]), line);
    const withProtocol = snapWith({ aOrch: AC1_A, bOrch: AC1_B, rulesServed: [...BASE_SERVED, ...served("protocol.orchestrator")] });
    assert.equal(plan(withProtocol).args.orchestratorLine,
        L(withProtocol, { rules: ["protocol.orchestrator", "x", "y"], skills: ["s1", "s2", "s3"], degradations: [], servedKnown: true, state: "read" }));
});

test("PL2 (0024): no member gives no rule, [] gives none, [] with a trait gives the trait's rules", () => {
    const none = snapWith({ rulesServed: BASE_SERVED });
    assert.equal(plan(none).args.orchestratorLine,
        L(none, { rules: DEFAULT_RULES, skills: [], degradations: [], servedKnown: true, state: "read" }));
    const empty = snapWith({ aOrch: { rules: [] }, rulesServed: BASE_SERVED });
    assert.equal(plan(empty).args.orchestratorLine,
        L(empty, { rules: [], skills: [], degradations: [], servedKnown: true, state: "read" }));
    const trait = snapWith({ aOrch: { rules: [], traits: [{ name: "t1", rules: ["y"] }] }, rulesServed: BASE_SERVED });
    assert.equal(plan(trait).args.orchestratorLine,
        L(trait, { rules: ["y"], skills: [], degradations: [], servedKnown: true, state: "read" }));
});

test("PL3 (0024): a server without orchestratorBinding gives no rule and the not-read state", () => {
    const snap = snapWith({ aOrch: AC1_A, bOrch: AC1_B, rulesServed: BASE_SERVED, advertise: false });
    assert.equal(plan(snap).args.orchestratorLine,
        L(snap, { rules: DEFAULT_RULES, skills: [], degradations: [], servedKnown: true, state: "not-advertised" }));
});

test("PL4: an absent rulesServed is unknown, a lacking key is reported, [] drops everything", () => {
    const unknown = snapWith({ aOrch: AC1_A, bOrch: AC1_B });
    assert.equal(plan(unknown).args.orchestratorLine,
        L(unknown, { rules: ["x", "y"], skills: ["s1", "s2", "s3"], degradations: [], servedKnown: false, state: "read" }));
    const lacking = snapWith({ aOrch: { rules: ["nope", "x"] }, rulesServed: served("x") });
    assert.equal(plan(lacking).args.orchestratorLine,
        L(lacking, { rules: ["x"], skills: [], degradations: ["orchestrator rule nope not served"], servedKnown: true, state: "read" }));
    const empty = snapWith({ aOrch: { rules: ["x"] }, rulesServed: [] });
    assert.equal(plan(empty).args.orchestratorLine,
        L(empty, { rules: [], skills: [], degradations: ["orchestrator rule x not served"], servedKnown: true, state: "read" }));
});

test("PL5: a deferred candidate's traits never reach the line; unavailable is skipped for the root; not-found contributes", () => {
    const snap = snapWith({ aOrch: { rules: ["x"] }, bOrch: { traits: [{ name: "t2", rules: ["y"] }] }, rulesServed: BASE_SERVED });
    const doc = plan(snap, { maxItems: 1 });
    assert.deepEqual(doc.args.items.map((i) => i.short), ["aaaaaaaa"]);
    assert.equal(doc.args.orchestratorLine,
        L(snap, { rules: ["x"], skills: [], degradations: [], servedKnown: true, state: "read" }));
    // An unavailable first member is skipped for the root; the second member's root lists win.
    const un = snapWith({ bOrch: { rules: ["z"] }, rulesServed: BASE_SERVED });
    un.schemas[A] = { status: "unavailable" };
    assert.equal(planOrchestratorLine(un, [A, B]),
        L(un, { rules: ["z"], skills: [], degradations: [], servedKnown: true, state: "read" }));
    // A not-found member with an orchestrator member contributes.
    const nf = snapWith({ rulesServed: BASE_SERVED });
    nf.schemas[A] = { status: "not-found", orchestrator: { rules: ["x"], skills: ["s1"] } };
    assert.equal(planOrchestratorLine(nf, [A]),
        L(nf, { rules: ["x"], skills: ["s1"], degradations: [], servedKnown: true, state: "read" }));
});

test("PL6: explain prints exactly the line right after Seat skills, nothing for an older plan", () => {
    const snap = snapWith({ aOrch: AC1_A, bOrch: AC1_B, rulesServed: BASE_SERVED });
    const doc = plan(snap);
    const lines = explainPlan(doc).split("\n");
    const i = lines.findIndex((l) => l.startsWith("Seat skills:"));
    assert.ok(i >= 0);
    assert.equal(lines[i + 1], doc.args.orchestratorLine);
    assert.equal(lines.filter((l) => l.startsWith(ORCHESTRATOR_RULES_PREFIX)).length, 1);
    const rulesLines = (d) => explainPlan(d).split("\n").filter((l) => l.startsWith(ORCHESTRATOR_RULES_PREFIX));
    assert.deepEqual(rulesLines({ meta: {} }), []);
    const without = JSON.parse(JSON.stringify(doc));
    delete without.args.orchestratorLine;
    assert.deepEqual(rulesLines(without), []);
    without.args.orchestratorLine = "";
    assert.deepEqual(rulesLines(without), []);
});

test("PL7: validateSnapshot names each malformed orchestrator shape, passes a well-formed or absent member", () => {
    const errorsOf = (orch) => validateSnapshot(snapWith({ aOrch: orch })).errors || [];
    assert.deepEqual(errorsOf(AC1_A), []);
    assert.deepEqual(errorsOf(undefined), []);
    assert.deepEqual(errorsOf("x"), [`item ${A}: orchestrator must be an object`]);
    assert.deepEqual(errorsOf([]), [`item ${A}: orchestrator must be an object`]);
    assert.deepEqual(errorsOf({ rules: "x" }), [`item ${A}: orchestrator.rules must be an array of strings`]);
    assert.deepEqual(errorsOf({ skills: [1] }), [`item ${A}: orchestrator.skills must be an array of strings`]);
    assert.deepEqual(errorsOf({ traits: {} }), [`item ${A}: orchestrator.traits must be an array of objects with a string name`]);
    assert.deepEqual(errorsOf({ traits: [{ rules: [] }] }), [`item ${A}: orchestrator.traits must be an array of objects with a string name`]);
    assert.deepEqual(errorsOf({ traits: [{ name: "t" }, { name: "u", rules: "q" }, { name: "v", skills: [2] }] }), [
        `item ${A}: orchestrator.traits[1].rules must be an array of strings`,
        `item ${A}: orchestrator.traits[2].skills must be an array of strings`,
    ]);
});

test("PL8: projectSchema copies orchestrator in the ok and not-found forms, and adds no key without it", () => {
    const orch = { rules: ["x"], traits: [{ name: "t", skills: ["s"] }] };
    const ok = projectSchema({ ok: true, data: { type: "t", configFingerprint: "f", configSource: "per-root", notes: [], orchestrator: orch } });
    assert.deepEqual(ok.orchestrator, orch);
    const free = projectSchema({ ok: true, data: { schemaFree: true, orchestrator: orch } });
    assert.deepEqual(free, { status: "not-found", orchestrator: orch });
    assert.deepEqual(projectSchema({ ok: true, data: { schemaFree: true } }), { status: "not-found" });
    assert.equal("orchestrator" in projectSchema({ ok: true, data: { type: "t", notes: [] } }), false);
});

test("PL9: the tier-2b prompt is one line and carries no orchestrator rules or skills text (the hook delivers them)", () => {
    const prompt = launchProfile("2b", { scope: "S1", target: "T1" }).agent.prompt;
    assert.equal(prompt.split("\n").length, 1);
    assert.ok(!prompt.includes(String.fromCharCode(96)));
    assert.ok(!prompt.includes(ORCHESTRATOR_RULES_PREFIX.replace(":", "")));
    assert.ok(!prompt.includes(ORCHESTRATOR_SKILLS_PREFIX.replace(":", "")));
    assert.equal(prompt, "Orchestrate S1 --method B at tier 2b as coordinator:T1.");
});

test("PL10: a plan with the member validates against args-v1 and building twice gives equal docs", () => {
    const schema = JSON.parse(readFileSync(path.join(FIXTURES, "args-v1.schema.json"), "utf8"));
    const snap = snapWith({ aOrch: AC1_A, bOrch: AC1_B, rulesServed: BASE_SERVED });
    const doc = plan(snap);
    assert.equal(typeof doc.args.orchestratorLine, "string");
    assert.deepEqual(validatePlanDoc(doc, schema), { ok: true, errors: [] });
    assert.deepEqual(plan(snap), doc);
});
