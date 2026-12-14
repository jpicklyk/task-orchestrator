// Entry of the one-file build. Evaluating the file anywhere defines globalThis.StageKernel.
// Running it with node also starts the command line.
import { apply, emptyState } from './engine.ts';
import { validateDefinition } from './definition.ts';
import { applyToFile, main } from './cli.ts';

(globalThis as any).StageKernel = { apply, emptyState, validateDefinition, applyToFile };

const script = typeof process !== 'undefined' ? process.argv?.[1] : undefined;
if (script !== undefined && /(^|[\\/])stage-kernel(\.js)?$/.test(script)) {
  process.exitCode = main(process.argv.slice(2));
}
