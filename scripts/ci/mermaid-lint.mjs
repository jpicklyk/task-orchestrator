// Finds a `;` in Mermaid sequence-diagram text. Mermaid reads it as the end of a statement, so the
// rest of the line is parsed as a new one and GitHub shows an error instead of the diagram.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENTITY = /#\w+;/g;

/** Returns the 1-based line numbers of unencoded semicolons in the Markdown's sequence diagrams. */
export function findSemicolons(markdown) {
  const hits = [];
  let fence = null;
  let sequence = false;
  markdown.split(/\r?\n/).forEach((line, index) => {
    if (fence === null) {
      const open = /^\s*(`{3,}|~{3,})\s*mermaid\b/.exec(line);
      if (open) [fence, sequence] = [open[1], false];
      return;
    }
    if (line.trim().startsWith(fence)) {
      fence = null;
      return;
    }
    const text = line.trim();
    if (text === '' || text.startsWith('%%')) return;
    // Front matter may come before the diagram type.
    if (!sequence) {
      sequence = /^sequenceDiagram\b/.test(text);
      return;
    }
    // A semicolon that ends the line only closes the statement.
    if (text.replace(ENTITY, '').replace(/;$/, '').includes(';')) {
      hits.push(index + 1);
    }
  });
  return hits;
}

/** Scans every tracked Markdown file under `root`; returns `path:line` for each hit. */
export function scan(root) {
  return execFileSync('git', ['-C', root, 'ls-files', '-z', '--', '*.md'], { encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
    .flatMap((file) => findSemicolons(readFileSync(resolve(root, file), 'utf8')).map((line) => `${file}:${line}`));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const hits = scan(resolve(fileURLToPath(import.meta.url), '../../..'));
  for (const hit of hits) console.error(`${hit}: ';' ends a Mermaid sequence statement; write it as #59;`);
  process.exit(hits.length === 0 ? 0 : 1);
}
