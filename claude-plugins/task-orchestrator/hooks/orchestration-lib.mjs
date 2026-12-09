// Shared parser for the client-side steering config, read by the orchestration hooks so they
// all interpret the mode identically. Pure module: no I/O, no import-time side effects.
//
//   extensions:
//     claude-code:
//       steering: workflow   # workflow (default) | schema | off
//
// A top-level `orchestration:` block is NOT read: a 4.0 server rejects it on push, so honouring it
// here would diverge from what the server accepts. Fail-open: any absent block, absent key, invalid
// value, non-string input, or parse error yields the default. Never throws.

import { parseOrchestrationConfig, readClaudeCodeSection, ORCHESTRATION_MODES, DEFAULT_ORCHESTRATION_MODE } from './lib/config-reader.mjs';

export { parseOrchestrationConfig, readClaudeCodeSection, ORCHESTRATION_MODES, DEFAULT_ORCHESTRATION_MODE };

// Thin wrapper for callers that only want the mode string.
export function parseOrchestrationMode(configText) {
  return parseOrchestrationConfig(configText).mode;
}
