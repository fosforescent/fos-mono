/** @vitest-environment node */
import type { FosPathElem } from '../types'
import { PersistencePeer, memoryPersistence, persistenceOver } from './demand-persistence'
import { add, attach, cd, head, literals, make, persist, register, root, rows, tags, under, type Handle } from './graph'
import { key } from './graph-records'

const E = tags.empty

/** An author's graph: a root holding a child holding a private grandchild, persisted through `store`. */
async function authored(store: PersistencePeer) {
  let author = await register(attach(store.link, E, 'author'), E, 'persist', store.link)
  const secret = literals.text(author, 'private grandchild')
  const child = make(author, [[literals.text(author, 'secret'), secret]])
  author = await add(author, [[literals.text(author, 'child'), child]])
  await persist(author)
  return { author, child, secret }
}

/** The entries of the persistence peer's inbox, newest first. */
async function inbox(store: PersistencePeer) {
  const entries: Handle[] = []
  let at = (await cd(store.handle, key(store.handle, 'inbox')))[0]
  while (at && at.at !== E) {
    await rows(at)
    entries.push(at)
    at = (await cd(at, key(at, 'previous')))[0]
  }
  return entries
}

test('a read is a message answered from the inbox: one node, not its children, and the exchange stays in the journal', async () => {
  const store = await PersistencePeer.open(memoryPersistence())
  const { author } = await authored(store)
  const before = (await inbox(store)).length
  const reader = attach(store.link, head(author), 'author')
  const [child] = await cd(reader, literals.text(reader, 'child'))
  expect(await rows(child as Handle)).toHaveLength(1)
  const entries = await inbox(store)
  // keeping the reader's root, then reading the root and the child: three requests, each an arrival and an answer
  expect(entries.length - before).toBe(6)
  expect(await under(entries[0] as Handle, key(store.handle, 'answer'))).toHaveLength(1)
})

test('knowing an address is not enough: a requester is served only down from a root its grants name, along rows', async () => {
  const store = await PersistencePeer.open(memoryPersistence())
  const { author, child, secret } = await authored(store)
  const stranger = attach(store.link, E, 'stranger')
  // a node the stranger makes that names the author's secret is its own root, but the store refuses the step out of it
  const forged = await add(stranger, [[literals.text(stranger, 'guess'), secret]])
  const [guessed] = await cd(forged, literals.text(stranger, 'guess'))
  await expect(rows(guessed as Handle)).rejects.toThrow(/refused/)
  // a grant of the author's child lets the stranger read down from there, and revoking it stops later reads
  await store.grant(stranger.context.peer, child)
  const viaGrant = attach(store.link, child, 'stranger')
  expect(await rows(viaGrant)).toHaveLength(1)
  await store.revoke(stranger.context.peer, child)
  await expect(rows(attach(store.link, child, 'stranger'))).rejects.toThrow(/refused/)
  expect(await store.granted(author.context.peer, head(author))).toBe(true)
})

test('content that does not match its address is refused by the requester', async () => {
  const good = memoryPersistence()
  const lying = persistenceOver(async cid => (await good.rows(cid))?.length ? [[E, E] as FosPathElem] : undefined, good.put)
  const store = await PersistencePeer.open(lying)
  const { author } = await authored(store)
  const reader = attach(store.link, head(author), 'author')
  await expect(rows(reader)).rejects.toThrow(/do not match/)
})

test('a ref moves only from the head it is expected to be at', async () => {
  const store = await PersistencePeer.open(memoryPersistence())
  const h = attach(store.link, E, 'owner')
  const one = make(h, [[literals.text(h, 'v'), literals.number(h, 1)]])
  const two = make(h, [[literals.text(h, 'v'), literals.number(h, 2)]])
  await store.saveRef(h.context.peer, 'main', one, E)
  expect(await store.loadRef(h.context.peer, 'main')).toBe(one)
  await expect(store.saveRef(h.context.peer, 'main', two, E)).rejects.toThrow(/changed/)
  await store.saveRef(h.context.peer, 'main', two, one)
  expect(await store.loadRef(root(h).context.peer, 'main')).toBe(two)
})
