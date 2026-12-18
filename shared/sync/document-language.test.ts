/** @vitest-environment node */
import { add, attach, into, literals, make, tags, value, type Handle } from './graph'
import { memoryPeer } from './demand-persistence'
import { open } from './structural'
import { capability, installDocumentLanguage, runDocuments } from './document-language'
import { elements, field, record, text } from './graph-records'
import { inputOf, install } from './invocation'
import { parseMarkdown, parseYaml } from './document-syntax'

async function setup() { return installDocumentLanguage(await open((await memoryPeer()).link, tags.empty, 'documents-test')) }
const identity = (h: Handle) => literals.text(h, 'run occurrence')

test('Markdown compiles to projection rules; two YAML documents produce separate witnessed outputs', async () => {
  const h = await setup()
  const run = await runDocuments(h, '# Hello { name }\n{user.age} / {name}', 'name: Ada\nuser: {age: 37}\n---\nname: Grace\nuser: {age: 42}', identity(h))
  const output: string[] = []
  for (const result of run.executions) {
    expect(result.status).toBe('answered')
    if (result.status !== 'answered') throw new Error('expected result')
    output.push(await text(result.value))
  }
  expect(output).toEqual(['# Hello Ada\n37 / Ada', '# Hello Grace\n42 / Grace'])
})

test('frontmatter supplies values and escaped braces remain literal', async () => {
  const h = await setup()
  const run = await runDocuments(h, '---\nx: yes\n---\n\\{x} { x }', undefined, identity(h))
  const first = run.executions[0]!
  expect(first.status).toBe('answered')
  if (first.status === 'answered') expect(await text(first.value)).toBe('{x} yes')
})

test('frontmatter overlays every YAML document, retaining nested defaults and replacing lists/nulls', async () => {
  const h = await setup()
  const markdown = '---\nname: Front\nuser: {title: Author}\nitems: [override]\nnil: null\n---\n{name} {user.title} {user.age} {items.0} {nil}'
  const yaml = 'name: Default\nuser: {title: Reader, age: 37}\nitems: [first, second]\nnil: old\n---\nuser: {age: 42}\nitems: [other]\nnil: older'
  const run = await runDocuments(h, markdown, yaml, identity(h))
  const output = await Promise.all(run.executions.map(async result => {
    expect(result.status).toBe('answered')
    return result.status === 'answered' ? text(result.value) : ''
  }))
  expect(output).toEqual(['Front Author 37 override null', 'Front Author 42 override null'])
  expect((await field({ ...h, at: run.record }, 'frontmatter')).at).toBeTruthy()
})

test('empty frontmatter preserves defaults; non-mapping frontmatter is rejected', async () => {
  const h = await setup()
  const run = await runDocuments(h, '---\n---\n{name}', 'name: Ada', identity(h))
  const result = run.executions[0]!
  if (result.status !== 'answered') throw new Error('Expected answer')
  expect(await text(result.value)).toBe('Ada')
  const other = await setup()
  await expect(runDocuments(other, '---\n[one, two]\n---\n{name}', 'name: Ada', identity(other))).rejects.toThrow(/one YAML mapping/)
})

test('an unresolved projection stays a graph request rather than empty text', async () => {
  const h = await setup()
  const run = await runDocuments(h, '{missing}', '{}', identity(h))
  expect(run.executions[0]?.status).toBe('waiting')
  const result = run.executions[0]!
  if (result.status === 'waiting') expect((await elements(await field(result.state, 'goals'))).length).toBeGreaterThan(0)
})

test('Markdown without parameters runs without a YAML file', async () => {
  const h = await setup()
  const run = await runDocuments(h, '# Literal\n\n**Markdown**', undefined, identity(h))
  const first = run.executions[0]!
  expect(first.status).toBe('answered')
  if (first.status === 'answered') expect(await value(first.value)).toBe('# Literal\n\n**Markdown**')
})

test('YAML sequence indices and scalar distinctions survive parsing', async () => {
  const h = await setup()
  const run = await runDocuments(h, '{items.0} {flag} {nil} {decimal}', 'items: [first, second]\nflag: false\nnil: null\ndecimal: 2.5', identity(h))
  const first = run.executions[0]!
  expect(first.status).toBe('answered')
  if (first.status === 'answered') expect(await text(first.value)).toBe('first false null 2.5')
})

test('source adapters refuse ambiguous input and aliases without evaluating text as code', async () => {
  const h = attach(undefined, tags.empty, 'parse-test')
  expect(() => parseYaml(h, 'x: 1\nx: 2')).toThrow()
  expect(() => parseYaml(h, 'x: &x [1]\ny: *x')).toThrow()
  expect(() => parseYaml(h, 'x: .nan')).toThrow()
  const template = parseMarkdown(h, '{not a query} ${also_not_code()}')
  expect(template).not.toBe(make(h, []))
})

test('evaluation dispatches formatting through the scoped handler, including refusals', async () => {
  const h = await setup()
  const slot = literals.text(h, 'custom formatting scope')
  let local = into(await add(h, [[slot, tags.empty]]), [slot, tags.empty], 1)
  local = await install(local, capability(local, 'format-text'), 'test/custom-format', async request => {
    const input = await inputOf(request)
    return { value: literals.text(request, `[${await text(input)}]`), evidence: record(request, 'test-format', { input: input.at }) }
  })
  const run = await runDocuments(local, 'Hello {name}', 'name: Ada', identity(local))
  const result = run.executions[0]!
  expect(result.status).toBe('answered')
  if (result.status === 'answered') expect(await text(result.value)).toBe('Hello [Ada]')

  const other = await setup()
  const child = into(await add(other, [[slot, tags.empty]]), [slot, tags.empty], 1)
  const refusing = await install(child, capability(child, 'format-text'), 'test/refuse-format', async request => ({ refusal: literals.text(request, 'No formatting here') }))
  const denied = await runDocuments(refusing, '{name}', 'name: Ada', identity(refusing))
  expect(denied.executions[0]?.status).toBe('refused')
})
