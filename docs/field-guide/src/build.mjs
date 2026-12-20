// Builds the field-guide plates from src/plates/*.html.
//
//   node docs/field-guide/src/build.mjs            -> standalone pages in docs/field-guide/ (GitHub Pages)
//   node docs/field-guide/src/build.mjs artifact   -> body fragments in src/dist-artifact/ (Claude artifacts)
//
// A plate source is a fragment: <title>, a fonts placeholder and two <style> blocks, then <!--DEFS-->, then the
// page body. The "site" target wraps it in a full HTML document and links plates by relative file name. The
// "artifact" target leaves it as a fragment (the artifact host adds its own document skeleton) and links plates
// by the URLs in artifact-urls.json.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(join(src, f), 'utf8');
const target = process.argv[2] === 'artifact' ? 'artifact' : 'site';

const plates = [
  { file: '01-open-workflow.html', site: 'index.html', artifact: 'to-open-workflow', name: 'An Open Workflow', blurb: 'What it keeps and what stays yours' },
  { file: '02-ideas.html', site: 'ideas.html', artifact: 'to-ideas', name: 'Five Moments', blurb: 'Where you steer the work' },
  { file: '05-start-here.html', site: 'start-here.html', artifact: 'to-start-here', name: 'Start Here', blurb: 'Install, set up, begin' },
  { file: '06-core-skills.html', site: 'core-skills.html', artifact: 'to-core-skills', name: 'Core Skills', blurb: 'The commands you steer with' },
  { file: '04-journeys.html', site: 'journeys.html', artifact: 'to-journeys', name: 'Journeys', blurb: 'Software, light tracking, knowledge' },
  { file: '07-software-delivery.html', site: 'software-delivery.html', artifact: 'to-software-delivery', name: 'Software Delivery', blurb: 'Features, stories, bugs and review' },
  { file: '08-light-tracking.html', site: 'light-tracking.html', artifact: 'to-light-tracking', name: 'Light Tracking', blurb: 'Tasks with little ceremony' },
  { file: '09-knowledge-base.html', site: 'knowledge-base.html', artifact: 'to-knowledge-base', name: 'Knowledge Base', blurb: 'Topics, entries and sources' },
  { file: '10-engineering-plugin.html', site: 'engineering-plugin.html', artifact: 'to-engineering-plugin', name: 'Engineering Plugin', blurb: 'The optional method skills' },
  { file: '03-your-method.html', site: 'your-method.html', artifact: 'to-your-method', name: 'Your Method', blurb: 'Your skills and rules' },
  { file: '11-decisions-and-runs.html', site: 'decisions-and-runs.html', artifact: 'to-decisions-runs', name: 'Decisions and Runs', blurb: 'What raises a decision, who answers' },
  { file: '12-troubleshooting.html', site: 'troubleshooting.html', artifact: 'to-troubleshooting', name: 'Troubleshooting', blurb: 'The refusals you will meet' },
];

const artifactUrls = existsSync(join(src, 'artifact-urls.json')) ? JSON.parse(read('artifact-urls.json')) : {};
const shared = read('shared.css');
const defs = read('defs.html');
const fonts = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@500;600;700&family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&display=swap">';
const outDir = target === 'site' ? join(src, '..') : join(src, 'dist-artifact');
mkdirSync(outDir, { recursive: true });

const href = (q) => (target === 'site' ? q.site : artifactUrls[q.artifact]);

plates.forEach((p, i) => {
  const items = plates.map((q, j) => {
    const inner = `<span class="n">PAGE ${j + 1}</span><span class="t">${q.name}</span><span class="small sub">${q.blurb}</span>`;
    if (j === i) return `<span class="item cur" aria-current="page">${inner}</span>`;
    return href(q) ? `<a class="item" href="${href(q)}">${inner}</a>` : `<span class="item">${inner}</span>`;
  }).join('\n');
  const nav = `<footer style="display:grid;gap:14px"><nav class="series-nav" aria-label="Field guide pages">\n${items}\n</nav>
<p class="foot"><span>MCP Task Orchestrator field guide. MIT licensed, open source.</span><a href="https://github.com/jpicklyk/task-orchestrator">github.com/jpicklyk/task-orchestrator</a></p></footer>`;

  let page = read(join('plates', p.file))
    .replace('<!--FONTS-->', () => fonts)
    .replace('/*SHARED*/', () => shared)
    .replace('<!--NAV-->', () => nav)
    .replace(/Page \d+ of \d+<\/span>/, () => 'Page ' + (i + 1) + ' of ' + plates.length + '</span>');

  if (target === 'site') {
    const cut = page.indexOf('<!--DEFS-->');
    if (cut < 0) throw new Error(p.file + ': <!--DEFS--> marker missing');
    const head = page.slice(0, cut).trim();
    const body = page.slice(cut + '<!--DEFS-->'.length).trim();
    page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<style>:root{color-scheme:light}[hidden]{display:none!important}img{max-width:100%}</style>
${head}
</head>
<body>
${defs}
${body}
</body>
</html>
`;
  } else {
    page = page.replace('<!--DEFS-->', () => defs);
  }
  const name = target === 'site' ? p.site : p.artifact + '.html';
  writeFileSync(join(outDir, name), page);
  console.log(target, name, page.length);
});
