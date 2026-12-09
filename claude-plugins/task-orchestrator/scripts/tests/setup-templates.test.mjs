// The setup templates `init` applies: engineering skills only in the engineering variant, and each file's record.
// Schema validity is checked by the server's SetupTemplatesTest.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const TEMPLATES = join(PLUGIN, 'skills', 'manage-schemas', 'references', 'templates')
const ENGINEERING_SKILLS = join(PLUGIN, '..', 'task-orchestrator-engineering', 'skills')
const PREFIX = 'task-orchestrator-engineering:'
const lines = (file) => readFileSync(join(TEMPLATES, file), 'utf8').split(/\r?\n/)

const BASE = 'software-delivery.yaml'
const ENGINEERING = 'software-delivery-engineering.yaml'
const RECORDS = {
  [BASE]: '{name: software-delivery, version: 1, variant: base}',
  [ENGINEERING]: '{name: software-delivery, version: 1, variant: engineering-skills}',
  'light-tracking.yaml': '{name: light-tracking, version: 1, variant: base}',
}

test('the base templates name no engineering skill', () => {
  for (const file of [BASE, 'light-tracking.yaml']) {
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
    assert.deepEqual(seats.map((m) => m[1]), ['reviewer', 'implementer', 'planner', 'implementer'], file)
    for (const [, name, model, effort] of seats) {
      const expected = classes[classOf[name]]
      assert.deepEqual([model, effort], [expected.model, expected.effort], `${file} ${name}`)
    }
  }
})
