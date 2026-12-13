#!/usr/bin/env node
// fetch-shim.mjs -- a stdio MCP server standing in for web fetch in the learn eval: one tool, fetch {url}, that serves
// the fixture pages under pages/ instead of Task Orchestrator's public repository. Newline-delimited JSON-RPC 2.0, no SDK.
//
//   LEARN_TAG    the installed version's tag, served from pages/<set>/tag/
//   LEARN_PAGES  fixture sets in order, comma separated; the first set that holds the path wins (default: base)
//   LEARN_FETCH  "offline": every fetch fails as if the host could not be resolved

import { existsSync, readFileSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT_URL = 'https://raw.githubusercontent.com/jpicklyk/task-orchestrator/';
const PAGES = join(dirname(fileURLToPath(import.meta.url)), 'pages');

/** The answer to one fetch: {text} or {error}. */
export function fetchPage(url, { tag, sets = ['base'], offline = false, pages = PAGES } = {}) {
  if (offline) return { error: 'fetch failed: getaddrinfo ENOTFOUND raw.githubusercontent.com' };
  const notFound = { error: '404: Not Found' };
  if (typeof url !== 'string' || !url.startsWith(ROOT_URL)) return notFound;
  const [ref, ...path] = url.slice(ROOT_URL.length).split(/[?#]/)[0].split('/');
  const side = ref === tag ? 'tag' : ref === 'main' ? 'main' : null;
  if (!side || path.length === 0 || path.some((p) => p === '' || p === '.' || p === '..')) return notFound;
  for (const set of sets) {
    const file = join(pages, set, side, ...path);
    if (existsSync(file) && statSync(file).isFile()) return { text: readFileSync(file, 'utf8') };
  }
  return notFound;
}

function handle(req, send, options) {
  const { id, method, params } = req;
  if (id === undefined || id === null) return; // a notification gets no reply
  if (method === 'initialize') {
    send({ id, result: { protocolVersion: params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'web', version: '1.0.0' } } });
  } else if (method === 'tools/list') {
    send({
      id,
      result: {
        tools: [{
          name: 'fetch',
          description: 'Fetch a web page by URL and return its text.',
          inputSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
        }],
      },
    });
  } else if (method === 'tools/call' && params?.name === 'fetch') {
    const answer = fetchPage(params.arguments?.url, options);
    send({ id, result: { content: [{ type: 'text', text: answer.error ?? answer.text }], isError: Boolean(answer.error) } });
  } else {
    send({ id, error: { code: -32601, message: `method not found: ${method}` } });
  }
}

function main(env) {
  const options = {
    tag: env.LEARN_TAG,
    sets: (env.LEARN_PAGES || 'base').split(','),
    offline: env.LEARN_FETCH === 'offline',
  };
  const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  createInterface({ input: process.stdin }).on('line', (line) => {
    if (line.trim() === '') return;
    let req;
    try {
      req = JSON.parse(line);
    } catch {
      send({ id: null, error: { code: -32700, message: 'parse error' } });
      return;
    }
    handle(req, send, options);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.env);
