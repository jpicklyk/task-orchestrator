# Eval set: stage-kernel

`evals.json` holds the cases in skill-creator's format. The skill is user-invoked only, so each prompt is
the slash command and there is no trigger test, and no run without the skill: the command would not exist.

## Run it

For each case, make a throwaway folder outside any checkout:

1. `git init -b main`, add a file `a.txt` holding the line `one`, and commit it.
2. For a case that lists `files/project.yaml`, copy it to `.taskorchestrator/config.yaml` there.
3. In that folder, run:

```powershell
claude -p --plugin-dir <checkout>/claude-plugins/stage-kernel --setting-sources project,local --strict-mcp-config --allowedTools "Bash Read Edit Write" --output-format stream-json --verbose --include-hook-events --model <model> "<prompt>"
```

`--setting-sources project,local` and `--strict-mcp-config` keep your own plugins, skills and MCP servers
out of the run. `--allowedTools` lets the session act without asking, so use it only in a throwaway folder.

Grade each expectation from the transcript and the folder, and record the run in `results.md` with the
skill's commit and the model. Run it before and after a change to the skill.
