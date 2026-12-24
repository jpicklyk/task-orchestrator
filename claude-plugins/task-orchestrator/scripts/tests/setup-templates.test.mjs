// The setup templates `init` applies: engineering skills only in the engineering variant, and each file's record.
// Schema validity is checked by the server's SetupTemplatesTest.
import '../../hooks/tests/hermetic-home.mjs'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const TEMPLATES = join(PLUGIN, 'skills', 'manage-schemas', 'references', 'templates')
const ENGINEERING_SKILLS = join(PLUGIN, '..', 'task-orchestrator-engineering', 'skills')
const PREFIX = 'task-orchestrator-engineering:'
const lines = (file) => readFileSync(join(TEMPLATES, file), 'utf8').split(/\r?\n/)

const KNOWLEDGE = 'knowledge-base.yaml'
const BASE = 'software-delivery.yaml'
const ENGINEERING = 'software-delivery-engineering.yaml'
const RECORDS = {
  [BASE]: '{name: software-delivery, version: 4, variant: base}',
  [ENGINEERING]: '{name: software-delivery, version: 4, variant: engineering-skills}',
  'light-tracking.yaml': '{name: light-tracking, version: 1, variant: base}',
  [KNOWLEDGE]: '{name: knowledge-base, version: 1, variant: base}',
}

test('the base templates name no engineering skill', () => {
  for (const file of [BASE, 'light-tracking.yaml', KNOWLEDGE]) {
    assert.ok(!lines(file).join('\n').includes(PREFIX), file)
  }
})

test('the engineering variant differs from the base only on skills lines and the template record', () => {
  const base = lines(BASE)
  const variant = lines(ENGINEERING)
  assert.equal(variant.length, base.length)
  const changed = variant.filter((line, i) => line !== base[i])
  assert.ok(changed.some((line) => /^\s*skills: \[/.test(line)))
  for (const line of changed) assert.match(line, /^\s*(skills|template):/)
})

test('every skill the engineering variant names ships in the engineering plugin', () => {
  const names = [...lines(ENGINEERING).join('\n').matchAll(/task-orchestrator-engineering:([a-z0-9-]+)/g)].map((m) => m[1])
  assert.ok(names.length > 0)
  for (const name of names) assert.ok(existsSync(join(ENGINEERING_SKILLS, name, 'SKILL.md')), name)
})

test('each template carries its own record', () => {
  for (const [file, record] of Object.entries(RECORDS)) {
    assert.deepEqual(lines(file).filter((line) => /^\s*template:/.test(line)), [`    template: ${record}`], file)
  }
})

test('each template seat runs at its dispatch class', () => {
  const { classes } = JSON.parse(readFileSync(join(PLUGIN, 'dispatch-policy.json'), 'utf8'))
  const classOf = { planner: 'planning', implementer: 'implementation', reviewer: 'review' }
  for (const file of [BASE, ENGINEERING]) {
    const text = lines(file).join('\n')
    const seats = [...text.matchAll(/- name: (\S+)\n(?: {8}.*\n)*? {8}model: (\S+)\n {8}effort: (\S+)/g)]
    assert.deepEqual(seats.map((m) => m[1]), ['reviewer', 'implementer', 'implementer'], file)
    for (const [, name, model, effort] of seats) {
      const expected = classes[classOf[name]]
      assert.deepEqual([model, effort], [expected.model, expected.effort], `${file} ${name}`)
    }
  }
})

const text = (file) => readFileSync(join(TEMPLATES, file), 'utf8')

test('the knowledge base template makes the config lifecycle-free beside the project block', async () => {
  const { isLifecycleFreeConfig } = await import(pathToFileURL(join(PLUGIN, 'hooks', 'lib', 'session-profile.mjs')).href)
  const config = `project:\n  rootId: "00000000-0000-0000-0000-000000000000"\n  name: "kb"\n\n${text(KNOWLEDGE)}`
  assert.equal(isLifecycleFreeConfig(config), true)
  assert.equal(isLifecycleFreeConfig(config.replace(/\n/g, '\r\n')), true)
})

test('the knowledge base template keeps steering and the retrospective off, with LF endings', () => {
  const body = text(KNOWLEDGE)
  assert.ok(!body.includes('\r'))
  assert.match(body, /^ {4}steering: off$/m)
  assert.match(body, /^ {4}retrospective:\n {6}mode: off$/m)
})

test('the knowledge base topic type holds a write-up note that names itself the page write-up note', () => {
  const body = text(KNOWLEDGE)
  const topic = body.slice(body.indexOf('\n  topic:\n'), body.indexOf('\n  entry:\n'))
  assert.ok(topic.length > 0)
  assert.match(topic, /- key: write-up\n/)
  assert.match(topic, /description: "The page's write-up note\."/)
  assert.match(topic, /guidance: "This is the page's write-up note:/)
  assert.match(topic, /\[\[page:<slug>\]\]/)
  for (const type of ['project', 'topic', 'entry', 'source']) assert.match(body, new RegExp(`^ {2}${type}:`, 'm'))
  assert.equal([...body.matchAll(/^ {4}lifecycle: none$/gm)].length, 4)
})

test('the maturity rule names hidden tags and an archive tag in the words session-start reads, the archive tag hidden', () => {
  const body = readFileSync(join(TEMPLATES, 'knowledge-base', 'maturity.md'), 'utf8')
  assert.ok(!body.includes('\r'))
  const hidden = body.match(/^Hidden tags: (.+)\.$/m)
  const archive = body.match(/^Archive tag: (.+)\.$/m)
  assert.ok(hidden && archive)
  assert.ok(hidden[1].split(', ').includes(archive[1]))
  assert.match(body, /^Maturity tags: .+\.$/m)
})

test('each template sets what plan approval sets in motion', async () => {
  const { parseOrchestrationConfig } = await import(pathToFileURL(join(PLUGIN, 'hooks', 'lib', 'config-reader.mjs')).href)
  const expected = { [BASE]: 'dispatch', [ENGINEERING]: 'dispatch', 'light-tracking.yaml': 'inline', [KNOWLEDGE]: 'materialize' }
  assert.deepEqual(Object.keys(expected).sort(), Object.keys(RECORDS).sort())
  for (const [file, value] of Object.entries(expected)) {
    assert.equal(lines(file).filter((line) => /^ {4}plan_approval:/.test(line)).length, 1, file)
    assert.equal(parseOrchestrationConfig(text(file)).planApproval, value, file)
  }
})

test("init adds only a template's absent extensions keys, so a user's own value stays", () => {
  const init = readFileSync(join(PLUGIN, 'skills', 'init', 'SKILL.md'), 'utf8')
  assert.match(init, /add under its `claude-code:` only the template's keys that are absent, in block form, and keep the user's values/)
})

test('every seat pin in this repo\'s config mirrors its dispatch class, unless its line says it differs on purpose', () => {
  const { classes } = JSON.parse(readFileSync(join(PLUGIN, 'dispatch-policy.json'), 'utf8'))
  const classOf = { planner: 'planning', reviewer: 'review', implementer: 'implementation', 'test-author': 'test-authoring' }
  const config = readFileSync(join(PLUGIN, '..', '..', '.taskorchestrator', 'config.yaml'), 'utf8').split(/\r?\n/)
  const pins = []
  config.forEach((line, i) => {
    const m = line.match(/^\s*- \{ name: (planner|reviewer|implementer|test-author),.*?\bmodel: (\S+?),\s*effort: (\w+)/)
    if (m) pins.push({ at: i + 1, name: m[1], model: m[2], effort: m[3], deliberate: /#.*\bdeliberate/i.test(line) })
  })
  assert.ok(pins.length >= 4, 'the repo config pins the four seats')
  assert.deepEqual([...new Set(pins.map((p) => p.name))].sort(), Object.keys(classOf).sort())
  const drifted = pins
    .filter((p) => !p.deliberate)
    .filter((p) => {
      const expected = classes[classOf[p.name]]
      return p.model !== expected.model || p.effort !== expected.effort
    })
    .map((p) => `.taskorchestrator/config.yaml:${p.at} seat ${p.name} pins ${p.model}/${p.effort}, class ${classOf[p.name]} is ${classes[classOf[p.name]].model}/${classes[classOf[p.name]].effort} (change the pin, or add a "# deliberate: <why>" comment)`)
  assert.deepEqual(drifted, [])
})

test('start states the shipped version of each template', () => {
  const skill = readFileSync(join(PLUGIN, 'skills', 'start', 'SKILL.md'), 'utf8')
  for (const file of [BASE, ENGINEERING, KNOWLEDGE, 'light-tracking.yaml']) {
    const [, name, version] = text(file).match(/template: \{name: ([\w-]+), version: (\d+)/)
    assert.match(skill, new RegExp('`' + name + '` ' + version + '\\b'), file)
  }
})
