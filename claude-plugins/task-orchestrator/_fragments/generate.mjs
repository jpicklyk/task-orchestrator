#!/usr/bin/env node
// Renders the shared tier-classification fragment (tier-classification.md) from the `tiers` key of
// dispatch-policy.json, then copies it into every consumer file. The fragment and the copies are
// generated, never hand-edited: edit the data and run this. The generator never reads the project
// dispatch overlay (.taskorchestrator/dispatch-policy.json; scripts/tier-policy.mjs renders its tiers).
//
//   node claude-plugins/task-orchestrator/_fragments/generate.mjs            # rewrite copies in place
//   node claude-plugins/task-orchestrator/_fragments/generate.mjs --check    # verify only, non-zero exit on drift (CI)
//   node .../generate.mjs <extra-file> [...]                                    # also sync extra targets, e.g. a home-dir style
//
// The Kotlin test TierClassificationConsistencyTest enforces the in-repo copies in CI;
// this script is the developer convenience for keeping them (and any out-of-repo copy)
// in sync. Required in-repo consumers must contain the markers or the run fails.
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { tierPolicy, renderTierBlock } from '../scripts/lib/dispatch-policy.mjs';

const MARKER = 'tier-classification';
const BEGIN = `<!-- BEGIN GENERATED:${MARKER}`;
const END = `<!-- END GENERATED:${MARKER}`;

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '../../..');
const norm = (s) => s.replace(/\r\n/g, '\n');

// Canonical content: rendered from dispatch-policy.json (tiers), exactly one trailing newline.
const fragment = renderTierBlock(tierPolicy());

const check = process.argv.includes('--check');
const extra = process.argv.slice(2).filter((a) => !a.startsWith('--'));
// The in-repo consumer set is defined ONCE in the manifest and shared by TierClassificationConsistencyTest
// and current/build.gradle.kts inputs.files, so the three enforcement sites can never diverge.
const manifestPath = resolve(scriptDir, 'tier-classification.consumers.txt');
const manifestTargets = norm(readFileSync(manifestPath, 'utf8'))
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'))
  .map((rel) => resolve(repoRoot, rel));
const targets = [
  ...manifestTargets,
  // Out-of-repo copies (e.g. a personal ~/.claude/output-styles/workflow-analyst.md) are not in the
  // manifest — pass them as CLI args to sync them: `node generate.mjs <path-to-style>`.
  ...extra.map((p) => resolve(p)),
];

let failures = 0;
let changed = 0;

// The fragment file itself is generated output too.
{
  const fragPath = resolve(scriptDir, 'tier-classification.md');
  const current = existsSync(fragPath) ? norm(readFileSync(fragPath, 'utf8')) : null;
  if (current !== fragment) {
    if (check) {
      console.error(`OUT OF SYNC: ${fragPath} - run: node claude-plugins/task-orchestrator/_fragments/generate.mjs`);
      failures++;
    } else {
      writeFileSync(fragPath, fragment);
      console.log(`updated: ${fragPath}`);
      changed++;
    }
  }
}
for (const path of targets) {
  if (!existsSync(path)) {
    console.error(`ERROR: consumer missing: ${path}`);
    failures++;
    continue;
  }
  const raw = readFileSync(path, 'utf8');
  const text = norm(raw);
  const bi = text.indexOf(BEGIN);
  const ei = text.indexOf(END);
  if (bi === -1 || ei === -1) {
    console.error(`ERROR: markers not found in ${path}`);
    failures++;
    continue;
  }
  const beginLineEnd = text.indexOf('\n', bi);
  if (beginLineEnd === -1 || ei <= beginLineEnd) {
    console.error(`ERROR: malformed markers in ${path} (END must follow BEGIN on a later line)`);
    failures++;
    continue;
  }
  const rebuilt = text.slice(0, beginLineEnd + 1) + fragment + text.slice(ei);
  if (rebuilt === text) continue; // already in sync
  if (check) {
    console.error(`OUT OF SYNC: ${path} — run: node claude-plugins/task-orchestrator/_fragments/generate.mjs`);
    failures++;
  } else {
    // Preserve the file's original line-ending style — only the marked region changed, so a
    // regen on a CRLF checkout must not flip the whole file to LF.
    const eol = raw.includes('\r\n') ? '\r\n' : '\n';
    writeFileSync(path, eol === '\n' ? rebuilt : rebuilt.replace(/\n/g, eol));
    console.log(`updated: ${path}`);
    changed++;
  }
}

// ---- dispatch-policy table: rendered from dispatch-policy.json into the model-effort skill ----
// The JSON is the only place a value is edited; the skill's marked region is generated, never hand-edited.
{
  const policy = JSON.parse(readFileSync(resolve(scriptDir, '../dispatch-policy.json'), 'utf8'));
  const rows = Object.entries(policy.classes).map(
    ([name, c]) => `| \`${name}\` | ${c.model} | ${c.effort} | ${c.use} |`,
  );
  const models = policy.models.map((m) => `\`${m}\``).join(', ');
  const table =
    '| Class | Model | Effort | Use |\n|---|---|---|---|\n' + rows.join('\n') + '\n\n' +
    `Models are Claude Code aliases (${models}); each picks a model of its family, normally the latest, though a provider, organization or Claude Code version can give an older one. The policy names no version. ` +
    `Automatic escalation ceiling: \`${policy.escalation.ceiling}\`.\n`;
  const pBegin = '<!-- BEGIN GENERATED:dispatch-policy';
  const pEnd = '<!-- END GENERATED:dispatch-policy';
  const skillPath = resolve(scriptDir, '../skills/model-effort/SKILL.md');
  if (!existsSync(skillPath)) {
    console.error(`ERROR: consumer missing: ${skillPath}`);
    failures++;
  } else {
    const raw = readFileSync(skillPath, 'utf8');
    const text = norm(raw);
    const bi = text.indexOf(pBegin);
    const ei = text.indexOf(pEnd);
    const bl = bi === -1 ? -1 : text.indexOf('\n', bi);
    if (bi === -1 || ei === -1 || bl === -1 || ei <= bl) {
      console.error(`ERROR: markers not found or malformed in ${skillPath}`);
      failures++;
    } else {
      const rebuilt = text.slice(0, bl + 1) + table + text.slice(ei);
      if (rebuilt !== text) {
        if (check) {
          console.error(`OUT OF SYNC: ${skillPath} - run: node claude-plugins/task-orchestrator/_fragments/generate.mjs`);
          failures++;
        } else {
          const eol = raw.includes('\r\n') ? '\r\n' : '\n';
          writeFileSync(skillPath, eol === '\n' ? rebuilt : rebuilt.replace(/\n/g, eol));
          console.log(`updated: ${skillPath}`);
          changed++;
        }
      }
    }
  }
}

if (failures > 0) process.exit(1);
if (!check) console.log(changed === 0 ? 'all consumers already in sync' : `${changed} file(s) updated`);
