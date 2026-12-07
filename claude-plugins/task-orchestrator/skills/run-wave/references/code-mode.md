# Code Mode step loop for run-wave

In a Code Mode session the model sees only `REPL` and `Poll`; every tool is a global inside a `REPL` script. This reference holds the one script that runs the whole run there: the step loop, which starts the run and carries out the batches the run helper's `step` subcommand prints. The steps, rules, checkpoints and reports are in `SKILL.md`, `method-b.md` and `post-run.md`; `step` owns their sequence. The script keeps the mechanical bytes (seat prompts, tokens, the Workflow args, note bodies, helper output) to itself and returns a projection.

Tool call shapes are in [call-shapes-js.md](../../_generated/call-shapes-js.md): find the select or op by its anchor (for example `#runs_write-open`) and use that line; it is not copied here. A call the server answers `ok: true` resolves to a JSON string; any other answer throws, and the thrown message ends with the error envelope as one JSON line.

## Rules the loop follows

- A token never leaves the script (rule `protocol.orchestrator`). The script reads a token with `(await file(path).text()).trim()`, writes one with `Write({file_path, content: tokenLine(token)})`, passes it as `seatToken`, and never calls `log()` on it.
- The script never returns a raw tool result, a note body, a seat prompt or a token. Each return is a projection built field by field.
- A call is sent once, with no retry here: `step` retries an `unavailable` answer itself. A failed call is saved as `{ok: false, error, data}`, `error` being the envelope's error with its `retryAfterMs`; a refusal is saved with the code `refused`.
- A failure goes through `parseErrorTail` and `refusal`, never through message text.
- `file(path)` returns a handle, not text: read it with `.text()` (or `.json()`, `.lines()`), and test for it with `.exists()`. `$(command)` throws a `ShellError` on a non-zero exit unless the promise is `.nothrow()`; its result carries `exitCode` (`null` when the command moved to the background), and a command's stderr is merged into `stdout`. The kit's `sh` and `helper` wrap both.
- A script's result is the value of its last expression, and `return` at the top level, `eval` and `Function` are refused. So the loop is one `async function stepLoop()` and a last line `await stepLoop()`; the `return` statements are inside the function.
- One round per script: the script ends at the first `decide`, `wait` or `done`, or once a dispatch has been started, far under the limit of about 600 seconds that stops a REPL script whatever its `$` timeout. Seats finish while no script runs; their notifications arrive through `Poll`.
- No `fetch`. The run closes through the MCP `runs_write` tool global, which `step` calls for you: the retrospective trigger is a hook on that tool call and does not see a REST close.
- The REPL refuses `eval` and `Function`, so the prelude and the kit are defined once per REPL context as persistent globals, not pasted into each script. The script is then only its function and its last line. Placeholders such as `<scratchpad>` are string literals you replace before running. After a REPL context reset (the script fails with `<name> is not defined`, for example `readJson`) define them again and run the script again. Defining the kit again puts `HELPER` and `REPORT_TO` back to their placeholder text, so set both again before the script runs: `HELPER` to the resolved helper path, `REPORT_TO` to `'main'` (the session its reports go to by `SendMessage`) or `null` (each report's text then comes back in `reports`). `HELPER` and `REPORT_TO` are the exception to "once": each is reassigned when its value becomes known, as the Kit section says.

## Script globals

The loop assumes these globals, taken from the Code Mode probe record: `tools[...]` (each tool, named by `toolKey`), `Agent`, `Workflow`, `SendMessage`, `Write`, `file(path)` (a handle: `text()`, `json()`, `lines()`, `exists()`), `$(command)` (runs a shell command: resolves its output and `exitCode`, throws on a non-zero exit unless `.nothrow()`), `setTimeout` and `log()`. A name found wrong in a live session is a fix to this file only.

## Prelude

Generated from `scripts/lib/code-mode-helpers.mjs` by `scripts/gen-code-mode-prelude.mjs` (`--check` fails when this block is stale). It defines `toolKey`, `parseErrorTail`, `refusal` and `tokenLine`.

```js
// @generated:code-mode-prelude-begin (scripts/gen-code-mode-prelude.mjs; do not edit, run it to refresh)
function toolKey(tool, server = 'mcp-task-orchestrator') {
  if (typeof tool !== 'string' || !/^[a-z][a-z0-9_]*$/.test(tool)) return null;
  if (typeof server !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(server)) return null;
  if (server.indexOf('__') !== -1) return null;
  return 'mcp__' + server + '__' + tool;
}

function parseErrorTail(err) {
  try {
    const candidates = [];
    if (typeof err === 'string') {
      candidates.push(err);
    } else if (err !== null && typeof err === 'object') {
      const m = err.message;
      if (typeof m === 'string') candidates.push(m);
      const e = err.error;
      if (typeof e === 'string') candidates.push(e);
    }
    const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    for (const text of candidates) {
      const tail = text.slice(text.lastIndexOf('\n') + 1);
      let parsed;
      try {
        parsed = JSON.parse(tail);
      } catch (_) {
        continue;
      }
      if (isPlain(parsed) && parsed.ok === false && isPlain(parsed.error)) return parsed;
    }
    return null;
  } catch (_) {
    return null;
  }
}

function refusal(value) {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    const P = 'Permission denied for';
    const hit = (s) => typeof s === 'string' && s.indexOf(P) !== -1;
    const build = (text, tool) => {
      const from = text.slice(text.indexOf(P));
      const nl = from.indexOf('\n');
      const line = (nl === -1 ? from : from.slice(0, nl)).trim();
      return { refused: true, tool, reason: line.slice(0, 300) };
    };
    const parseTool = (text) => {
      const m = /Permission denied for ([^\s:]+)/.exec(text);
      return m ? m[1] : null;
    };
    const message = value.message;
    const error = value.error;
    // a. Code Mode McpToolError
    if (typeof value.toolName === 'string') {
      if (hit(message)) return build(message, value.toolName);
      if (hit(error)) return build(error, value.toolName);
      return null;
    }
    // b. thrown Error whose message starts with the marker
    if (typeof message === 'string' && message.indexOf(P) === 0) {
      return build(message, parseTool(message));
    }
    // c. plain resolved object with a string error
    if (hit(error)) return build(error, parseTool(error));
    // d. $ result with a non-zero exit and the marker in stderr
    const names = ['exitCode', 'exit_code', 'code', 'status'];
    let exit;
    for (const n of names) {
      const v = value[n];
      if (typeof v === 'number' && !Number.isNaN(v)) {
        exit = v;
        break;
      }
    }
    if (exit !== undefined && exit !== 0 && hit(value.stderr)) {
      return build(value.stderr, parseTool(value.stderr));
    }
    return null;
  } catch (_) {
    return null;
  }
}

function tokenLine(token) {
  if (typeof token !== 'string') throw new TypeError('token must be a string');
  const t = token.trim();
  if (t === '') throw new TypeError('token must not be empty');
  if (t.indexOf('\r') !== -1 || t.indexOf('\n') !== -1) {
    throw new TypeError('token must be a single line');
  }
  return t + '\n';
}
// @generated:code-mode-prelude-end
```

## Kit

Hand-written glue the loop uses. Define it after the prelude, once per REPL context. `HELPER` and `REPORT_TO` are `let`, not `const`, so each is set by a one-line assignment in its own `REPL` script without defining the kit again: `HELPER = '<helper>';` once, right after the helper path resolves (`SKILL.md` The loop item 1); `REPORT_TO = 'main';` (or `null`) before the first report. Until they are set they hold the placeholder text.

```js
let HELPER = '<helper>'; // reassigned once, when the helper path resolves
let REPORT_TO = 'main'; // the session SendMessage reports to; null returns each report's text for the user instead
const q = (s) => JSON.stringify(String(s));
const readJson = async (p) => JSON.parse(await file(p).text());
const writeJson = (p, v) => Write({ file_path: p, content: JSON.stringify(v, null, 1) + '\n' });
// $ throws on a non-zero exit unless .nothrow(); a helper that exits 3 (verify, notes-audit) still has its JSON on stdout.
const sh = async (cmd) => {
  let r;
  try {
    r = await $(cmd).nothrow();
  } catch (e) {
    const thrown = refusal(e);
    if (thrown) return { ref: thrown, code: 1, out: '', err: '' };
    throw e;
  }
  const ref = refusal(r);
  if (ref) return { ref, code: 1, out: '', err: '' };
  const code = typeof r.exitCode === 'number' ? r.exitCode : -1;
  return { ref: null, code, out: String(r.stdout === undefined ? '' : r.stdout), err: String(r.stderr === undefined ? '' : r.stderr) };
};
// stderr is merged into stdout: a run-planner {"warning":...} or {"error":...} line may sit among the output. Drop those lines when the whole text is not JSON.
const splitOut = (out) => {
  try { return { json: JSON.parse(out), raw: out, errors: [] }; } catch (_) { /* fall through */ }
  const keep = [];
  const errors = [];
  for (const line of out.split('\n')) {
    let o = null;
    try { o = JSON.parse(line); } catch (_) { o = null; }
    if (o !== null && typeof o === 'object' && !Array.isArray(o) && 'error' in o) errors.push(line);
    else if (o !== null && typeof o === 'object' && !Array.isArray(o) && 'warning' in o) continue;
    else keep.push(line);
  }
  const raw = keep.join('\n');
  let json = null;
  try { json = JSON.parse(raw); } catch (_) { json = null; }
  return { json, raw, errors };
};
// node "<helper>" <cmd> <args>; the helper prints JSON (verify or notes-audit exit 3 on findings, a code, never a throw).
const helper = async (cmd, args) => {
  const r = await sh('node ' + q(HELPER) + ' ' + cmd + ' ' + (args || ''));
  const s = splitOut(r.out);
  // a failing helper prints one {"error":...} line, which also parses as the whole text: keep it as the error text
  const lone = r.code !== 0 && s.errors.length === 0 && s.json !== null && typeof s.json === 'object' && !Array.isArray(s.json) && 'error' in s.json ? r.out.trim() : '';
  return { ref: r.ref, code: r.code, json: s.json, raw: s.raw, err: (s.errors.join('\n') + lone + r.err).slice(0, 300) };
};
// One tool call, sent once: {ok, data}, or {ok: false, refused}, or {ok: false, error: {code, fix, detail, retryAfterMs}, data}.
const call = async (tool, args) => {
  try {
    return { ok: true, data: JSON.parse(await tools[toolKey(tool)](args)).data };
  } catch (e) {
    const ref = refusal(e);
    if (ref) return { ok: false, refused: ref };
    const env = parseErrorTail(e);
    if (!env) return { ok: false, error: { code: 'unparsed', fix: String(e && e.message).slice(0, 200) } };
    return { ok: false, error: env.error, data: env.data };
  }
};
const writeToken = (path, token) => Write({ file_path: path, content: tokenLine(token) });
const readToken = async (path) => (await file(path).text()).trim();
```

## The step loop

One script runs the whole run: it starts the run, carries out each batch `step` prints, and ends where the model has something to supply. Its constants:

- `SCRATCH`: the absolute scratchpad.
- `RUN`: `null` to start a run, else the `run` the last return named (the pre folder until the plan exists, then the run folder). Set it from the last return before every later script, also after a REPL context reset.
- `REQUEST`: the request fields of `SKILL.md` The loop item 2 (`target`, `resume`, `rootId`, `configPath`, `flags`, `checkpoint`); the script adds `contract` and `scratchpad`.
- `SKILLS`: every skill name this session lists (`step --start` exits 2 on an empty list).
- `COORDINATOR_LABEL`: tier 2b only, the exact label the director dispatched this orchestrator under (`coordinator:<target-short>`; null exits 2), else null.
- `PRIOR_RESULT`: a retry's `result.json` path, sent as `--prior-result`, else null.
- `ANSWERS`: the id of an action the last round left open mapped to its answer (below).
- `EVENT`: null except on a closed run: `{event: 'ship'}` runs Ship's accept steps before the merge, `{event: 'merged', sha: '<merged sha>'}` runs Step 7a and ships, and `{event: 'closure'}` runs Step 7b. `ship` and `merged` take an optional `items` list of shorts.

With `RUN` null the script writes `<SCRATCH>/run-wave/request.json` and calls `step --start`; with `RUN` set it goes on with `--run`, sending `--result` when `<RUN>/step-batch.json` has every answer. The executor document is written on every run to `<SCRATCH>/run-wave/executor.json`, so a changed `REPORT_TO` or `COORDINATOR_LABEL` reaches `step`: `kind` is `user-session` when `COORDINATOR_LABEL` is null (the user's own Code Mode session, so `step` runs Checkpoint 1: the `explain` table, and the `approve` or `stop` wait in collaborative mode or when the plan has exclusions or degradations) and `repl` for a tier-2b orchestrator (no checkpoint wait; its director holds the approval), `reissue` false (a REPL has no director profile, so a lost run token ends the run's orchestration with a `decision` report), `workflow` false (review runs by dispatched reviewers), `reportTo` is `REPORT_TO`, or `user` when it is null.

```js
async function stepLoop() {
  const SCRATCH = '<scratchpad>';
  const RUN = null; // null starts a run; else the `run` the last return named
  const REQUEST = { target: {}, flags: {}, checkpoint: 'collaborative' }; // also resume, rootId, configPath when SKILL.md The loop item 2 gives them
  const SKILLS = ['<skill name>']; // every skill name this session lists
  const COORDINATOR_LABEL = null; // tier 2b: the exact label the director dispatched this orchestrator under (coordinator:<target-short>), else null
  const PRIOR_RESULT = null; // a retry: the retried run's result.json path, else null
  const ANSWERS = {}; // id of an open wait, decide or dispatch -> its answer: a JSON value, or {fromFile: path}
  const EVENT = null; // a closed run only: {event: 'ship'} (Ship, before the merge), {event: 'merged', sha: '<merged sha>'} (Step 7a) or {event: 'closure'} (Step 7b)
  const EXECUTOR = { contract: 'run-wave/executor-v1', kind: COORDINATOR_LABEL === null ? 'user-session' : 'repl', workflow: false, reissue: false, reportTo: REPORT_TO || 'user', skills: SKILLS };
  if (COORDINATOR_LABEL !== null) EXECUTOR.coordinatorLabel = COORDINATOR_LABEL;
  const exFile = SCRATCH + '/run-wave/executor.json';
  await writeJson(exFile, EXECUTOR);
  let runDir = RUN;
  const reports = []; // report texts for the user, when a report's `to` is user
  const finish = (o) => Object.assign(o, { run: runDir }, reports.length ? { reports } : {});
  const dig = (obj, path) => {
    const parts = path.split('.');
    let o = obj;
    for (let i = 0; i < parts.length - 1 && o !== undefined && o !== null; i += 1) o = o[parts[i]];
    return { o, key: parts[parts.length - 1] };
  };
  // git with env: one node -e line, so the variables reach git under bash and under cmd.exe alike
  const gitCommand = (a) => {
    const spawn = "const r=require('child_process').spawnSync('git',JSON.parse(process.argv[1]),{encoding:'utf8',env:Object.assign({},process.env,JSON.parse(process.argv[2]))});process.stdout.write((r.stdout||'')+(r.stderr||''));process.exit(r.status===null?1:r.status)";
    return a.env ? 'node -e ' + q(spawn) + ' ' + q(JSON.stringify(a.argv)) + ' ' + q(JSON.stringify(a.env)) : 'git ' + a.argv.map(q).join(' ');
  };
  // the one owner of the support decision: a director-profile call and any kind the loop does not carry
  const unsupported = (a) => (a.kind === 'call' && Boolean(a.profile)) || !['call', 'git', 'helper', 'report', 'dispatch', 'decide', 'wait', 'done'].includes(a.kind);
  const slimOf = (batch) => batch.map((a) => (a.kind === 'decide' || a.kind === 'wait' ? a : Object.assign({ id: a.id, kind: a.kind, saveAs: a.saveAs }, a.profile ? { profile: a.profile } : {}, a.redactTokenFiles ? { redactTokenFiles: a.redactTokenFiles } : {})));
  const carry = async (a) => {
    try {
      if (a.kind === 'call') {
        if (a.afterMs) await new Promise((res) => setTimeout(res, a.afterMs));
        const args = a.args ? Object.assign({}, a.args) : { ops: a.ops };
        if (a.tokenFile) args.seatToken = await readToken(a.tokenFile);
        const r = await call(a.tool, args);
        let ans;
        if (r.ok) {
          ans = { ok: true, data: r.data };
          for (const t of a.tokenOut || []) {
            const d = dig(ans, t.field);
            if (d.o && typeof d.o[d.key] === 'string') {
              await writeToken(t.path, d.o[d.key]);
              delete d.o[d.key];
            }
          }
        } else if (r.refused) {
          ans = { ok: false, error: { code: 'refused', fix: r.refused.reason } };
        } else {
          ans = { ok: false, error: r.error, data: r.data };
        }
        await writeJson(a.saveAs, ans);
      } else if (a.kind === 'git') {
        const g = await sh(gitCommand(a));
        await writeJson(a.saveAs, g.ref ? { ok: false, error: { code: 'refused', fix: g.ref.reason } } : { status: g.code, stdout: g.out });
      } else if (a.kind === 'helper') {
        const h = await sh('node ' + q(a.script) + ' ' + a.argv.map(q).join(' '));
        if (h.ref) {
          await writeJson(a.saveAs, { ok: false, error: { code: 'refused', fix: h.ref.reason } });
        } else {
          const s = splitOut(h.out);
          await writeJson(a.saveAs, { exit: h.code, stdout: s.raw, stderr: (s.errors.join('\n') + h.err).slice(0, 2000) });
        }
      } else if (a.kind === 'report') {
        if (a.to === 'user') reports.push(a.text);
        else await SendMessage({ to: a.to, message: a.text });
        await writeJson(a.saveAs, { ok: true, sent: a.to !== 'user' });
      } else if (a.kind === 'dispatch') {
        if (a.sendTo) await SendMessage({ to: a.sendTo, message: a.message });
        else await Agent(a.agent);
      }
    } catch (e) {
      await writeJson(a.saveAs, { ok: false, error: { code: 'carry_failed', fix: String(e && e.message).slice(0, 200) } });
    }
  };
  const unanswered = async (batch) => {
    const open = [];
    for (const a of batch) if (a.saveAs && !(await file(a.saveAs).exists())) open.push(a);
    return open;
  };
  const view = (open) => {
    const s = open.find((a) => a.kind === 'decide' || a.kind === 'wait');
    const out = { pending: open.filter((a) => a.kind === 'dispatch').map((a) => a.id), done: false };
    if (s) {
      out.stop = { kind: s.kind, id: s.id, saveAs: s.saveAs };
      if (s.decideKind) out.stop.decideKind = s.decideKind;
      if (s.method) out.stop.method = s.method;
      if (s.for) out.stop.for = s.for;
      if (s.accept) out.stop.accept = s.accept;
      if (s.reason) out.stop.reason = s.reason;
    }
    return finish(out);
  };
  // a dispatch answer may quote a token the seat was given: every value read from its redactTokenFiles is replaced before the save
  const redact = async (v, a) => {
    let text = JSON.stringify(v);
    for (const f of a.redactTokenFiles || []) {
      if (!(await file(f).exists())) continue;
      const token = (await file(f).text()).trim();
      if (token !== '') text = text.split(JSON.stringify(token).slice(1, -1)).join('[redacted-token]');
    }
    return JSON.parse(text);
  };
  const writeResults = async (batch) => {
    const results = [];
    for (const a of batch) {
      if (!a.saveAs) continue;
      const ans = await readJson(a.saveAs);
      results.push(ans && ans.ok === false ? { id: a.id, ok: false, error: ans.error } : { id: a.id, ok: true });
    }
    const p = runDir + '/step-results-' + batch[0].id + '.json';
    await writeJson(p, results);
    return p;
  };
  let resultsPath = null;
  if (runDir !== null) {
    const batchFile = runDir + '/step-batch.json';
    if (EVENT !== null) {
      resultsPath = runDir + '/step-event.json';
      await writeJson(resultsPath, [EVENT]);
    } else if (await file(batchFile).exists()) {
      const last = await readJson(batchFile);
      if (last.length === 0) return finish({ done: true });
      const refused = last.find(unsupported);
      if (refused) return finish({ failed: true, code: 'unsupported_action', kind: refused.kind, id: refused.id });
      for (const a of last) {
        if (!Object.prototype.hasOwnProperty.call(ANSWERS, a.id)) continue;
        const v = ANSWERS[a.id];
        const given = v !== null && typeof v === 'object' && typeof v.fromFile === 'string' ? JSON.parse(await file(v.fromFile).text()) : v;
        await writeJson(a.saveAs, a.kind === 'dispatch' ? await redact(given, a) : given);
      }
      const open = await unanswered(last);
      if (open.length) return view(open);
      resultsPath = await writeResults(last);
    }
  } else {
    await writeJson(SCRATCH + '/run-wave/request.json', Object.assign({ contract: 'run-wave/request-v1', scratchpad: SCRATCH }, REQUEST));
  }
  let starting = runDir === null;
  for (let round = 0; round < 50; round += 1) {
    const where = starting ? '--start ' + q(SCRATCH + '/run-wave/request.json') : '--run ' + q(runDir);
    const r = await helper('step', where + ' --executor ' + q(exFile) + (PRIOR_RESULT ? ' --prior-result ' + q(PRIOR_RESULT) : '') + (resultsPath ? ' --result ' + q(resultsPath) : ''));
    starting = false;
    if (r.ref) return finish({ failed: true, step: 'step', code: 'refused', refused: r.ref });
    if (r.code !== 0 || !r.json || !Array.isArray(r.json.actions)) return finish({ failed: true, step: 'step', code: r.code, err: r.err });
    const moved = typeof r.json.run === 'string' && r.json.run !== runDir;
    if (typeof r.json.run === 'string') runDir = r.json.run;
    const batch = r.json.actions;
    resultsPath = null;
    if (batch.length === 0) {
      if (moved) continue;
      return finish({ failed: true, step: 'step', code: 'empty_batch' });
    }
    const bad = batch.find(unsupported);
    if (bad) {
      await writeJson(runDir + '/step-batch.json', slimOf(batch));
      return finish({ failed: true, code: 'unsupported_action', kind: bad.kind, id: bad.id });
    }
    for (const a of batch) {
      if (a.kind === 'decide' || a.kind === 'wait' || a.kind === 'done') continue;
      await carry(a);
    }
    if (batch.some((a) => a.kind === 'done')) {
      await writeJson(runDir + '/step-batch.json', []);
      return finish({ done: true });
    }
    const slim = slimOf(batch);
    await writeJson(runDir + '/step-batch.json', slim);
    const open = await unanswered(slim);
    if (open.length) return view(open);
    resultsPath = await writeResults(slim);
  }
  return finish({ failed: true, step: 'step', code: 'round_limit' });
}
await stepLoop()
```

The return is `{run, pending: [dispatch ids], done, stop?, reports?}`, `stop` being `{kind, id, decideKind?, method?, saveAs, for?, accept?, reason?}`: never an answer body, a prompt or a token. A failure returns `{run, failed: true, code, ...}` (a refused helper call has `code: "refused"` and the refusal under `refused`); a `call` that names a director `profile`, a `workflow` action and any other action kind the loop does not carry are not carried out here and return `code: "unsupported_action"` with the action's `kind` and `id`. A batch holding one is not carried out at all, not even its earlier actions, and is saved to `<run>/step-batch.json` in its slim form (each action's `id`, `kind` and `saveAs`, plus `profile` and `redactTokenFiles` when present; a `decide` or `wait` whole); a rerun returns the same failure without calling `step` again.

**Answers.** A `decide` or `wait` answer saved at its `saveAs` is the only thing the model supplies; a bad `decide` answer comes back as a new `decide` action with the reason, once. Put it in `ANSWERS` under the action's id, as a JSON value or `{fromFile: <path>}`: a `wait`'s notification or output file (a message `wait` takes `{"text": "<answer>"}`, its first word lowercased one of the `accept` words the stop names; any other answer comes back as a new `wait` with a `reason`), a `decide`'s judgement (the method file its `method` names says how to make it; its `inputs` and `outputSchema` are in `<run>/step-batch.json`), or a finished dispatch's answer in the form `post-run.md` "Carrying out a batch" gives (`agentId` from its notification). The script saves each answer at that action's `saveAs` before it calls `step`. The Agent a Code Mode script starts is always a background one, so the loop starts every dispatch that way whatever its `background` flag (under executor kind `user-session` `step` sets the flag false) and holds its id in `pending` until its notification. A dispatch that is still running keeps its id in `pending`: run the script again with `ANSWERS` holding the finished ones, and with no answer for it the script returns the same view without calling `step`. Run only Step 7's run report (items with reasons) by hand, as `post-run.md` says.
