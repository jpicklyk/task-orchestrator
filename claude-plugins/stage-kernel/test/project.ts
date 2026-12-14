// A throwaway project holding the fixture config, its rule files and one project skill.
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONFIG = fileURLToPath(new URL('./fixtures/project.yaml', import.meta.url));

export function fixtureProject(dir = mkdtempSync(join(tmpdir(), 'sk-project-'))): string {
  const write = (path: string, text: string) => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  write('.taskorchestrator/rules/closure-notes.md', '---\nname: closure-notes\n---\nRecord only what the diff does not show.\n');
  write('.taskorchestrator/rules/zero-warnings.md', 'A compiler warning fails the build: fix it where it is.\n');
  write('.claude/skills/house-style/SKILL.md', '---\nname: house-style\ndescription: The fixture project\'s own skill.\n---\n');
  copyFileSync(CONFIG, join(dir, '.taskorchestrator', 'config.yaml'));
  return dir;
}
