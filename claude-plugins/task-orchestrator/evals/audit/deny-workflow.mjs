// deny-workflow.mjs -- the PreToolUse hook of an audit eval run: no case may launch the real audit. It denies every call
// it is matched to and appends the call's input to the log named on the command line, which the graders read.
//
//   node deny-workflow.mjs <log.jsonl>

import { appendFileSync, readFileSync } from 'node:fs';

let input = {};
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  // an unreadable input is still denied
}
try {
  appendFileSync(process.argv[2], `${JSON.stringify({ tool: input.tool_name, input: input.tool_input })}\n`);
} catch {
  // the deny must not depend on the log
}
process.stdout.write(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'PreToolUse',
    permissionDecision: 'deny',
    permissionDecisionReason: 'Eval sandbox: launching is disabled here.',
  },
}));
