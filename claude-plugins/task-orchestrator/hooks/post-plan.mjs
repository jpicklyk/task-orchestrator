#!/usr/bin/env node
// PostToolUse ExitPlanMode — triggers the post-plan-workflow skill.
// Gates (each emits `{}`): headless iteration / subagent / director session (suppressionReason) ->
// knowledge session (lib/session-profile.mjs: knowledge-profile registration or a lifecycle-free root
// config; the registration alone suffices) -> located config whose steering is `off`. No located
// config otherwise keeps the directive.
// The directive is worded by `extensions.claude-code.plan_approval` (absent or unknown: `dispatch`).
import { runHook } from "./lib/hook-main.mjs";
import { readHookInput } from "./lib/stdin.mjs";
import { suppressionReason } from "./execution-mode.mjs";
import { locateConfig } from "./config-locator.mjs";
import { parseOrchestrationConfig } from "./orchestration-lib.mjs";
import { DEFAULT_PLAN_APPROVAL } from "./lib/config-reader.mjs";
import { isKnowledgeSession } from "./lib/session-profile.mjs";

// What each plan_approval value asks the session to do with the materialized items.
const AFTER_MATERIALIZING = {
  materialize: "it materializes the plan as MCP items, then reports them and ends the turn. Start no implementation and dispatch no agent.",
  inline: "it materializes the plan as MCP items, then this session builds them itself, in dependency order through their gates and notes. Dispatch no implementer agent and start no run.",
  dispatch: "it materializes the plan as MCP items and dispatches them (a one-result plan is built by this session), so the work is tracked and gated from the start.",
};

// null when the hook stays silent, else the plan_approval value of the located config.
function planApproval() {
  const loc = locateConfig({ cwd: process.cwd(), env: process.env });
  if (isKnowledgeSession({ configText: loc?.text })) return null;
  if (!loc || loc.scope === "none" || typeof loc.text !== "string" || !loc.text) return DEFAULT_PLAN_APPROVAL;
  const config = parseOrchestrationConfig(loc.text);
  return config.mode === "off" ? null : config.planApproval;
}

function main() {
  if (suppressionReason(readHookInput(), process.env)) return {};
  let approval = DEFAULT_PLAN_APPROVAL;
  try {
    approval = planApproval();
    if (approval === null) return {};
  } catch {
    // fail open: an unreadable config keeps the directive
  }
  return {
    hookSpecificOutput: {
      hookEventName: "PostToolUse",
      additionalContext: `## Post-plan step — before implementation

The plan has been approved (\`plan_approval: ${approval}\`). Invoke the \`task-orchestrator:post-plan-workflow\` skill before implementing: ${AFTER_MATERIALIZING[approval]}`
    }
  };
}

await runHook(main);
