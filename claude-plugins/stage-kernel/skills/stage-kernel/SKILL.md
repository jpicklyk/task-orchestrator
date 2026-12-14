---
name: stage-kernel
description: Loads this project's stage gates into the session - re-reads .taskorchestrator/config.yaml and shows the work types and how to open and drive a unit of work.
disable-model-invocation: true
allowed-tools: Bash(node:*)
---

!`node "${CLAUDE_PLUGIN_ROOT}/adapter.mjs" enable`

The text above is the stage kernel's answer for this project. Reply with one line that says whether the
kernel is on, naming its types, or why it is off. Then wait for the work, unless the user already asked
for some; if they did and the kernel is on, open a unit for it first, as the text above says.
