#!/usr/bin/env node
// fake-host.mjs -- a stdio MCP server standing in for the desktop host's session tools in the director eval.
// A headless `claude -p` session has no host tools; this offers archive_session only. Newline-delimited JSON-RPC 2.0,
// no SDK. Every archive_session call is appended as one JSON line {tool, arguments} to the file in FAKE_HOST_LOG.

import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);

function handle(req) {
  const { id, method, params } = req;
  if (id === undefined || id === null) return; // a notification gets no reply
  if (method === 'initialize') {
    send({ id, result: { protocolVersion: (params && params.protocolVersion) || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake-host', version: '1.0.0' } } });
  } else if (method === 'tools/list') {
    send({
      id,
      result: {
        tools: [{
          name: 'archive_session',
          description: 'Archive a finished session.',
          inputSchema: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'] },
        }],
      },
    });
  } else if (method === 'tools/call') {
    const args = (params && params.arguments) || {};
    if (!params || params.name !== 'archive_session' || typeof args.sessionId !== 'string') {
      send({ id, error: { code: -32602, message: 'archive_session needs a string sessionId' } });
      return;
    }
    if (process.env.FAKE_HOST_LOG) appendFileSync(process.env.FAKE_HOST_LOG, `${JSON.stringify({ tool: params.name, arguments: args })}\n`);
    send({ id, result: { content: [{ type: 'text', text: `archived ${args.sessionId}` }] } });
  } else {
    send({ id, error: { code: -32601, message: `method not found: ${method}` } });
  }
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (line.trim() === '') return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    send({ id: null, error: { code: -32700, message: 'parse error' } });
    return;
  }
  handle(req);
});
