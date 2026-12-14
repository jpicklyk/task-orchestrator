// Builds dist/stage-kernel.js: the sources with their types stripped, joined into one script that holds
// no import or export, so it can be evaluated anywhere. Uses Node only.
//   node tools/build.mjs           writes the file
//   node tools/build.mjs --check   writes nothing, and fails when the committed file differs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const read = (name) => readFileSync(new URL(`../src/${name}.ts`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
// Dependencies first.
const parts = ['definition', 'engine', 'cli', 'bundle'].map((name) => {
  const body = stripTypeScriptTypes(read(name))
    .replace(/^import\b[^;]*;/gm, '')
    .replace(/^export (?=(async )?(function|const|let|class)\b)/gm, '');
  if (/^(import|export)\b/m.test(body)) throw new Error(`${name}.ts has an import or export the build cannot join`);
  // Stripped types leave blank space behind.
  return `// ${name}\n${body.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()}`;
});
const built = `(() => {\n${parts.join('\n\n')}\n})();\n`;
const target = new URL('../dist/stage-kernel.js', import.meta.url);

if (process.argv.includes('--check')) {
  if (!existsSync(target) || readFileSync(target, 'utf8') !== built) {
    console.error('dist/stage-kernel.js is stale: run node tools/build.mjs and commit the result.');
    process.exit(1);
  }
} else {
  mkdirSync(new URL('../dist/', import.meta.url), { recursive: true });
  writeFileSync(target, built);
}
