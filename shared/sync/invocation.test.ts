/** @vitest-environment node */
import { add, attach, bound, boundAll, into, literals, make, primitive, register, tags, under } from './graph'
import { key, record } from './graph-records'
import { install, introduce, providerContent } from './invocation'
import { readComputation } from './computation'

test('several scoped handlers require choice, and an unavailable local declaration shadows an outer one', async () => {
  let h = attach(undefined, tags.empty, 'test')
  const capability = make(h, [[literals.text(h, 'capability'), tags.unit]])
  h = await register(h, capability, 'first', {})
  h = await register(h, capability, 'second', {})
  expect(await boundAll(h, capability)).toHaveLength(2)
  await expect(bound(h, capability)).rejects.toThrow(/choice/)
  const missing = literals.text(h, 'unavailable implementation')
  const child = make(h, [[capability, missing]])
  const slot = literals.text(h, 'local')
  const local = into(await add(h, [[slot, child]]), [slot, child], 1)
  expect(await boundAll(local, capability)).toEqual([])
  expect(await bound(local, capability)).toBeUndefined()
})

test('local peers require explicit introduction even when their content is cached', async () => {
  let h = attach(undefined, tags.empty, 'UI')
  h = await add(h, [[key(h, 'scope'), literals.text(h, 'scope')]])
  const content = literals.text(h, 'data')
  const forged = record(h, 'local-peer', { content, source: content })
  await expect(providerContent(h, forged)).rejects.toThrow(/not introduced/)
  const introduced = await introduce(h, literals.text(h, 'file-read receipt'), content, 'values')
  expect((await providerContent(introduced.scope, introduced.provider)).at).toBe(content)
  await expect(providerContent(h, introduced.provider)).rejects.toThrow(/not introduced/)
})

test('installing a native capability records its introduction and reattachment preserves it', async () => {
  let h = attach(undefined, tags.empty, 'UI')
  const scope = literals.text(h, 'local scope')
  h = await add(h, [[key(h, 'scope'), scope]])
  const capability = make(h, [[literals.text(h, 'native capability'), tags.unit]])
  const handler = async () => ({ value: tags.empty, evidence: tags.empty })
  const installed = await install(h, capability, 'host/test', handler)
  const subject = record(h, 'native-binding', { capability, handler: primitive(h, 'host/test', capability) })
  const introductions = await under(installed, subject)
  expect(introductions).toHaveLength(1)
  const introduction = await readComputation(into(installed, [subject, introductions![0]!], 1))
  expect(introduction.status).toBe('read')
  if (introduction.status === 'read') expect(introduction.record).toMatchObject({ kind: 'intro', scope, subject })
  expect((await install(installed, capability, 'host/test', handler)).at).toBe(installed.at)
})
