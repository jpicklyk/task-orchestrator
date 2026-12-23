// Import for side effect, first, from any test file that can reach the home folder: it spawns a process or
// calls code that reads the home. This process, and every child that inherits its environment, gets an empty
// HOME/USERPROFILE, so no test reads the developer's real ~/.claude. A test that sets its own home keeps it.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'to-hermetic-home-'));
process.env.HOME = dir;
process.env.USERPROFILE = dir;
process.on('exit', () => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // best effort
  }
});
