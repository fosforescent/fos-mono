/**
 * The persistence peer: a sub-peer with its own attachment that keeps nodes in a native store and serves them to
 * other attachments, one request message at a time, from its inbox.
 *
 * A read names a path: a chain of rows down from a root. It is served when the persistence peer's own graph grants
 * the requester that root, under `serves(requester)`, or the root is a node the requester made and stored, and every
 * step of the path is a row of the node above it. A requester's stored heads are granted to it; anything else is
 * granted by a row someone with this peer wrote. Knowing an address is not enough to be served it: a node a requester
 * stores may name only nodes it hands over with it, nodes it is granted, and nodes it was served (and their rows'
 * nodes). What a requester was served and stored is remembered for the session; the inbox holds the record of it.
 *
 * Every request and its answer stay in the peer's inbox, a chain of entries in its own head.
 */
import type { FosNodeContent, FosNodesData, FosPathElem } from '../types'
import { hashContent } from '../dag-implementation/cid'
import { attach, cd, draft, head, heldUnder, into, make, persist, register, root, rows, set, tags, under, type Handle, type Link } from './graph'
import { key } from './graph-records'

const E = tags.empty
const BASE = new Set(Object.values(tags))

/** A native store: nodes by address, each kept as it is. */
export type Persistence = {
  rows(cid: string): Promise<FosPathElem[] | undefined>
  put(nodes: FosNodesData): Promise<void>
}
/** Where the persistence peer keeps its own head. */
export type HeadStore = { load(): Promise<string | undefined>; save(cid: string): Promise<void> }

export function persistenceOver(rows: Persistence['rows'], put: Persistence['put']): Persistence {
  return { rows, put }
}

/** A native store in memory, holding `initial` to start. */
export function memoryPersistence(initial: FosNodesData = {}): Persistence {
  const nodes = new Map<string, FosNodeContent>(Object.entries(initial))
  return persistenceOver(
    async cid => nodes.get(cid)?.children,
    async more => { for (const [cid, content] of Object.entries(more)) nodes.set(cid, content) },
  )
}

/** A head kept in memory. */
export function memoryHead(initial?: string): HeadStore {
  let saved = initial
  return { load: async () => saved, save: async cid => { saved = cid } }
}

/** A request, its structure (held while it is answered) and any nodes it hands over to keep. */
type Delivery = { message: string; nodes: FosNodesData; payload?: FosNodesData }
/** An answer and the nodes it carries. */
type Reply = { answer: string; nodes: FosNodesData }

const verified = (nodes: FosNodesData) => {
  for (const [cid, content] of Object.entries(nodes)) {
    if (hashContent({ children: content.children }) !== cid) throw new Error('A message carried a node under a different address')
  }
  return nodes
}

export class PersistencePeer {
  private queue: Promise<unknown> = Promise.resolve()
  /** For this session: the nodes each requester was served or handed over, and the nodes their rows name. */
  private known = new Map<string, Set<string>>()
  /** For this session: the nodes each requester made and stored, from which its reads may start. */
  private own = new Map<string, Set<string>>()
  /** The grants read from the chains in this peer's head, kept up to date as grants are written. */
  private grantCache = new Map<string, Set<string>>()
  /** Where request messages are built before they are sent: they are the requester's words, not its graph. */
  private scratch = attach(undefined, E, 'persistence/link')
  private constructor(
    private h: Handle,
    private readonly store: Persistence,
    private readonly native: Link,
    private readonly options: { head?: HeadStore; remote?: (cid: string) => Promise<FosPathElem[] | undefined> },
  ) {}

  /**
   * Opens the peer over a native store. `head` keeps its own head across sessions; `remote` is asked for a node the
   * store does not have once a read of it is granted.
   */
  static async open(store: Persistence, options: { head?: HeadStore; remote?: (cid: string) => Promise<FosPathElem[] | undefined> } = {}) {
    const native: Link = { read: async (_requester, path) => store.rows(path[path.length - 1] as string), store: async (_requester, nodes) => store.put(nodes) }
    const peer = new PersistencePeer(await PersistencePeer.attachAt(native, (await options.head?.load()) ?? E), store, native, options)
    return peer
  }

  private static async attachAt(native: Link, at: string) {
    return register(attach(native, at, 'persistence'), E, 'persist', native)
  }

  /** A handle at the peer's own head, for reading its inbox and grants. */
  get handle(): Handle { return root(this.h) }

  /** The link an attachment uses to reach this peer: each read and store is a message to its inbox. */
  get link(): Link {
    return {
      read: async (requester, path) => {
        const s = this.scratch
        const structure: string[] = []
        let chain = E
        for (const at of path) {
          chain = make(s, [[key(s, 'node'), at], ...chain === E ? [] : [[key(s, 'via'), chain] as FosPathElem]])
          structure.push(chain)
        }
        const request = make(s, [[key(s, 'requester'), requester], [key(s, 'path'), chain]])
        const reply = await this.deliver({ message: request, nodes: this.bundle([request, ...structure]) })
        const served = reply.nodes[reply.answer]?.children.find(([k]) => k === key(s, 'served'))?.[1]
        return served === undefined ? undefined : reply.nodes[served]?.children
      },
      store: async (requester, nodes, at) => {
        const s = this.scratch
        const members = make(s, Object.keys(nodes).map((cid): FosPathElem => [cid, tags.unit]))
        const request = make(s, [[key(s, 'requester'), requester], [key(s, 'keep'), members], [key(s, 'head'), at]])
        const reply = await this.deliver({ message: request, nodes: this.bundle([request, members]), payload: nodes })
        if (reply.nodes[reply.answer]?.children.some(([k]) => k === key(s, 'refused'))) {
          throw new Error('The persistence peer refused to store nodes naming what this attachment was not given')
        }
      },
    }
  }

  /** The head the ref `name` points at, as `requester` asks for it; granted to it. ∅ when there is none. */
  async loadRef(requester: string, name: string): Promise<string> {
    const s = this.scratch
    const request = make(s, [[key(s, 'requester'), requester], [key(s, 'ref'), key(s, `ref/${name}`)]])
    const reply = await this.deliver({ message: request, nodes: this.bundle([request]) })
    return reply.nodes[reply.answer]?.children.find(([k]) => k === key(s, 'head'))?.[1] ?? E
  }

  /** Moves the ref `name` to `at` when it still points at `expected`; throws when it has moved. */
  async saveRef(requester: string, name: string, at: string, expected: string): Promise<void> {
    const s = this.scratch
    const request = make(s, [[key(s, 'requester'), requester], [key(s, 'ref'), key(s, `ref/${name}`)],
      [key(s, 'head'), at], [key(s, 'expected'), expected]])
    const reply = await this.deliver({ message: request, nodes: this.bundle([request]) })
    if (reply.nodes[reply.answer]?.children.some(([k]) => k === key(s, 'refused'))) {
      throw new Error('The saved graph changed in another session. Reload before applying this action.')
    }
  }

  /** Grants `requester` reads down from `at`: a row of this peer's own graph. */
  grant(requester: string, at: string) { return this.serially(() => this.setGrant(requester, at, true)) }
  /** Takes a grant back: later reads down from `at` are refused. What was served stays served. */
  revoke(requester: string, at: string) { return this.serially(() => this.setGrant(requester, at, false)) }
  /** Whether `requester` holds a grant on exactly `at`. */
  async granted(requester: string, at: string): Promise<boolean> {
    return this.serially(async () => (await this.grants(requester)).has(at))
  }

  /** The request's own nodes, but for base nodes such as ∅ (an empty store request), which every graph knows. */
  private bundle(cids: string[]): FosNodesData {
    const c = this.scratch.context
    return Object.fromEntries(cids.flatMap(cid => { const found = c.nodes.get(cid); return found ? [[cid, found]] : [] }))
  }

  private serially<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => { await this.refresh(); return work() })
    this.queue = next.catch(() => undefined)
    return next
  }

  /** Another session over the same store may have moved the peer's head: continue from there. */
  private async refresh() {
    const saved = await this.options.head?.load()
    if (saved && saved !== head(this.h)) { this.h = await PersistencePeer.attachAt(this.native, saved); this.grantCache.clear() }
  }

  /** Takes a request into the inbox and answers it, in turn with the other requests. */
  private deliver(delivery: Delivery): Promise<Reply> {
    verified(delivery.nodes)
    if (delivery.payload) verified(delivery.payload)
    return this.serially(async () => {
      for (const content of Object.values(delivery.nodes)) make(this.h, content.children)
      await this.append([[key(this.h, 'message'), delivery.message]])
      const reply = await this.answer(delivery)
      await this.append([[key(this.h, 'answered'), delivery.message], [key(this.h, 'answer'), reply.answer]])
      await persist(this.h)
      await this.options.head?.save(head(this.h))
      return reply
    })
  }

  private async append(entry: FosPathElem[]) {
    const r = root(this.h)
    const previous = (await under(r, key(r, 'inbox')))?.[0] ?? E
    await this.setField(key(r, 'inbox'), make(r, [[key(r, 'previous'), previous], ...entry]))
  }

  private async setField(k: string, value: string) {
    const r = root(this.h)
    this.h = await set(r, make(r, [...(await rows(r) ?? []).filter(([left]) => left !== k), [k, value]]))
  }

  private servesKey(requester: string) { return make(this.h, [[key(this.h, 'serves'), requester]]) }

  /**
   * The roots `requester` is granted: under `serves(requester)` in this peer's head, a chain of grant and revoke
   * entries, newest first. Read once a session and kept up to date after.
   */
  private async grants(requester: string): Promise<Set<string>> {
    const cached = this.grantCache.get(requester)
    if (cached) return cached
    const r = root(this.h), k = this.servesKey(requester)
    const entries: Handle[] = []
    let at = (await under(r, k))?.[0] ? (await cd(r, k))[0] : undefined
    while (at && at.at !== E) {
      await rows(at)
      entries.push(at)
      at = (await cd(at, key(at, 'previous')))[0]
    }
    const granted = new Set<string>()
    for (const entry of entries.reverse()) {
      for (const g of heldUnder(entry, key(entry, 'grant')) ?? []) granted.add(g)
      for (const g of heldUnder(entry, key(entry, 'revoke')) ?? []) granted.delete(g)
    }
    this.grantCache.set(requester, granted)
    return granted
  }

  private async setGrant(requester: string, at: string, on: boolean) {
    const granted = await this.grants(requester)
    const r = root(this.h), k = this.servesKey(requester)
    const previous = (await under(r, k))?.[0] ?? E
    await this.setField(k, make(r, [[key(r, 'previous'), previous], [key(r, on ? 'grant' : 'revoke'), at]]))
    if (on) { granted.add(at); this.learn(requester, at) }
    else { granted.delete(at); this.known.delete(requester); this.own.delete(requester) }
  }

  /** Remembers that `requester` was given `cid`, and so the nodes its rows name. */
  private learn(requester: string, cid: string, found?: FosPathElem[]) {
    let known = this.known.get(requester)
    if (!known) this.known.set(requester, known = new Set())
    known.add(cid)
    for (const [l, r] of found ?? []) { known.add(l); known.add(r) }
  }

  /** Whether the remote peer, when there is one, gives `requester` the node: kept, and remembered as given, when it does. */
  private async fromRemote(requester: string, cid: string): Promise<boolean> {
    if (!this.options.remote) return false
    const found = await this.options.remote(cid)
    if (!found) return false
    if (hashContent({ children: found }) !== cid) throw new Error('A remote peer answered a node under a different address')
    await this.store.put({ [cid]: { children: found } })
    this.learn(requester, cid, found)
    return true
  }

  private sessionSet(map: Map<string, Set<string>>, requester: string) {
    let found = map.get(requester)
    if (!found) map.set(requester, found = new Set())
    return found
  }

  private reply(rows: FosPathElem[], carried: FosNodesData = {}): Reply {
    const answer = make(this.h, rows)
    return { answer, nodes: { ...carried, [answer]: { children: rows } } }
  }

  private async answer({ message, payload }: Delivery): Promise<Reply> {
    const m = draft(this.h, message)
    const field = (name: string) => heldUnder(m, key(this.h, name))?.[0]
    const requester = field('requester')
    if (!requester) return this.reply([[key(this.h, 'refused'), key(this.h, 'no-requester')]])
    const ref = field('ref'), path = field('path'), keep = field('keep')
    if (ref) return this.answerRef(requester, ref, field('head'), field('expected'))
    if (keep !== undefined && payload) {
      const at = field('head')
      const grants = await this.grants(requester)
      const known = this.sessionSet(this.known, requester), own = this.sessionSet(this.own, requester)
      const prior = (cid: string) => BASE.has(cid) || known.has(cid) || own.has(cid) || grants.has(cid)
      // A node the requester was given may name what it names; a node it wrote may name only what it was given.
      const given = async (cid: string) => prior(cid) || await this.fromRemote(requester, cid)
      const refuse = () => this.reply([[key(this.h, 'refused'), key(this.h, 'names-what-was-not-given')]])
      for (const [cid, content] of Object.entries(payload)) {
        if (prior(cid)) continue
        let named = true
        for (const n of content.children.flat()) if (!(n in payload) && !await given(n)) { named = false; break }
        if (!named && !await this.fromRemote(requester, cid)) return refuse()
      }
      if (at && !(at in payload) && !await given(at)) return refuse()
      await this.store.put(payload)
      for (const [cid, content] of Object.entries(payload)) { own.add(cid); this.learn(requester, cid, content.children) }
      if (at && at in payload) await this.setGrant(requester, at, true)
      return this.reply([[key(this.h, 'stored'), at ?? E]])
    }
    if (path) return this.answerRead(requester, path)
    return this.reply([[key(this.h, 'refused'), key(this.h, 'unknown-request')]])
  }

  private async answerRef(requester: string, ref: string, at: string | undefined, expected: string | undefined): Promise<Reply> {
    const r = root(this.h)
    const refs = (await under(r, key(r, 'refs')))?.[0]
    const refsHandle = refs ? into(r, [key(r, 'refs'), refs], 1) : undefined
    const current = (refsHandle && (await under(refsHandle, ref))?.[0]) ?? E
    if (at === undefined) {
      if (current !== E && !(await this.grants(requester)).has(current)) await this.setGrant(requester, current, true)
      else if (current !== E) this.learn(requester, current)
      return this.reply([[key(this.h, 'head'), current]])
    }
    if (current !== (expected ?? E)) return this.reply([[key(this.h, 'refused'), key(this.h, 'ref-moved')]])
    const others = refsHandle ? (await rows(refsHandle) ?? []).filter(([k]) => k !== ref) : []
    await this.setField(key(r, 'refs'), make(r, [...others, [ref, at]]))
    await this.setGrant(requester, at, true)
    return this.reply([[key(this.h, 'head'), at]])
  }

  private async answerRead(requester: string, chainEnd: string): Promise<Reply> {
    const path: string[] = []
    for (let at: string | undefined = chainEnd; at;) {
      const step = draft(this.h, at)
      path.unshift(heldUnder(step, key(this.h, 'node'))?.[0] as string)
      at = heldUnder(step, key(this.h, 'via'))?.[0]
    }
    const refuse = (reason: string) => this.reply([[key(this.h, 'refused'), key(this.h, reason)]])
    const start = path[0] as string
    if (!path.length || !(this.own.get(requester)?.has(start) || (await this.grants(requester)).has(start))) return refuse('not-granted')
    for (let i = 0; i + 1 < path.length; i++) {
      const above = await this.store.rows(path[i] as string)
      if (!above) return refuse('path-unavailable')
      if (!above.some(([l, r]) => l === path[i + 1] || r === path[i + 1])) return refuse('not-a-row')
    }
    const target = path[path.length - 1] as string
    let found = await this.store.rows(target)
    if (!found && this.options.remote) {
      found = await this.options.remote(target)
      if (found) {
        if (hashContent({ children: found }) !== target) throw new Error('A remote peer answered a node under a different address')
        await this.store.put({ [target]: { children: found } })
      }
    }
    if (!found) return this.reply([[key(this.h, 'missing'), target]])
    this.learn(requester, target, found)
    return this.reply([[key(this.h, 'served'), target]], { [target]: { children: found } })
  }
}

/** A persistence peer over a store in memory, and the link to it: the usual way to attach in tests and tools. */
export async function memoryPeer(initial: FosNodesData = {}) {
  return PersistencePeer.open(memoryPersistence(initial), { head: memoryHead() })
}
