/**
 * The graph and the one way into it: a handle.
 *
 * A handle starts at the head of the ref its attachment is attached at, and moves only along rows that are there: it
 * reads rows by key, moves into a side of a row, and writes back up through the way it came. It acts as a peer: it
 * carries the handlers it registered, each bound by a row, and the tasks it submits sit under its own row.
 *
 * Nodes the attachment does not hold are asked of the peer its link reaches, by the path the handle came down from
 * its root: knowing an address reaches nothing. A node the attachment made itself can be held as a draft before it
 * is placed in a row, but a draft reaches only nodes held here and cannot be written through.
 */
import type { FosNodeContent, FosNodesData, FosPathElem } from '../types'
import { hashContent, isCurrentCid } from '../dag-implementation/cid'

// Own and freeze the rows: neither callers nor persistence providers may mutate
// content after its CID (or the membership index) has been established.
const snapshot = (rows: FosPathElem[]): FosPathElem[] =>
  Object.freeze(rows.map(([l, r]) => Object.freeze([l, r]))) as unknown as FosPathElem[]
const validRows = (rows: FosPathElem[]) => Array.isArray(rows) && rows.every(row =>
  Array.isArray(row) && row.length === 2 && row.every(isCurrentCid))
const node = (rows: FosPathElem[]): [string, FosNodeContent] => {
  if (!validRows(rows)) throw new Error('A graph row must be a pair of current node CIDs')
  const content = Object.freeze({ children: snapshot(rows) })
  return [hashContent(content), content]
}

/** The empty node: zero, the additive unit, the base everything is built from, and the persistence capability. */
const [E, EMPTY] = node([])
/** The unit: one, `{ (∅, ∅) }`. A row `(T, 1)` proves T, built from nothing. */
const [U, UNIT] = node([[E, E]])
/** Tags, each `{ (previous, 1) }` from the unit up: distinct nodes, none of which can fire. */
const [NUM, NUM_NODE] = node([[U, U]])
const [STR, STR_NODE] = node([[NUM, U]])
const [APPLY, APPLY_NODE] = node([[STR, U]])
const [PRIM, PRIM_NODE] = node([[APPLY, U]])
const [READ, READ_NODE] = node([[PRIM, U]])
const [CHECK, CHECK_NODE] = node([[READ, U]])
export const tags = { empty: E, unit: U, number: NUM, string: STR, apply: APPLY, primitive: PRIM, read: READ, check: CHECK }
/** Nodes every graph knows without asking for them. */
const BASE = new Map([
  [E, EMPTY], [U, UNIT], [NUM, NUM_NODE], [STR, STR_NODE], [APPLY, APPLY_NODE], [PRIM, PRIM_NODE], [READ, READ_NODE], [CHECK, CHECK_NODE],
])

/** The row marking a left as an application, `(APPLY, 1)`: it asks for the apply capability's handler. */
export const MARKER: FosPathElem = [APPLY, U]
export const isMarker = ([left, right]: FosPathElem) => left === APPLY && right === U
export const pairOf = ([left, right]: FosPathElem) => `${left} ${right}`

/** A marked left's rules: every row but the marker. */
export const rulesIn = (rows: FosPathElem[]) => rows.filter(row => !isMarker(row))
/** Holds the marker: an application. A left without it is a claim, and never fires. */
export const isMarked = (rows: FosPathElem[]) => rows.some(isMarker)
/** As a left, can never fire: not marked. */
export const isInert = (rows: FosPathElem[]) => !isMarked(rows)

/**
 * The peer an attachment asks for the nodes it does not hold, and hands the nodes it makes to: the persistence
 * capability's handler, bound to ∅. The attachment also holds it directly, since finding a binding needs a read.
 */
export type Link = {
  /** The rows of the last node of `path`, a chain of rows down from a root `requester` was granted; undefined when refused or missing. */
  read(requester: string, path: string[]): Promise<FosPathElem[] | undefined>
  /** Keeps `nodes`, and grants `requester` the root `head`. */
  store(requester: string, nodes: FosNodesData, head: string): Promise<void>
}

/**
 * What every handle of one attachment shares: its link, the nodes it holds (made here or answered by the link), the
 * implementations behind the handler nodes it registered (each available only where a row binds it), its peer node,
 * and the head of the ref it is attached at. Content-addressed nodes never change: a write remakes the nodes on the
 * way up and moves the head, the one thing that changes.
 */
type Context = {
  link?: Link; nodes: Map<string, FosNodeContent>; made: Set<string>; stored: Set<string>; granted: Set<string>
  fetching: Map<string, Promise<FosPathElem[] | undefined>>; implementations: Map<string, unknown>; peer: string; head: string
}

/** A step along a row: the node left, the row gone through, and the side. A draft step names a node made here, through no row. */
export type Frame = { node: string; row: FosPathElem; side: 0 | 1; draft?: true }
/** Where a handle is, and the way back up, nearest first. Nothing outside these steps is reached. */
export type Handle = { readonly context: Context; at: string; up: Frame[] }

const local = (c: Context, cid: string) => (c.nodes.get(cid) ?? BASE.get(cid))?.children
const pairSets = new WeakMap<FosPathElem[], Set<string>>()
const hasRow = (found: FosPathElem[], row: FosPathElem) => {
  let pairs = pairSets.get(found)
  if (!pairs) { pairs = new Set(found.map(pairOf)); pairSets.set(found, pairs) }
  return pairs.has(pairOf(row))
}
/** Values under `key` in a node held here; undefined when it is not held. */
const localUnder = (c: Context, cid: string, key: string) => local(c, cid)?.filter(([k]) => k === key).map(([, v]) => v)

function makeIn(c: Context, rows: FosPathElem[]): string {
  if (!validRows(rows)) throw new Error('A graph row must be a pair of current node CIDs')
  const unique = [...new Map(rows.map(row => [pairOf(row), row])).values()]
  const [cid, content] = node(unique)
  // Making a node here holds its content, even when it was fetched before.
  if (!BASE.has(cid)) { if (!c.nodes.has(cid)) c.nodes.set(cid, content); c.made.add(cid) }
  return cid
}

/** Makes a node from rows (a set: repeats collapse) and answers its address. */
export const make = (h: Handle, rows: FosPathElem[]): string => makeIn(h.context, rows)

/** Marks a node held here as an application: its rows and the marker. */
export function mark(h: Handle, cid: string): string {
  const found = local(h.context, cid)
  if (!found) throw new Error('mark: the node is not held here')
  return makeIn(h.context, [...found, MARKER])
}

/** Hands the nodes made here and not yet kept to `link`, and has it grant this attachment the root `head`. */
async function keep(c: Context, link: Link, head: string) {
  const fresh = [...c.made].filter(cid => !c.stored.has(cid))
  await link.store(c.peer, Object.fromEntries(fresh.map(cid => [cid, c.nodes.get(cid) as FosNodeContent])), head)
  for (const cid of fresh) c.stored.add(cid)
  c.granted.add(head)
}

/** The rows where the handle is: held, or asked of the link by the path down from the handle's root. */
function fetchRows(h: Handle): Promise<FosPathElem[] | undefined> {
  const c = h.context
  const held = local(c, h.at)
  if (held) return Promise.resolve(held)
  const link = c.link
  if (!link) return Promise.resolve(undefined)
  if (h.up.some(frame => frame.draft)) return Promise.reject(new Error('A draft reaches only nodes held here: place it in a row first'))
  let pending = c.fetching.get(h.at)
  if (!pending) {
    const path = [...h.up.map(frame => frame.node).reverse(), h.at]
    pending = (async () => {
      if (!c.granted.has(path[0] as string)) await keep(c, link, path[0] as string)
      const found = await link.read(c.peer, path)
      if (!found) return undefined
      if (!validRows(found) || new Set(found.map(pairOf)).size !== found.length) {
        throw new Error('The link must answer a set of node pairs')
      }
      const content = Object.freeze({ children: snapshot(found) })
      if (hashContent(content) !== h.at) throw new Error('The link answered rows that do not match the CID asked for')
      c.nodes.set(h.at, content)
      return content.children
    })()
    c.fetching.set(h.at, pending)
    void pending.finally(() => c.fetching.delete(h.at)).catch(() => undefined)
  }
  return pending
}

/** Every row where the handle is: to tell what the node is, or to remake it. Undefined when the link cannot answer. */
export const rows = (h: Handle) => fetchRows(h)
/** The values under `key` where the handle is; undefined when the node is not at hand. */
export const under = async (h: Handle, key: string) => (await rows(h))?.filter(([k]) => k === key).map(([, v]) => v)
/** Some rows where the handle is, for showing. Not promised to be all of them: nothing crucial lists. */
export const ls = rows
/** The rows where the handle is when they are held here, without asking anyone: what evaluation reads. */
export const held = (h: Handle) => local(h.context, h.at)
/** The values under `key` where the handle is when the node is held here. */
export const heldUnder = (h: Handle, key: string) => localUnder(h.context, h.at, key)

/** Into one side of a row of the node the handle is at. The row has to be there. */
export function into(h: Handle, row: FosPathElem, side: 0 | 1): Handle {
  const found = local(h.context, h.at)
  if (!found) throw new Error('into: the node is not read yet')
  if (!hasRow(found, row)) throw new Error('into: the node has no such row')
  return { context: h.context, at: row[side], up: [{ node: h.at, row, side }, ...h.up] }
}
/** A handle at a row of the node `h` is at: at its left, the step it came through naming the row. */
export const atRow = (h: Handle, row: FosPathElem): Handle => into(h, row, 0)
/** The head of the ref the attachment is attached at: where every handle starts. */
export const root = (h: Handle): Handle => ({ context: h.context, at: h.context.head, up: [] })
/** A node this attachment made, held where `h` is before it is placed in a row. */
export function draft(h: Handle, cid: string): Handle {
  if (!h.context.made.has(cid) && !BASE.has(cid)) throw new Error('draft: only a node made here can be held before it is placed')
  return { context: h.context, at: cid, up: [{ node: h.at, row: [E, cid], side: 1, draft: true }, ...h.up] }
}

/** The numbers and strings a handle reads and writes as one. */
export const literals = {
  /**
   * `{ (NUM, 1) }` and the set of its set exponents, each `(exponent, 1)`, exponents numbers too. A negative number
   * is tagged `(NUM, NUM)` instead, over the exponents of its magnitude.
   */
  number(h: Handle, n: number | bigint): string {
    const negative = BigInt(n) < 0n
    const rows: FosPathElem[] = [[NUM, negative ? NUM : U]]
    let rest = negative ? -BigInt(n) : BigInt(n)
    for (let exponent = 0; rest > 0n; exponent++, rest >>= 1n) if (rest & 1n) rows.push([literals.number(h, exponent), U])
    return make(h, rows)
  },
  /** `{ (STR, 1) }` and the record from position, counted from 0, to code point. */
  text(h: Handle, s: string): string {
    return make(h, [[STR, U], ...[...s].map((ch, i): FosPathElem => [literals.number(h, i), literals.number(h, ch.codePointAt(0) as number)])])
  },
}

/** What the handle is at, as a number or string when it is one; undefined for any other node. Reads the literal whole. */
export async function value(h: Handle): Promise<bigint | string | undefined> {
  const found = await rows(h)
  if (!found) return undefined
  const sign = found.find(([l]) => l === NUM)?.[1]
  if (sign === U || sign === NUM) {
    const exponents = await Promise.all(found.filter(([l]) => l !== NUM).map(row => value(into(h, row, 0))))
    const magnitude = exponents.reduce<bigint>((n, e) => n + (1n << BigInt(e as bigint)), 0n)
    return sign === NUM ? -magnitude : magnitude
  }
  if (found.some(([l, r]) => l === STR && r === U)) {
    const chars = await Promise.all(found.filter(([l, r]) => !(l === STR && r === U)).map(async row =>
      [Number(await value(into(h, row, 0))), Number(await value(into(h, row, 1)))] as const))
    return chars.sort(([a], [b]) => a - b).map(([, c]) => String.fromCodePoint(c)).join('')
  }
  return undefined
}

/** The number a key held here is, when it is a negative one: how far up the handle it reaches. */
function upward(c: Context, key: string): number | undefined {
  const found = local(c, key)
  if (!found?.some(([l, r]) => l === NUM && r === NUM)) return undefined
  const magnitude = (cid: string): bigint | undefined => {
    const rows = local(c, cid)
    if (!rows?.some(([l]) => l === NUM)) return undefined
    let n = 0n
    for (const [l] of rows) if (l !== NUM) { const e = magnitude(l); if (e === undefined) return undefined; n += 1n << e }
    return n
  }
  let n = 0n
  for (const [l] of found) if (l !== NUM) { const e = magnitude(l); if (e === undefined) return undefined; n += 1n << e }
  return Number(n)
}

/**
 * Applies the node a handle is at to `key`: one handle per value under it, every one found. Selecting, unlike `ls`,
 * misses nothing at hand. Where a handle is, every node above it is there too, as if each were a row of it under a
 * negative number: applied to -1 it gives the parent, to -2 the one above that.
 */
export async function cd(h: Handle, key: string): Promise<Handle[]> {
  const below = (await under(h, key) ?? []).map(v => into(h, [key, v], 1))
  const by = upward(h.context, key)
  if (by === undefined) return below
  const frame = h.up[by - 1]
  return frame ? [{ context: h.context, at: frame.node, up: h.up.slice(by) }, ...below] : below
}

/** Through a sequence of keys, one level each: a record of records read as one record keyed by paths. */
export async function cdPath(h: Handle, keys: string[]): Promise<Handle[]> {
  let at = [h]
  for (const key of keys) at = (await Promise.all(at.map(each => cd(each, key)))).flat()
  return at
}

const stale = () => new Error('Stale write: what this handle read has changed since; read it again')

/**
 * Follows a handle's steps down the ref's current head: the steps as they are now, and the node now where the handle
 * is. A node above may have changed through another row since the handle read it, and is followed through the row
 * with the same key; unless `loose`, the row into the handle's own position may not have changed.
 */
function walk(c: Context, chain: Frame[], loose: boolean): { steps: Frame[]; at: string } | { need: Handle } {
  const steps: Frame[] = []
  let at = c.head
  for (const [i, frame] of chain.entries()) {
    const found = local(c, at)
    if (!found) return { need: { context: c, at, up: [...steps].reverse() } }
    let row = hasRow(found, frame.row) ? frame.row : undefined
    if (!row && (loose || i < chain.length - 1)) {
      const kept = 1 - frame.side
      const same = found.filter(r => r[kept] === frame.row[kept])
      if (same.length === 1) row = same[0]
    }
    if (!row) throw stale()
    steps.push({ node: at, row, side: frame.side })
    at = row[frame.side]
  }
  return { steps, at }
}

/** Remakes the nodes along `steps`, deepest first, with `cid` in the place they lead to. */
function rebuild(c: Context, steps: Frame[], cid: string): { head: string; up: Frame[] } {
  let child = cid
  const up: Frame[] = []
  for (const { node: parent, row, side } of [...steps].reverse()) {
    const next: FosPathElem = side === 0 ? [child, row[1]] : [row[0], child]
    const remade = makeIn(c, (local(c, parent) as FosPathElem[]).map(r => pairOf(r) === pairOf(row) ? next : r))
    up.push({ node: remade, row: next, side })
    child = remade
  }
  return { head: child, up }
}

/** Writes through a handle's steps: `change` gets the rows now where the handle is and answers the node to put there. */
async function writeThrough(h: Handle, loose: boolean, change: (now: string) => string | Promise<string>): Promise<Handle> {
  if (h.up.some(frame => frame.draft)) throw new Error('A draft is not placed in a row yet: it cannot be written through')
  const c = h.context
  for (;;) {
    const found = walk(c, [...h.up].reverse(), loose)
    if ('need' in found) { await rows(found.need); continue }
    const now: Handle = { context: c, at: found.at, up: [...found.steps].reverse() }
    if (!local(c, found.at) && !await rows(now)) throw new Error('The node being written is not at hand')
    const cid = await change(found.at)
    const again = walk(c, [...h.up].reverse(), loose)
    if ('need' in again || again.at !== found.at) continue
    const placed = rebuild(c, again.steps, cid)
    c.head = placed.head
    return { context: c, at: cid, up: placed.up }
  }
}

/**
 * Puts a node where the handle is, remaking the nodes above it: a write, through every step back up to the head. The
 * node being replaced has to be the one the handle read.
 */
export async function set(h: Handle, cid: string): Promise<Handle> {
  return writeThrough(h, false, now => {
    if (now !== h.at) throw stale()
    return cid
  })
}

/**
 * Replaces rows of the node a handle is at, by the row they were (as `left right`), and remakes the nodes above it.
 * Rows added there since the handle read it stay; each replaced row has to be there still.
 */
export async function replace(h: Handle, changes: Map<string, FosPathElem>): Promise<Handle> {
  if (!changes.size) return h
  return writeThrough(h, true, now => {
    const found = local(h.context, now) as FosPathElem[]
    for (const old of changes.keys()) if (!found.some(row => pairOf(row) === old)) throw stale()
    return makeIn(h.context, found.map(row => changes.get(pairOf(row)) ?? row))
  })
}

/** Adds rows to the node a handle is at, as it is now, and remakes the nodes above it. */
export async function add(h: Handle, more: FosPathElem[]): Promise<Handle> {
  return writeThrough(h, true, now => makeIn(h.context, [...local(h.context, now) as FosPathElem[], ...more]))
}

/** Writes a number or string where the handle is, as a node. */
export function write(h: Handle, v: number | bigint | string): Promise<Handle> {
  return set(h, typeof v === 'string' ? literals.text(h, v) : literals.number(h, v))
}

/**
 * A primitive's or a peer's node: the inert `{ (PRIM, 1), (name, 1) }`. A handler's node also proves its capability,
 * `(capability, 1)`. Handlers are registered and found by its address.
 */
export const primitive = (h: Handle, name: string, capability?: string): string =>
  make(h, [[PRIM, U], [literals.text(h, name), U], ...capability === undefined ? [] : [[capability, U] as FosPathElem]])

const scope = (h: Handle) => [h.at, ...h.up.map(frame => frame.node)]

/**
 * The handler behind a handler's node, where the handle is: only when a row at or above it binds that node to a
 * capability. What is available changes with position.
 */
export async function native<T>(h: Handle, cid: string): Promise<T | undefined> {
  if (!h.context.implementations.has(cid)) return undefined
  await rows(h)
  for (const at of scope(h)) {
    if (local(h.context, at)?.some(([left, right]) => right === cid && left !== cid)) return h.context.implementations.get(cid) as T
  }
  return undefined
}

/** Values in the nearest scope declaring a key. Enumeration order never selects a value. */
export async function scoped(h: Handle, key: string): Promise<string[]> {
  return (await scopedAt(h, key)).map(at => at.at)
}

/** Handles at the values in the nearest scope declaring a key, each reached through its row there. */
export async function scopedAt(h: Handle, key: string): Promise<Handle[]> {
  await rows(h)
  const levels: Handle[] = [h, ...h.up.map((frame, i) => ({ context: h.context, at: frame.node, up: h.up.slice(i + 1) }))]
  for (const level of levels) {
    // The marker is control structure, not a declaration hiding the enclosing
    // apply capability (including from a nested application).
    const values = local(h.context, level.at)?.filter(row => row[0] === key && !isMarker(row)).map(([, value]) => value)
    if (values?.length) return [...new Set(values)].sort().map(v => into(level, [key, v], 1))
  }
  return []
}

/** All native handlers offered in the nearest declaring scope. An unavailable local offer shadows outer ones. */
export async function boundAll(h: Handle, capability: string): Promise<string[]> {
  return (await scoped(h, capability)).filter(cid => h.context.implementations.has(cid))
}

export class AmbiguousCapability extends Error {
  constructor(readonly capability: string, readonly candidates: string[]) {
    super('Several handlers are available; a scoped choice is required.')
  }
}

/** Convenience for callers requiring a single handler. Ambiguity is never resolved by row ordering. */
export async function bound(h: Handle, capability: string): Promise<string | undefined> {
  const found = await boundAll(h, capability)
  if (found.length > 1) throw new AmbiguousCapability(capability, found)
  return found[0]
}

/** The nearest handler bound for `capability` at or above the handle. */
export async function handler<T>(h: Handle, capability: string): Promise<T | undefined> {
  const p = await bound(h, capability)
  return p === undefined ? undefined : h.context.implementations.get(p) as T
}

/**
 * Registers `implementation` as the handler `name` for `capability`, where the handle is: the row
 * `(capability, handler)` binds it for everything below, the handler's node presenting the capability's tag as
 * `(capability, 1)`. The capability has to be held here.
 */
export async function register(h: Handle, capability: string, name: string, implementation: unknown): Promise<Handle> {
  const p = primitive(h, name, capability)
  if (!local(h.context, capability)) throw new Error(`register: the capability for ${name} is not held here`)
  if (!localUnder(h.context, p, capability)?.some(v => v !== E)) throw new Error(`register: ${name} does not present the capability`)
  h.context.implementations.set(p, implementation)
  return add(h, [[capability, p]])
}

/** The node this handle's attachment submits as: tasks it submits sit under it, where it is attached. */
export const peer = (h: Handle) => h.context.peer
/** The ref's head: the node the attachment's writes have brought it to. */
export const head = (h: Handle) => h.context.head

/**
 * Attaches a handle at a ref whose head is `root`, asking `link` for the nodes it does not hold, as the peer `name`.
 * Writing needs the ref: every write goes back up to it, and nothing below it is changed in place. Without a link the
 * attachment reaches only what it makes.
 */
export function attach(link: Link | undefined, root: string, name: string): Handle {
  const context: Context = {
    link, nodes: new Map(), made: new Set(), stored: new Set(), granted: new Set(), fetching: new Map(),
    implementations: new Map(), peer: '', head: root,
  }
  const h: Handle = { context, at: root, up: [] }
  context.peer = primitive(h, name)
  return h
}

/** Hands what this attachment made to the persistence handler bound to ∅ at its root; with none bound, nothing is kept. */
export async function persist(h: Handle): Promise<void> {
  const link = await handler<Link>(root(h), E)
  if (link) await keep(h.context, link, h.context.head)
}
