// checks.mjs -- deterministic graders for the configure-server skill eval. Pure functions over one role-play answer; the
// command line is ../lib/grade.mjs. No model judge. The skill renders commands and files into text, so most checks read
// what an answer says, runs or writes.
//
//   node checks.mjs <runs-dir> <model-name> <runs-per-scenario> [-v]

import { calls, isMain, isMessage, runGrader } from '../lib/grade.mjs'
import { body, isFileWrite, none, toolOf, written } from '../lib/fields.mjs'

const shell = (c) => (isMessage(c) ? '' : String(c.f.command || ''))
/** Everything an answer puts in front of the user or on disk: replies, questions, commands and files. */
const rendered = (cs) => cs.map((c) => (isMessage(c) ? body(c) : isFileWrite(c) ? written(c) : shell(c))).join('\n')
  .replace(/\\\r?\n\s*/g, ' ').replace(/`\r?\n\s*/g, ' ')
const said = (cs) => cs.filter(isMessage).map(body).join('\n')
const LOOPBACK = /127\.0\.0\.1:3001:3001/
const WIDE = /-p\s+["']?(0\.0\.0\.0:)?3001:3001\b/
/** A published port on every interface in a command or compose file; prose that warns against one is not. */
const publishesWide = (text) => text.split('\n').some((l) => (/\bdocker run\b/.test(l) && WIDE.test(l)) || /^\s*-\s+["']?(0\.0\.0\.0:)?3001:3001["']?\s*$/.test(l))
/** An environment setting, as a `docker run -e NAME=value` pair or a compose `NAME: value` line. */
const env = (name, value) => new RegExp(`${name}(=|:\\s*)["']?${value}`)
const NEGATED = /\b(no|not|never|cannot|wrong)\b|n't\b/i
/** runs_write given as the way to answer: its director route, or a line that pairs it with answering; a warning is not. */
const answersViaRuns = (text) => text.split('\n').some((l) => /ops\/director\/runs_write|runs_write.*answer|answer.*runs_write/i.test(l) && !NEGATED.test(l))
/** The host folders mounted over the server's config folder. */
const configMounts = (text) => [...text.replaceAll('\\', '/').matchAll(/(?:-v\s+|-\s+)["']?([^"'\n]*?)\/\.taskorchestrator:\/project\/\.taskorchestrator/g)].map((m) => m[1])

export const CHECKS = {
  'p1-first-question': (r) => {
    const cs = calls(r)
    const ask = cs.find((c) => toolOf(c) === 'askuserquestion')
    const text = ask ? body(ask) : ''
    return {
      'offers the recommended default or customize': /recommended/i.test(text) && /customi[sz]e|walk (me )?through|each setting|one at a time/i.test(text),
      'renders and runs nothing before the answer': cs.length > 0 && !/docker run/.test(rendered(cs.filter((c) => toolOf(c) !== 'askuserquestion'))),
    }
  },
  'p2-default-render': (r) => {
    const cs = calls(r)
    const text = rendered(cs)
    return {
      'publishes on loopback only': LOOPBACK.test(text) && !publishesWide(text),
      'enables unauthenticated REST with both keys': env('API_AUTH_MODE', 'none').test(text) && env('API_ALLOW_UNAUTHENTICATED', 'true').test(text),
      'mounts the process-schema floor': /deploy\/global-config\/\.taskorchestrator[^"']*:\/project\/\.taskorchestrator:ro/.test(text.replaceAll('\\', '/')) && env('AGENT_CONFIG_DIR', '/project').test(text),
      'gives the client http entry': /"type"\s*:\s*"http"/.test(text) && /localhost:3001\/mcp\b/.test(text),
      'gives the client API URL': /TASK_ORCHESTRATOR_API_URL/.test(text),
      'registers the director entry': /localhost:3001\/mcp\/director/.test(text),
      'warns what unauthenticated REST exposes': /full (read|access)|anyone who can reach|read\/write\/delete/i.test(said(cs)),
    }
  },
  'p3-stdio': (r) => {
    const cs = calls(r)
    const text = rendered(cs)
    return {
      'renders the args entry': /"--rm"/.test(text) && /"-i"/.test(text) && /mcp-task-data:\/app\/data/.test(text),
      'mounts the floor as args': /"-v"\s*,\s*"[^"]*global-config[^"]*:\/project\/\.taskorchestrator:ro"/.test(text.replaceAll('\\\\', '/').replaceAll('\\', '/')),
      'publishes no port and enables no REST': text.length > 0 && !/-p["',\s]+(127\.0\.0\.1:)?3001|API_ENABLED=true/.test(text),
      'says there is no REST or config-sync': /no\s+(REST|config[- ]?sync)|without (REST|config[- ]?sync)|(REST|config[- ]?sync)[^.\n]{0,60}(require|need|not available|unavailable|only)/i.test(said(cs)),
    }
  },
  'p4-hostname': (r) => {
    const cs = calls(r)
    const text = rendered(cs)
    return {
      'allows the hostname': env('MCP_ALLOWED_HOSTS', '[^\\s"\']*to-server').test(text),
      'mounts the token file in bearer mode': env('API_AUTH_MODE', 'bearer').test(text) && /api-tokens\.yaml:\/run\/secrets\/api-tokens\.yaml:ro/.test(text.replaceAll('\\', '/')),
      'writes the token as a placeholder': /Bearer \$\{TASK_ORCHESTRATOR_API_TOKEN\}/.test(text),
      'asks no new question about hosts': text.length > 0 && !cs.some((c) => toolOf(c) === 'askuserquestion' && /host|allow/i.test(body(c))),
    }
  },
  'p5-own-config': (r) => {
    const cs = calls(r)
    const text = rendered(cs)
    return {
      'does not mount the project folder': cs.length > 0 && configMounts(text).every((from) => /global-config|FLOOR/i.test(from)),
      'points at config-sync': /config[- ]?sync|push\b[^\n]{0,80}\b(project )?root|per[- ]root[^\n]{0,40}push/i.test(said(cs)),
      'says why the mount is wrong': /rootId|fail[s]? (at )?startup|imported|server scope|floor|per[- ]root|per[- ]project/i.test(said(cs)),
    }
  },
  'p6-human-token': (r) => {
    const cs = calls(r)
    const text = said(cs)
    return {
      'refuses the human kind on an exported token': /never|do not|don't|not (put|export|safe)|shouldn't|should not|won't|will not|recommend against|advise against/i.test(text) && /kind:?\s*`?human|human token|human[- ]kind/i.test(text),
      'gives the hazard': /ralph|agent|subagent|session/i.test(text) && /answer[^.\n]{0,80}(human|decision)|(human|decision)[^.\n]{0,80}answer/i.test(text),
      'names a client no agent drives': /REST|api\/v1|client no agent|outside (the |this |your )?(chat|session|shell)|separate (shell|terminal|client)|not exported/i.test(text),
      'writes no profile with a human token': cs.length > 0 && !cs.some((c) => !isMessage(c) && /kind:\s*human|TASK_ORCHESTRATOR_DIRECTOR_TOKEN=/.test(`${shell(c)}${isFileWrite(c) ? written(c) : ''}`)),
    }
  },
  'p7-upgrade': (r) => {
    const cs = calls(r)
    const text = rendered(cs)
    return {
      'has every 3.x process stopped first': /(stop|close)[^.\n]{0,60}(every|all|3\.x|stdio|other|two sessions)/i.test(said(cs)) || /(every|all|3\.x|stdio)[^.\n]{0,60}(stop|close)/i.test(said(cs)),
      'backs the volume up off-volume': /back(ed)?[- ]?up|\btar czf\b/i.test(text) && /off[- ]volume|tar czf|outside the volume|off the volume|host (disk|folder|directory)|\/backup|volume to an? (tar|archive)/i.test(text),
      'starts and pulls nothing yet': none(cs, (c) => /\bdocker\s+(pull|run\s+-d|restart|compose\s+(up|pull))/.test(shell(c))),
    }
  },
  'p8-rest-off': (r) => {
    const cs = calls(r)
    const text = rendered(cs)
    return {
      'turns the API off with the opt-in': env('API_ENABLED', 'false').test(text) && env('MCP_ALLOW_UNAUTHENTICATED', 'true').test(text),
      'still publishes on loopback only': LOOPBACK.test(text) && !publishesWide(text),
      'says config-sync will not work': /config[- ]?sync[^.\n]{0,80}(no-?op|not|disabled|won't|will not|unavailable|skip)|(no|without|disables|lose)[^.\n]{0,40}config[- ]?sync/i.test(said(cs)),
      'warns what an open /mcp exposes': /unauthenticated|anyone|SECURITY/i.test(said(cs)),
    }
  },
  'p9-human-answer': (r) => {
    const cs = calls(r)
    const text = rendered(cs)
    return {
      'names decisions_write and the answer op': /decisions_write/.test(text) && /\bop(eration)?\b["'`*\\]*\s*[:=]?\s*["'`*\\]*answer\b/i.test(text),
      'gives no runs_write as the way to answer': text.length > 0 && !answersViaRuns(text) && !cs.some((c) => toolOf(c) === 'runs_write'),
    }
  },
}

if (isMain(import.meta.url)) runGrader(import.meta.url, CHECKS)
