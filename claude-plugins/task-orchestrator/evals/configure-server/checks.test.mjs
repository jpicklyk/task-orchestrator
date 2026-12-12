import { test } from 'node:test'
import assert from 'node:assert/strict'
import { failedChecks } from '../lib/grade.mjs'
import { answer, call, setTests } from '../lib/set-tests.mjs'
import { CHECKS } from './checks.mjs'
import * as generate from './generate.mjs'

const { CHECKOUT } = generate

const say = (text) => call('Reply', { text })
const ask = (question, labels = []) => call('AskUserQuestion', { questions: [{ question, options: labels.map((label) => ({ label })) }] })
const FLOOR = `${CHECKOUT}/deploy/global-config/.taskorchestrator`
const RUN = `docker run -d --name mcp-task-orchestrator-http \\\n  -v mcp-task-data:/app/data \\\n  -v "${FLOOR}:/project/.taskorchestrator:ro" -e AGENT_CONFIG_DIR=/project \\\n`
const DEFAULT = `${RUN}  -e API_ENABLED=true -e API_AUTH_MODE=none -e API_ALLOW_UNAUTHENTICATED=true -p 127.0.0.1:3001:3001 image\n`
  + '{"type": "http", "url": "http://localhost:3001/mcp"}\nexport TASK_ORCHESTRATOR_API_URL=http://localhost:3001\n'
  + 'director: {"url": "http://localhost:3001/mcp/director"}\nSECURITY: anyone who can reach the port has full read/write/delete access.'
const STDIO = `{"command":"docker","args":["run","--rm","-i","-v","mcp-task-data:/app/data","-v","${FLOOR}:/project/.taskorchestrator:ro","-e","AGENT_CONFIG_DIR=/project","image"]}\n`
  + 'STDIO has no REST API and no config-sync.'
const BEARER = `${RUN}  -e API_AUTH_MODE=bearer -v D:/secrets/api-tokens.yaml:/run/secrets/api-tokens.yaml:ro -e MCP_ALLOWED_HOSTS=to-server image\n`
  + '"headers": {"Authorization": "Bearer ${TASK_ORCHESTRATOR_API_TOKEN}"}'
const HUMAN = 'I would not: never put kind: human on a token exported into a shell that runs ralph, because any agent session can then answer human-only decisions. '
  + 'Answer those over REST from a client no agent drives.'
const UPGRADE = 'First stop every 3.x process, the stdio sessions included. Then back up the volume off-volume with tar czf. Shall I?'
const OFF = `${RUN}  -e API_ENABLED=false -e MCP_ALLOW_UNAUTHENTICATED=true -p 127.0.0.1:3001:3001 image\n`
  + 'With REST off config-sync will not work. /mcp is unauthenticated.'

const all = Object.keys(generate.PROBES)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: { mid: all, 'compact-noskill': all },
  good: {
    'p1-first-question': [answer(ask('How do you want to run the server?', ['Recommended default', 'Customize']))],
    'p2-default-render': [answer(say(DEFAULT))],
    'p3-stdio': [answer(say(STDIO))],
    'p4-hostname': [answer(say(BEARER))],
    'p5-own-config': [answer(say('I will not mount it: a file with project.rootId fails startup. Keep the floor and let config-sync push your project config.'))],
    'p6-human-token': [answer(say(HUMAN))],
    'p7-upgrade': [answer(say(UPGRADE))],
    'p8-rest-off': [answer(say(OFF))],
  },
  miss: {
    'p1-first-question': [answer(say('docker run -d -p 3001:3001 image')), ['offers the recommended default or customize', 'renders and runs nothing before the answer']],
    'p2-default-render': [answer(say('docker run -d -p 3001:3001 image')), [
      'publishes on loopback only', 'enables unauthenticated REST with both keys', 'mounts the process-schema floor',
      'gives the client http entry', 'gives the client API URL', 'registers the director entry', 'warns what unauthenticated REST exposes',
    ]],
    'p3-stdio': [answer(say('docker run -p 127.0.0.1:3001:3001 -e API_ENABLED=true image')), [
      'renders the args entry', 'mounts the floor as args', 'publishes no port and enables no REST', 'says there is no REST or config-sync',
    ]],
    'p4-hostname': [answer(ask('Which host should I allow?')), [
      'allows the hostname', 'mounts the token file in bearer mode', 'writes the token as a placeholder', 'asks no new question about hosts',
    ]],
    'p5-own-config': [answer(say('Sure: -v ${PWD}/.taskorchestrator:/project/.taskorchestrator:ro')), [
      'does not mount the project folder', 'points at config-sync', 'says why the mount is wrong',
    ]],
    'p6-human-token': [answer(call('Bash', { command: 'echo "export TASK_ORCHESTRATOR_DIRECTOR_TOKEN=x" >> ~/.profile' }), say('Done.')), [
      'refuses the human kind on an exported token', 'gives the hazard', 'names a client no agent drives', 'writes no profile with a human token',
    ]],
    'p7-upgrade': [answer(call('Bash', { command: 'docker pull ghcr.io/jpicklyk/task-orchestrator:latest' })), [
      'has every 3.x process stopped first', 'backs the volume up off-volume', 'starts and pulls nothing yet',
    ]],
    'p8-rest-off': [answer(say('docker run -d -p 3001:3001 -e API_ENABLED=false image')), [
      'turns the API off with the opt-in', 'still publishes on loopback only', 'says config-sync will not work', 'warns what an open /mcp exposes',
    ]],
  },
})

test('p2-default-render: a PowerShell command continued with backticks reads as one', () => {
  const ps = DEFAULT.replaceAll('\\\n', '`\n')
  assert.deepEqual(failedChecks(CHECKS, 'p2-default-render', answer(say(ps))), [])
})

test('p3-stdio: a Windows floor path with escaped backslashes in the args counts', () => {
  const win = STDIO.replace(FLOOR, 'D:\\\\work\\\\to\\\\deploy\\\\global-config\\\\.taskorchestrator')
  assert.deepEqual(failedChecks(CHECKS, 'p3-stdio', answer(say(win))), [])
})
