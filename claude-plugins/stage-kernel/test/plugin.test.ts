// The plugin as a folder: it stands alone, its build is current and each hook is registered once.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fixtureProject } from './project.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const made: string[] = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sk-plugin-'));
  made.push(dir);
  return dir;
};
after(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

// An empty home, so what the developer keeps under theirs cannot change a result.
const HOME = temp();

// Every file of the plugin that is its own: not vendored, not installed.
function own(dir = root): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === 'vendor' || e.name === 'node_modules') return [];
    const path = join(dir, e.name);
    return e.isDirectory() ? own(path) : [path];
  });
}

// Copies the named parts of the plugin, or all of it without its tests and installs.
function copy(parts?: string[]) {
  const to = temp();
  if (parts) for (const part of parts) cpSync(join(root, part), join(to, part), { recursive: true });
  else {
    cpSync(root, to, { recursive: true, filter: (from) => !['node_modules', 'test'].includes(relative(root, from)) });
  }
  return to;
}

function run(args: string[], input = '', cwd?: string) {
  return spawnSync(process.execPath, args, { input, cwd, encoding: 'utf8', env: { ...process.env, HOME, USERPROFILE: HOME, CLAUDE_PROJECT_DIR: '' } });
}

describe('self-contained', () => {
  test('no file holds an absolute host path', () => {
    const host = new RegExp(['(?<![A-Za-z])[A-Za-z]:[\\\\/]', '/' + 'Users/', '/' + 'home/'].join('|'));
    const found = own().filter((path) => host.test(readFileSync(path, 'utf8'))).map((path) => relative(root, path));
    assert.deepEqual(found, []);
  });

  test('every relative import, URL and markdown link resolves inside the plugin', () => {
    const patterns = [
      /\b(?:from|import)\s*\(?\s*'(\.{1,2}\/[^'$]*)'/g,
      /new URL\('(\.{1,2}[^'$]*)', import\.meta\.url\)/g,
    ];
    const link = /\]\((?!https?:|#|mailto:)([^)\s#]+)/g;
    const outside: string[] = [];
    let checked = 0;
    for (const path of own().filter((p) => /\.(mjs|js|ts|md)$/.test(p))) {
      const text = readFileSync(path, 'utf8');
      for (const pattern of path.endsWith('.md') ? [link] : patterns) {
        for (const [, target] of text.matchAll(pattern)) {
          checked++;
          const to = resolve(dirname(path), target);
          if (relative(root, to).startsWith('..') || !existsSync(to)) outside.push(`${relative(root, path)} -> ${target}`);
        }
      }
    }
    assert.ok(checked > 0);
    assert.deepEqual(outside, []);
  });

  test('a copy placed alone converts a config and runs a unit with no install', () => {
    const plugin = copy();
    const project = fixtureProject(temp());
    execFileSync('git', ['-C', project, 'init', '-q']);
    const adapter = join(plugin, 'adapter.mjs');
    const start = run([adapter, 'hook'], JSON.stringify({ cwd: project, hook_event_name: 'SessionStart' }));
    assert.match(JSON.parse(start.stdout).hookSpecificOutput.additionalContext, /- bug-fix:/);
    assert.ok(existsSync(join(project, '.stage-kernel', 'workflow.json')));
    const entered = run([adapter, 'apply'], JSON.stringify({ op: 'enter', unit: 'u', workflow: 'bug-fix' }), project);
    assert.equal(JSON.parse(entered.stdout).ok, true);
  });

  test('the converter loads its YAML parser with no install', async () => {
    const plugin = copy(['tools', 'dist', 'vendor']);
    const url = pathToFileURL(join(plugin, 'tools', 'from-config.mjs')).href;
    const out = run(['-e', `import(${JSON.stringify(url)}).then(async () => {
      const { parse } = await import(${JSON.stringify(pathToFileURL(join(plugin, 'vendor/yaml/dist/index.js')).href)});
      console.log(typeof parse);
    })`]);
    assert.equal(out.stdout.trim(), 'function', out.stderr);
  });

  test('the adapter and tools import only Node and the plugin itself', () => {
    const files = [join(root, 'adapter.mjs'), ...readdirSync(join(root, 'tools')).map((f) => join(root, 'tools', f))];
    const bare = files.flatMap((path) =>
      [...readFileSync(path, 'utf8').matchAll(/^\s*import\s+(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/gm)]
        .map((m) => m[1] ?? m[2])
        .filter((s) => !s.startsWith('.') && !s.startsWith('node:')));
    assert.deepEqual(bare, []);
  });
});

describe('the built file', () => {
  test('is current, and a changed one is reported as stale', () => {
    const plugin = copy(['src', 'tools', 'dist']);
    // Type stripping is experimental in Node; only that warning is silenced.
    const check = () => run(['--disable-warning=ExperimentalWarning', join(plugin, 'tools', 'build.mjs'), '--check']);
    assert.equal(check().status, 0, check().stderr);
    appendFileSync(join(plugin, 'dist', 'stage-kernel.js'), ' ');
    assert.equal(check().status, 1);
  });
});

describe('hooks', () => {
  test('each event is registered once, in hooks.json and nowhere in the skill', () => {
    const events = ['PostToolUse', 'PreToolUse', 'SessionStart', 'Stop', 'SubagentStart', 'SubagentStop', 'UserPromptSubmit'];
    const { hooks } = JSON.parse(readFileSync(join(root, 'hooks', 'hooks.json'), 'utf8'));
    assert.deepEqual(Object.keys(hooks).sort(), events);
    for (const event of events) assert.equal(hooks[event].flatMap((e: any) => e.hooks).length, 1, event);
    const [, frontmatter] = readFileSync(join(root, 'skills', 'stage-kernel', 'SKILL.md'), 'utf8').split('---\n');
    assert.match(frontmatter, /^name: stage-kernel$/m);
    assert.doesNotMatch(frontmatter, /^hooks:/m);
    const manifest = JSON.parse(readFileSync(join(root, '.claude-plugin', 'plugin.json'), 'utf8'));
    assert.equal(manifest.hooks, undefined); // hooks/hooks.json loads by itself; naming it too would load it twice
  });
});
