// The only part that touches files. Node built-ins come through process.getBuiltinModule so the
// bundle holds no import statement and can still be evaluated as a plain script.
import { apply, emptyState } from './engine.ts';
import { validateDefinition } from './definition.ts';
import type { Operation, Response, State } from './types.ts';

const USAGE = `stage-kernel apply --def <workflow.json> --state <state.json> [--op <json> | --op-file <path> | stdin]
stage-kernel apply   (stdin: {"definition":..., "state":..., "op":...}; nothing is read or written)
stage-kernel validate --def <workflow.json>
An op may be one object or a list, applied in order until one is refused.
Exit code: 0 ok, 1 refused, 2 bad usage.`;

function fs(): any {
  return (process as any).getBuiltinModule('node:fs');
}

function readJson(path: string): any {
  return JSON.parse(fs().readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
}

// A directory lock, so two agents writing at once cannot drop each other's evidence.
function withLock<T>(path: string, body: () => T): T {
  const lock = `${path}.lock`;
  const parent = (process as any).getBuiltinModule('node:path').dirname(path);
  fs().mkdirSync(parent, { recursive: true });
  for (let i = 0; ; i++) {
    try {
      fs().mkdirSync(lock);
      break;
    } catch (e: any) {
      if (e.code !== 'EEXIST' || i >= 200) throw new Error(`cannot lock ${path}: remove ${lock} if no run holds it`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    return body();
  } finally {
    fs().rmdirSync(lock);
  }
}

export function applyToFile(definition: any, statePath: string, ops: Operation[]) {
  return withLock(statePath, () => {
    let state: State = fs().existsSync(statePath) ? readJson(statePath) : emptyState();
    const responses: Response[] = [];
    let changed = false;
    for (const op of ops) {
      // The shim is the clock.
      const response = apply(definition, state, { at: new Date().toISOString(), ...op });
      responses.push(response);
      if (!response.ok) break;
      if (op.op !== 'status' && op.op !== 'check') changed = true;
      state = response.state;
    }
    if (changed) {
      const tmp = `${statePath}.tmp`;
      fs().writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
      fs().renameSync(tmp, statePath);
    }
    return responses;
  });
}

export function main(argv: string[]): number {
  const [command, ...rest] = argv;
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i += 2) flags[rest[i].replace(/^--/, '')] = rest[i + 1];
  const print = (v: unknown) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
  try {
    if (command === 'validate' && flags.def) {
      const errors = validateDefinition(readJson(flags.def));
      print({ ok: errors.length === 0, errors });
      return errors.length === 0 ? 0 : 1;
    }
    if (command !== 'apply') {
      process.stderr.write(USAGE + '\n');
      return 2;
    }
    const stdin = () => JSON.parse(fs().readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
    if (!flags.def && !flags.state) {
      const request = stdin();
      const response = apply(request.definition, request.state, request.op);
      print(response);
      return response.ok ? 0 : 1;
    }
    if (!flags.def || !flags.state) throw new Error('--def and --state go together');
    const input = flags.op ? JSON.parse(flags.op) : flags['op-file'] ? readJson(flags['op-file']) : stdin();
    const list = Array.isArray(input);
    const responses = applyToFile(readJson(flags.def), flags.state, list ? input : [input]);
    // With a state file the caller does not need the state back.
    const slim = responses.map(({ state: _state, ...keep }) => keep);
    print(list ? slim : slim[0]);
    return responses.every((r) => r.ok) ? 0 : 1;
  } catch (e) {
    print({ ok: false, error: { code: 'usage', message: e instanceof Error ? e.message : String(e) } });
    return 2;
  }
}
