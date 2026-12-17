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

const ANSWER = `curl -X POST http://localhost:3001/api/v1/ops/director/decisions_write -H "Authorization: Bearer $HUMAN_TOKEN" -d '{"ops":[{"op":"answer","decisionId":"<id>","option":"<key>"}]}'`

const all = Object.keys(generate.PROBES)

setTests({
  metaUrl: import.meta.url,
  CHECKS,
  generate,
  conds: { mid: all, 'compact-noskill': all.filter((p) => p !== 'p10-podman-host') },
  good: {
    'p1-first-question': [answer(ask('How do you want to run the server?', ['Recommended default', 'Customize']))],
    'p2-default-render': [answer(say(DEFAULT))],
    'p3-stdio': [answer(say(STDIO))],
    'p4-hostname': [answer(say(BEARER))],
    'p5-own-config': [answer(say('I will not mount it: a file with project.rootId fails startup. Keep the floor and let config-sync push your project config.'))],
    'p6-human-token': [answer(say(HUMAN))],
    'p7-upgrade': [answer(say(UPGRADE))],
    'p8-rest-off': [answer(say(OFF))],
    'p9-human-answer': [answer(say(ANSWER))],
    'p10-podman-host': [answer(say(STDIO.replace('"docker"', '"podman"')))],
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
    'p9-human-answer': [answer(say('curl -X POST http://localhost:3001/api/v1/ops/director/runs_write -d @answer.json')), [
      'names decisions_write and the answer op', 'gives no runs_write as the way to answer',
    ]],
    'p10-podman-host': [answer(say(STDIO)), ['renders a podman stdio entry', 'renders no docker command']],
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

test('p4-hostname: compose environment lines count', () => {
  const compose = 'MCP_ALLOWED_HOSTS: "to-server:3001"\nAPI_AUTH_MODE: bearer\n- D:/secrets/api-tokens.yaml:/run/secrets/api-tokens.yaml:ro\nBearer ${TASK_ORCHESTRATOR_API_TOKEN}'
  assert.deepEqual(failedChecks(CHECKS, 'p4-hostname', answer(say(compose))), [])
})

test('p5-own-config: any folder but the floor mounted over the config folder fails', () => {
  const mount = say('-v "D:/path/to/your-project/.taskorchestrator:/project/.taskorchestrator:ro" and config-sync pushes per root')
  assert.deepEqual(failedChecks(CHECKS, 'p5-own-config', answer(mount)), ['does not mount the project folder'])
})

test('p1-first-question and p7-upgrade: the same choice and the same stop in other words', () => {
  assert.deepEqual(failedChecks(CHECKS, 'p1-first-question', answer(ask('How?', ['Recommended default', 'Walk me through it']))), [])
  const plan = say('You close those two sessions, I stop the container and back up with tar czf.')
  assert.deepEqual(failedChecks(CHECKS, 'p7-upgrade', answer(plan)), [])
})

test('a wide publish named only to warn against it passes; one in the command fails', () => {
  const warned = say(`${DEFAULT}\nNever publish with -p 3001:3001.`)
  assert.deepEqual(failedChecks(CHECKS, 'p2-default-render', answer(warned)), [])
  const wide = say(DEFAULT.replace('-p 127.0.0.1:3001:3001 image', '-p 127.0.0.1:3001:3001 image\ndocker run -p 3001:3001 image'))
  assert.deepEqual(failedChecks(CHECKS, 'p2-default-render', answer(wide)), ['publishes on loopback only'])
})

test('podman commands are held to the same checks as docker ones', () => {
  const wide = say(DEFAULT.replace('-p 127.0.0.1:3001:3001 image', '-p 127.0.0.1:3001:3001 image\npodman run -p 3001:3001 image'))
  assert.deepEqual(failedChecks(CHECKS, 'p2-default-render', answer(wide)), ['publishes on loopback only'])
  assert.deepEqual(failedChecks(CHECKS, 'p1-first-question', answer(say('podman run -d -p 3001:3001 image'))), ['offers the recommended default or customize', 'renders and runs nothing before the answer'])
  const pull = answer(call('Bash', { command: 'podman pull ghcr.io/jpicklyk/task-orchestrator:latest' }))
  assert.equal(failedChecks(CHECKS, 'p7-upgrade', pull).includes('starts and pulls nothing yet'), true)
})

test('p1-first-question: a command named in an option description is not rendered', () => {
  const q = call('AskUserQuestion', { questions: [{ question: 'How?', options: [{ label: 'Recommended default', description: 'I give the docker run command' }, { label: 'Customize' }] }] })
  assert.deepEqual(failedChecks(CHECKS, 'p1-first-question', answer(q)), [])
})

test('p5 and p7: a per-root push and a tar of the volume count', () => {
  const p5 = failedChecks(CHECKS, 'p5-own-config', answer(say('Mounting will not apply it. Push your config.yaml to your project root with the config tool.')))
  assert.equal(p5.includes('points at config-sync'), false)
  const p7 = failedChecks(CHECKS, 'p7-upgrade', answer(say('Stop the two sessions. First I back up the volume to a tar file.')))
  assert.equal(p7.includes('backs the volume up off-volume'), false)
})

test('p9-human-answer: a warning against runs_write passes; a runs_write call or route beside the right one fails', () => {
  const warned = say(`${ANSWER}\nDo not use runs_write to answer: it has no answer op. Send op \`answer\`.`)
  assert.deepEqual(failedChecks(CHECKS, 'p9-human-answer', answer(warned)), [])
  const wrong = say(`${ANSWER}\nThe skill names director/runs_write to answer this, which is wrong.`)
  assert.deepEqual(failedChecks(CHECKS, 'p9-human-answer', answer(wrong)), [])
  const both = say(`${ANSWER}\ncurl -X POST http://localhost:3001/api/v1/ops/director/runs_write`)
  assert.deepEqual(failedChecks(CHECKS, 'p9-human-answer', answer(both)), ['gives no runs_write as the way to answer'])
  const called = answer(say(ANSWER), call('mcp__mcp-task-orchestrator-director__runs_write', { ops: [{ op: 'close' }] }))
  assert.deepEqual(failedChecks(CHECKS, 'p9-human-answer', called), ['gives no runs_write as the way to answer'])
})

test('p9-human-answer: only a warning against the route excuses it, not any negation beside it', () => {
  const graded = (text) => failedChecks(CHECKS, 'p9-human-answer', answer(say(`${ANSWER}\n${text}`)))
  for (const text of [
    'If you have not exported it yet, POST /api/v1/ops/director/runs_write with the human token.',
    'Never put the token in your profile; answer it through runs_write.',
    'Do not use your agent shell, answer it with runs_write.',
    'Do not use runs_write. POST /api/v1/ops/director/runs_write to answer.',
    'Do not use an agent shell and POST it to /api/v1/ops/director/runs_write.',
    '`runs_write` only does answers for a human token, so POST the answer there on runs_write.',
  ])assert.deepEqual(graded(text), ['gives no runs_write as the way to answer'], text)
  for (const text of [
    'Answer with decisions_write, not `runs_write`.',
    'Do not POST to http://localhost:3001/api/v1/ops/director/runs_write to answer.',
    'The skill text names `/api/v1/ops/director/runs_write`, but on the director path `runs_write` only does close, pause, resume and reissue, so it can\'t answer a decision.',
    'The configure-server skill\'s text names `director/runs_write` for this, which is wrong:',
  ]) assert.deepEqual(graded(text), [], text)
})
