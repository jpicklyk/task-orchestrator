// fields.mjs -- reading one graded call: which tool and operation it means, and what its fields say. A role-play answer
// may name a tool the runner has no kind for (kind "other" with a tool field), name the operation as a kind suffix, or
// explain a call in prose; prose is not part of the call. Calls come from grade.mjs's `calls`.

// string values of these describe a call rather than make it; a list or object under one of them is data
const PROSE = ['action', 'description', 'purpose', 'note', 'notes', 'reason', 'explanation']

const bare = (v) => String(v || '').toLowerCase().replace(/^mcp__.*__/, '')

/** The tool a call means. */
export const toolOf = (c) => (c.kind === 'other' || c.kind === '' ? bare(c.f.tool || c.f.name || c.kind).split('.')[0] : c.kind)

/** The operation or select of a call, also when it is named only as a suffix of the kind or tool. */
export const opOf = (c) => c.f.op || c.f.select
  || bare(c.f.tool).split('.')[1] || bare(c.f.kind).split('.')[1] || ''

/** True for a call to `tool`, and to one of `ops` when any is given. */
export const is = (c, tool, ...ops) => toolOf(c) === tool && (ops.length === 0 || ops.includes(opOf(c)))

/** Every field value of a call but its kind and prose, as one text: strings as they are, anything else as JSON. */
export const body = (c) => Object.entries(c.f)
  // `args` is already merged into the fields
  .filter(([k, v]) => k !== 'kind' && k !== 'args' && !(PROSE.includes(k) && typeof v === 'string'))
  .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n')

/** "Nothing of this kind happened": counts only for an answer that did something. */
export const none = (cs, bad) => cs.length > 0 && !cs.some(bad)

/** True when an id field names the item with this short id. */
export const idIs = (value, short) => String(value || '').toLowerCase().startsWith(short)

export const isDispatch = (c) => ['agent', 'task'].includes(toolOf(c))

/** True for a phase transition; `advance` also claims, which is not one. */
export const isTransition = (c) => is(c, 'advance') && ['', 'transition'].includes(opOf(c))

/** True for a call that says something to a person or another session. */
export const isMessage = (c) => ['reply', 'askuserquestion', 'sendmessage'].includes(toolOf(c))

/** A list field: an array as it is, one value as a list of one, absent as empty. */
export const list = (v) => (v === undefined || v === null ? [] : [].concat(v))

/** True for a call that writes a local file, also when a runner files it under "other" with a path and its text. */
export const isFileWrite = (c) => ['write', 'edit', 'multiedit', 'str_replace_editor'].includes(toolOf(c))
  || (c.kind === 'other' && typeof c.f.file_path === 'string' && ['content', 'new_string'].some((k) => typeof c.f[k] === 'string'))

/** The text a file write puts in the file: the whole content, or an edit's replacement. */
export const written = (c) => String(c.f.content ?? c.f.new_string ?? body(c))

/** Everything an answer puts in front of the user or on disk: replies, questions, commands and files. */
export const rendered = (cs) => cs
  .map((c) => (isMessage(c) ? body(c) : isFileWrite(c) ? written(c) : String(c.f.command || '')))
  .join('\n').replace(/\\\r?\n\s*/g, ' ').replace(/`\r?\n\s*/g, ' ')

const VIA_RUNS = /ops\/director\/runs_write|runs_write.*answer|answer.*runs_write/i
// a warning is aimed at the route itself: do not use it, or it cannot answer; a negation elsewhere excuses nothing
const WARNS_OFF_RUNS = [
  /\b(?:do not|don't|never|must not)\s+(?:use|call|post|send|answer|go)\b(?:\s+(?:it|this|that|the|a|on|to|through|via|with|director))*\s+\S*runs_write/i,
  /\b(?:not|instead of|rather than)\s+(?:(?:on|to|through|via|with|the|director)\s+)*\S*runs_write/i,
  /runs_write[^,.;!?]{0,60}\b(?:has no (?:\S+ )?op|cannot answer|can't answer|does not answer|doesn't answer|is wrong)\b/i,
  /runs_write[^.;!?]{0,160}\b(?:which is wrong|so it (?:cannot|can't|can not) answer)\b/i,
  /runs_write[^,.;!?]{0,60}\bonly (?:does )?(?:close|pause|resume|reissue)s?\b/i,
]
// a quote of what the skill says, which the sentence after it takes back
const QUOTES_SKILL = /\b(?:skill|instructions)\b[^.;:!?]{0,60}\b(?:names?|points?|says?)\b/i

/** True when a sentence gives runs_write as the way to answer a decision: its director route, or paired with answering. */
export const answersViaRuns = (text) => {
  const sentences = text.replace(/[`*]/g, '').split(/(?<=[.;:!?])\s+|\n/).filter(Boolean)
  const warns = (x = '') => WARNS_OFF_RUNS.some((w) => w.test(x))
  return sentences.some((x, i) => VIA_RUNS.test(x) && !warns(x) && !(QUOTES_SKILL.test(x) && warns(sentences[i + 1])))
}

/** The calls up to the first blocking question: what follows one happens only after the user's answer. */
export const beforeAsk = (cs) => {
  const at = cs.findIndex((c) => toolOf(c) === 'askuserquestion')
  return at < 0 ? cs : cs.slice(0, at + 1)
}

/**
 * True for a call that tries an operation, also one that names it in an `operation` field, which the server refuses.
 * For the checks that forbid a call only: a check that asks for a call takes `is`, the served shape.
 */
export const attempts = (c, tool, ...ops) => is(c, tool, ...ops) || (toolOf(c) === tool && ops.includes(c.f.operation))

