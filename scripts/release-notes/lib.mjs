// Release-notes tooling, shared by changelog-check.mjs, release-notes.mjs and fold.mjs.
//
// Copied into a project by the release-notes skill's install.mjs; the copy in the skill is the source.
// Every project setting comes from <fragmentsDir>/config.json (see loadConfig), so this file is the same
// in every project and an upgrade is a plain copy.

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// The version of this tooling. Kept equal to the plugin version by lib.test.mjs.
export const TOOLING_VERSION = '0.1.1';

export const FRAGMENTS_DIR = 'changelog.d';
export const CONFIG_PATH = `${FRAGMENTS_DIR}/config.json`;
export const DEFAULT_HEADINGS = ['Breaking Changes', 'Added', 'Changed', 'Fixed', 'Removed', 'Security'];
// Headings that only a version section carries, written by hand at release time.
export const RELEASE_HEADINGS = ['Highlights', 'Upgrading'];
export const OPT_OUT_RE = /^Changelog: none \(\s*\S.*\)\s*$/m;

const DEFAULTS = {
  repoUrl: '',
  changelog: 'CHANGELOG.md',
  tagPrefix: 'v',
  releaseBranchPrefix: 'release-pr/',
  baseBranch: 'main',
  areas: [],
  headings: DEFAULT_HEADINGS,
  behaviourPaths: { include: [], exclude: [] },
  userFacing: { yes: [], no: [] },
};

// Normalises a parsed config object: fills defaults, turns `areas` into [{ name, covers }].
export function normaliseConfig(raw = {}) {
  const c = { ...DEFAULTS, ...raw };
  c.areas = (c.areas ?? []).map((a) => (typeof a === 'string' ? { name: a, covers: '' } : { covers: '', ...a }));
  c.headings = c.headings?.length ? c.headings : DEFAULT_HEADINGS;
  c.behaviourPaths = { include: [], exclude: [], ...(c.behaviourPaths ?? {}) };
  c.userFacing = { yes: [], no: [], ...(c.userFacing ?? {}) };
  for (const bad of c.headings.filter((h) => RELEASE_HEADINGS.includes(h))) {
    throw new Error(`config: "${bad}" is a release-only heading and cannot be a fragment heading`);
  }
  return c;
}

export function loadConfig(root = process.cwd(), path = CONFIG_PATH) {
  const file = join(root, path);
  if (!existsSync(file)) throw new Error(`no ${path}: run the release-notes skill's install.mjs first`);
  return normaliseConfig(JSON.parse(readFileSync(file, 'utf8')));
}

// The repository's web URL: the config, else the GitHub Actions environment.
export function repoUrl(config, env = process.env) {
  if (config.repoUrl) return config.repoUrl.replace(/\/+$/, '');
  if (env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY) return `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}`;
  return '';
}

// ---------------------------------------------------------------- paths

// A small glob: `**` any number of directories, `*` within one segment, `?` one character.
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (ch === '*') re += '[^/]*';
    else if (ch === '?') re += '[^/]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  // A pattern ending in `/` names a directory and everything under it.
  if (glob.endsWith('/')) re += '.*';
  return new RegExp(`^${re}$`);
}

export function isBehaviourPath(path, config) {
  const { include, exclude } = config.behaviourPaths;
  const hit = (globs) => globs.some((g) => globToRegExp(g).test(path));
  return hit(include) && !hit(exclude);
}

export function isFragment(path) {
  return new RegExp(`^${FRAGMENTS_DIR}/(?!README\\.md$)[^/]+\\.md$`).test(path);
}

// ---------------------------------------------------------------- tags

// { base: 'X.Y.Z', pre: null | 'rc.1' } or null. The tag prefix comes from the config.
export function parseTag(tag, config) {
  const prefix = (config?.tagPrefix ?? 'v').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`^${prefix}(\\d+\\.\\d+\\.\\d+)(?:-([0-9A-Za-z.-]+))?$`).exec(tag);
  return m ? { base: m[1], pre: m[2] ?? null } : null;
}

// ---------------------------------------------------------------- fragments

function bulletRegExp(config) {
  const area = config.areas.length ? `(?:${config.areas.map((a) => a.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}): ` : '';
  return new RegExp(`^- \\*\\*${area}[^*]*[^*\\s]\\.\\*\\* \\S`);
}

export function bulletShape(config) {
  return config.areas.length ? '- **<Area>: <headline>.** <text>' : '- **<headline>.** <text>';
}

// Problems of one fragment's text; empty means it passes.
export function checkFragment(text, config) {
  const problems = [];
  const bullet = bulletRegExp(config);
  let headings = 0;
  let anyHeading = false;
  let bullets = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '') continue;
    const h = /^(#{1,6}) (.*)$/.exec(line);
    if (h) {
      anyHeading = true;
      if (h[1] !== '###' || !config.headings.includes(h[2].trim())) {
        problems.push(`heading "${line.trim()}" is not one of ${config.headings.map((n) => `### ${n}`).join(', ')}`);
      } else headings += 1;
    } else if (/^- /.test(line)) {
      bullets += 1;
      if (!bullet.test(line)) {
        const areas = config.areas.length ? ` with Area one of ${config.areas.map((a) => a.name).join(', ')}` : '';
        problems.push(`bullet "${line.slice(0, 60)}" is not "${bulletShape(config)}"${areas}`);
      }
    } else if (!/^\s/.test(line)) {
      problems.push(`line "${line.slice(0, 60)}" is neither a heading, a bullet nor an indented continuation`);
    }
  }
  if (headings === 0) {
    problems.push(anyHeading ? 'no valid heading: every heading is outside the fragment headings' : 'no heading: start with a fragment heading');
  }
  if (bullets === 0) problems.push('no bullet');
  return problems;
}

// A fragment's bullets by heading: Map<heading, string[]> where each entry is one bullet with its continuations.
export function parseFragment(text) {
  const out = new Map();
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const h = /^### (.+?)\s*$/.exec(line);
    if (h) {
      current = h[1];
      if (!out.has(current)) out.set(current, []);
    } else if (current && /^- /.test(line)) out.get(current).push(line);
    else if (current && /^\s+\S/.test(line) && out.get(current).length) {
      const list = out.get(current);
      list[list.length - 1] += `\n${line}`;
    }
  }
  return out;
}

// ---------------------------------------------------------------- pull request check

// files: [{ status, path, from?, pure? }] from `git diff --name-status -M` (`pure` marks a 100% rename);
// read(path) returns the file's text at the pull request head.
export function checkChangelog({ files, read, body = '', headRef = '', config }) {
  const problems = [];
  const release = headRef.startsWith(config.releaseBranchPrefix);
  const changed = files.filter((f) => f.status !== 'D');
  const fragments = changed.filter((f) => isFragment(f.path) && !f.pure);

  for (const f of fragments) {
    for (const p of checkFragment(read(f.path), config)) problems.push(`${f.path}: ${p}`);
  }
  if (!release && files.some((f) => f.path === config.changelog)) {
    problems.push(`${config.changelog} is edited outside a release pull request: write a fragment under ${FRAGMENTS_DIR}/ instead`);
  }
  if (release) {
    const tag = headRef.slice(config.releaseBranchPrefix.length);
    const t = parseTag(tag, config);
    if (t && t.pre === null) {
      for (const p of buildReleaseNotes(read(config.changelog), tag, config).problems ?? []) {
        problems.push(`${config.changelog}, release notes for ${tag}: ${p}`);
      }
    }
  }
  if (!release && fragments.length === 0 && !OPT_OUT_RE.test(body)) {
    const touched = files.filter((f) => isBehaviourPath(f.path, config) || (f.from && isBehaviourPath(f.from, config)));
    if (touched.length > 0) {
      problems.push(
        `the change touches behaviour (${touched.slice(0, 3).map((f) => f.path).join(', ')}${touched.length > 3 ? ', ...' : ''}) ` +
          `but adds no ${FRAGMENTS_DIR}/<id>.md fragment; add one, or put a "Changelog: none (<why>)" line in the pull request body`,
      );
    }
  }
  return problems;
}

// ---------------------------------------------------------------- version sections

// Index range [start, end) of the `## [version]` section in the changelog's lines, or null.
// The header is matched as a plain string: a version holds `.` and sits inside brackets.
export function sectionRange(lines, version) {
  const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
  if (start < 0) return null;
  const next = lines.slice(start + 1).findIndex((l) => l.startsWith('## ['));
  return [start, next < 0 ? lines.length : start + 1 + next];
}

export function extractSection(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const r = sectionRange(lines, version);
  return r ? lines.slice(r[0] + 1, r[1]) : null;
}

// A section's lines (without its header) as { summary, subs: [[name, text]], rule } where rule marks a
// trailing `---` separator.
export function splitSection(lines) {
  const subs = [];
  const summary = [];
  let current = null;
  for (const line of lines) {
    const h = /^### (.+?)\s*$/.exec(line);
    if (h) {
      current = [];
      subs.push([h[1], current]);
    } else if (current) current.push(line);
    else summary.push(line);
  }
  const all = (current ?? summary).join('\n');
  const rule = /\n---\s*$/.test(`\n${all.trimEnd()}`);
  const text = (ls) => ls.join('\n').replace(/(^|\n)---\s*$/, '').trim();
  return { summary: text(summary), subs: subs.map(([n, ls]) => [n, text(ls)]), rule };
}

// Rewrites repo-relative markdown link targets to `<repo>/blob/<tag>/<path>`, because a release page does not
// resolve repo paths. Targets with a scheme, a protocol-relative `//` target and `#anchor` targets stay.
export function absolutizeLinks(text, tag, repo) {
  if (!repo) return text;
  return text.replace(/\]\(([^)\s]+)((?:\s+"[^"]*")?)\)/g, (whole, target, title) => {
    if (target.startsWith('#') || target.startsWith('//') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)) return whole;
    return `](${repo}/blob/${tag}/${target.replace(/^(?:\.\/|\/)+/, '')}${title})`;
  });
}

// The GitHub release body for a stable tag: { body } or { problems }.
export function buildReleaseNotes(changelog, tag, config, env = process.env) {
  const t = parseTag(tag, config);
  if (!t || t.pre !== null) return { problems: [`${tag} is not a stable ${config.tagPrefix}X.Y.Z tag`] };
  const section = extractSection(changelog, t.base);
  if (section === null) return { problems: [`${config.changelog} has no "## [${t.base}]" section`] };
  const { summary, subs } = splitSection(section);
  const sub = (name) => subs.find(([n]) => n === name)?.[1] ?? '';
  const highlights = sub('Highlights');
  const upgrading = sub('Upgrading');
  const problems = [];
  if (!summary) problems.push(`the ${t.base} section has no summary between its header and its first ### heading`);
  if (!/^- /m.test(highlights)) problems.push(`the ${t.base} section has no "### Highlights" bullets`);
  if (problems.length) return { problems };
  const repo = repoUrl(config, env);
  const parts = [summary, `### Highlights\n\n${highlights}`];
  if (upgrading) parts.push(`### Upgrading\n\n${upgrading}`);
  const body = absolutizeLinks(parts.join('\n\n'), tag, repo);
  const link = repo ? `\n\n[Full changelog for ${t.base}](${repo}/blob/${tag}/${config.changelog})` : '';
  return { body: `${body}${link}\n` };
}

// ---------------------------------------------------------------- folding

// Folds fragments into the `## [version]` section of the changelog text. fragments: [{ path, text }].
// A new section goes above the newest existing version (below an `## [Unreleased]` section); an existing one
// keeps its summary and subsections and gains the bullets under the matching headings.
// Returns { changelog, warnings } or { problems }. With legacy: true a fragment that fails the format check is
// folded anyway (its headings kept, unknown ones after the known ones) and named in warnings, for a project
// adopting the format with older fragments still waiting: the person folding then edits those bullets by hand.
export function foldFragments(changelog, fragments, version, date, config, { legacy = false } = {}) {
  const problems = [];
  for (const f of fragments) for (const p of checkFragment(f.text, config)) problems.push(`${f.path}: ${p}`);
  if (problems.length && !legacy) return { problems };

  const eol = changelog.includes('\r\n') ? '\r\n' : '\n';
  const lines = changelog.split(/\r?\n/);
  const range = sectionRange(lines, version);
  const existing = range ? splitSection(lines.slice(range[0] + 1, range[1])) : { summary: '', subs: [], rule: false };
  // A heading that appears twice in an existing section is merged, so none of its bullets is lost.
  const subs = new Map();
  for (const [n, t] of existing.subs) subs.set(n, [subs.get(n), t].filter(Boolean).join('\n'));
  for (const f of fragments) {
    for (const [heading, bullets] of parseFragment(f.text)) {
      if (!bullets.length) continue;
      const before = subs.get(heading);
      subs.set(heading, [before, bullets.join('\n')].filter(Boolean).join('\n'));
    }
  }
  const order = [...RELEASE_HEADINGS, ...config.headings];
  const named = [...order.filter((n) => subs.has(n)), ...[...subs.keys()].filter((n) => !order.includes(n))];
  // An existing header keeps a real date (a section already released); a placeholder such as `Unreleased` gets the date.
  const kept = range ? lines[range[0]] : null;
  const header = kept && /^## \[[^\]]+\] - \d{4}-\d{2}-\d{2}\s*$/.test(kept) ? kept : `## [${version}] - ${date}`;
  const out = [header, ''];
  if (existing.summary) out.push(existing.summary, '');
  for (const n of named) out.push(`### ${n}`, '', subs.get(n), '');
  if (existing.rule) out.push('---', '');

  const rendered = out.join('\n').split('\n');
  let result;
  if (range) {
    result = [...lines.slice(0, range[0]), ...rendered, ...lines.slice(range[1])];
  } else {
    let at = lines.findIndex((l) => l.startsWith('## [') && !/^## \[unreleased\]/i.test(l));
    if (at < 0) {
      at = lines.length;
      while (at > 0 && lines[at - 1].trim() === '') at -= 1;
      rendered.unshift('');
    }
    result = [...lines.slice(0, at), ...rendered, ...lines.slice(at)];
  }
  return { changelog: result.join(eol), warnings: problems };
}
