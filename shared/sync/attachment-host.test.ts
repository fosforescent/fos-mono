/** @vitest-environment node */
import { add, cd, head, literals, peer, root, rows, scoped, tags, type Handle } from './graph'
import { open } from './structural'
import { AttachmentHost } from './attachment-host'
import { PersistencePeer, memoryHead, memoryPersistence } from './demand-persistence'
import { key, record, text } from './graph-records'
import { capability } from './document-language'
import { inputOf, invoke } from './invocation'

vi.setConfig({ testTimeout: 30000 })
const E = tags.empty
async function setup() {
  const store = await PersistencePeer.open(memoryPersistence(), { head: memoryHead() })
  let h = await open(store.link, E, 'test/host')
  h = await add(h, [[key(h, 'scope'), literals.text(h, 'host scope')]])
  return { host: await AttachmentHost.create(h, store), store }
}

/** The messages of the mailbox chain `box` at the root of `h`'s attachment, newest first. */
async function messages(h: Handle, box: string): Promise<string[]> {
  const found: string[] = []
  for (let at = (await cd(root(h), key(h, box)))[0]; at && at.at !== E; at = (await cd(at, key(at, 'previous')))[0]) {
    await rows(at)
    found.push((await cd(at, key(at, 'message')))[0]!.at)
  }
  return found
}

test('separate peer attachments exchange messages through their own inboxes, with the actual producer identity', async () => {
  const { host } = await setup()
  let producer = ''
  let seen: string[] = []
  await host.offer('yaml', capability(host.handle, 'echo'), 'echo', async h => {
    producer = peer(h)
    seen = await messages(h, 'inbox')
    return { value: (await inputOf(h)).at, evidence: record(h, 'echo-proof', { actor: peer(h) }) }
  })
  const caller = await host.attachPeer('ui')
  const recipient = await host.attachPeer('yaml')
  expect(caller.context).not.toBe(recipient.context)
  expect(caller.context).not.toBe(host.handle.context)
  const result = await invoke(caller, capability(caller, 'echo'), literals.text(caller, 'Hello'), literals.text(caller, 'call one'))
  expect(producer).toBe(peer(recipient))
  expect(result.status).toBe('answered')
  if (result.status === 'answered') expect(await text(result.value)).toBe('Hello')
  // the recipient read the request where it arrived: the newest entry of its own inbox
  const [delivered] = await messages(recipient, 'inbox')
  expect(seen).toEqual([delivered])
  // the caller's inbox holds the response the recipient's outbox holds, and the host journal holds every message
  const [response] = await messages(recipient, 'outbox')
  expect((await messages(caller, 'inbox'))[0]).toBe(response)
  const [call] = await messages(caller, 'outbox')
  expect(await messages(host.handle, 'host-journal')).toEqual(expect.arrayContaining([call, delivered, response]))
})

test('ambiguous offers wait; explicit selection is sticky for completed occurrences and survives reload', async () => {
  const { host, store } = await setup()
  const cap = capability(host.handle, 'choose-test')
  let calls = 0
  const first = await host.offer('first', cap, 'first', async h => { calls++; return { value: literals.text(h, 'first'), evidence: E } })
  const second = await host.offer('second', cap, 'second', async h => ({ value: literals.text(h, 'second'), evidence: E }))
  const caller = await host.attachPeer('ui'), identity = literals.text(caller, 'one occurrence')
  expect((await invoke(caller, capability(caller, 'choose-test'), E, identity)).status).toBe('waiting')
  expect(calls).toBe(0)
  await host.choose(caller, cap, first)
  const answered = await invoke(caller, capability(caller, 'choose-test'), E, identity)
  expect(answered.status).toBe('answered')
  await host.choose(caller, cap, second)
  const repeated = await invoke(caller, capability(caller, 'choose-test'), E, identity)
  if (repeated.status === 'answered') expect(await text(repeated.value)).toBe('first')
  expect(calls).toBe(1)
  const reloaded = await AttachmentHost.create(await open(store.link, head(host.handle), 'test/host'), store)
  const again = capability(reloaded.handle, 'choose-test')
  await reloaded.offer('first', again, 'first', async () => { throw new Error('Must not replay') })
  await reloaded.offer('second', again, 'second', async () => { throw new Error('Must not replay') })
  const restored = await reloaded.attachPeer('ui')
  expect((await invoke(restored, capability(restored, 'choose-test'), E, literals.text(restored, 'one occurrence'))).status).toBe('answered')
})

test('nested evaluation is routed as the evaluator peer and receives only introduced providers', async () => {
  const { host } = await setup()
  let requester = ''
  await host.offer('yaml', capability(host.handle, 'inner'), 'inner', async h => {
    expect(await scoped(h, key(h, 'introduced'))).toHaveLength(1)
    return { value: literals.text(h, 'nested'), evidence: E }
  })
  await host.offer('evaluator', capability(host.handle, 'outer'), 'outer', async h => {
    requester = peer(h)
    const result = await invoke(h, capability(h, 'inner'), E, literals.text(h, 'inner call'))
    if (result.status !== 'answered') throw new Error('Nested call did not answer')
    return { value: result.value.at, evidence: result.outcome.at }
  })
  let caller = await host.attachPeer('ui')
  caller = await add(caller, [[key(caller, 'introduced'), record(caller, 'test-provider', {})]])
  const result = await invoke(caller, capability(caller, 'outer'), E, literals.text(caller, 'outer call'))
  expect(result.status).toBe('answered')
  expect(requester).toBe(peer(await host.attachPeer('evaluator')))
})

test('a scoped offer restriction shadows the host and propagates into nested calls', async () => {
  const { host } = await setup()
  let calls = 0
  await host.offer('yaml', capability(host.handle, 'private'), 'private', async () => { calls++; return { value: E, evidence: E } })
  await host.offer('evaluator', capability(host.handle, 'outer'), 'outer', async h => {
    const result = await invoke(h, capability(h, 'private'), E, literals.text(h, 'restricted nested call'))
    expect(result.status).toBe('waiting')
    return { value: E, evidence: E }
  })
  let caller = await host.attachPeer('ui')
  caller = await add(caller, [[record(caller, 'offers-for', { capability: capability(caller, 'private') }), E]])
  expect((await invoke(caller, capability(caller, 'outer'), E, literals.text(caller, 'restricted call'))).status).toBe('answered')
  expect(calls).toBe(0)
})

test('a journaled uncertain call is not replayed, and an occurrence cannot change its input', async () => {
  const { host } = await setup()
  let calls = 0
  await host.offer('effect', capability(host.handle, 'effect'), 'effect', async () => { calls++; throw new Error('Uncertain effect') })
  const caller = await host.attachPeer('ui'), identity = literals.text(caller, 'one effect'), cap = capability(caller, 'effect')
  await expect(invoke(caller, cap, E, identity)).rejects.toThrow('Uncertain effect')
  expect((await invoke(caller, cap, E, identity)).status).toBe('waiting')
  expect(calls).toBe(1)
  await expect(invoke(caller, cap, literals.text(caller, 'changed'), identity)).rejects.toThrow(/cannot change/)
})

test('one peer can supply competing handlers; the recorded offer selects the actual implementation', async () => {
  const { host } = await setup()
  const cap = capability(host.handle, 'formats')
  await host.offer('formatter', cap, 'one', async h => ({ value: literals.text(h, 'one'), evidence: E }))
  const second = await host.offer('formatter', cap, 'two', async h => ({ value: literals.text(h, 'two'), evidence: E }))
  const ui = await host.attachPeer('ui')
  await host.choose(ui, cap, second)
  const result = await invoke(ui, capability(ui, 'formats'), E, literals.text(ui, 'format call'))
  expect(result.status).toBe('answered')
  if (result.status === 'answered') expect(await text(result.value)).toBe('two')
})
