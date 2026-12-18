/**
 * Evaluation, as handlers registered by a handle and dispatched through
 * scope. Everything here reaches the graph through handles.
 *
 * `(constructor, projection)` and `(type, proof)` are program and proof views of
 * the same row. Its local construction steps are its derivation, not a separate AST.
 *
 * A row whose left holds the marker is an application: the left's other rows are rules, each
 * `(continuation, projection)`. Any other row is a claim and never fires. Read as types, a row `(A, p)` is a proof of A built from p, and a rule `(B, A)` takes a proof of A built from
 * x to `(B, x)`. A rule `(B, 1)` is a query: it reads B itself and passes its proofs on. The left applies to the right
 * when every rule finds at least one proof under the key it reads, in the right or else in the nearest enclosing scope
 * that has one; the value is every `(continuation, proof)` that meets. A row `(A, ∅)` declares A unproved, and a rule
 * reading A waits on it rather than taking ∅ as a proof.
 *
 * Firing consumes the marker: `(L + MARKER, R)` becomes `(V, d)`, a claim built from its derivation `d`, which records
 * the input. Marking that row again applies V to the same input, with `d` as the step before.
 *
 * A row whose left is a handler's node is a message to that handler, which answers the row's replacement. Handlers
 * reach each other only that way, through rows: none calls another. The read handler answers a request for one key
 * of one node: the proofs under the key, or, when it has none, the rows that may still fire into it, unless what is
 * already written of them rules them out. Reads fire nothing. `step` fires one row, sending a read request per rule
 * of its left and reading the answers.
 */
import type { FosPathElem } from '../types'
import {
  MARKER, add, atRow, attach, bound, cd, draft, handler, held, heldUnder, into, isInert, isMarked, isMarker, literals,
  make, native, pairOf, peer, register, replace, rows, rulesIn, set, tags, under, type Handle, type Link,
} from './graph'

const E = tags.empty
const U = tags.unit
const name = (h: Handle, s: string) => literals.text(h, s)

/**
 * A key's values in a node: every match; handles at the rows that may still fire into the key (`unknown`: step them,
 * then read again); handles at rows `(key, ∅)` that declare the key with no proof (`obligations`: a proposition, not
 * a value); and handles at the nodes that are not at hand (`missing`).
 */
export type Found = { values: string[]; unknown: Handle[]; obligations: Handle[]; missing: Handle[] }
/**
 * One firing of the row a handle is at: the row as it is after (unchanged when nothing fired), and when it could not
 * fire yet, handles at the rows to step first (`pending`), at the nodes to fetch first (`missing`), at the unproved
 * declarations it waits on (`obligations`), at the projections nothing in scope answers (`unmet`: the row stays a
 * constructor until they are supplied). Each call checks one local step; it does not decide global termination.
 */
export type Stepped = {
  row: FosPathElem; pending: Handle[]; missing: Handle[]; obligations?: Handle[]; unmet?: Handle[]
}
export type Step = (h: Handle) => Promise<Stepped>
/** A handler that takes messages: a row whose left is its node is handed to it, and it answers the row's replacement. */
export type Receiver = { receive: Step }

/** The handler a row whose left is `cid` is a message to, where the handle is. */
const receiver = async (h: Handle, cid: string) => {
  const found = await native<Partial<Receiver>>(h, cid)
  return found?.receive ? found as Receiver : undefined
}
/** The node holding the row a handle at a row is at: the node one step up. */
const holder = async (h: Handle) => (await cd(h, literals.number(h, -1)))[0] as Handle
const rowAt = (h: Handle) => {
  const frame = h.up[0]
  if (!frame) throw new Error('the handle is not at a row')
  return frame.row
}

/** The key a rule of the left a handle is at reads: its projection, or for a query `(B, 1)`, B itself. */
const premise = (h: Handle, rule: FosPathElem) => into(h, rule, rule[1] === U ? 0 : 1)

/** A marked left without its marker: the node it applies. */
const unmarked = (h: Handle, found: FosPathElem[]) => make(h, found.filter(row => !isMarker(row)))

/**
 * Whether a row may still fire: its left is marked, and so an application (a message to a handler, or rules). Its
 * projections may be supplied by an enclosing scope even when its local input is empty; availability is checked by
 * step, never guessed here. Reads only the left: one not held here is `missing`.
 */
async function mayFire(h: Handle, row: FosPathElem): Promise<boolean | Handle> {
  const left = into(h, row, 0), l = held(left)
  if (!l) return left
  if (!isMarked(l)) return false
  return !!await receiver(h, unmarked(h, l)) || !isInert(l)
}

/**
 * Whether a row that may still fire is ruled out of the key by what is written of it. However often it fires, its
 * keys stay its left's continuations: a key without rows under one of them is never reached. A message is never ruled
 * out: its handler answers.
 */
async function ruledOut(left: Handle, key: Handle): Promise<boolean> {
  const found = held(left)
  if (!found) return false
  if (await receiver(left, unmarked(left, found))) return false
  const continuations = [...new Set(rulesIn(found).map(([c]) => c))]
  return continuations.some(c => heldUnder(key, c)?.length === 0)
}

/**
 * A key's values in the node `h` is at, as the read handler finds them from what is held here. The key's own rows are
 * read first; one proof among them satisfies the read, and no other row's left is opened. Only when they hold none are
 * the other rows looked at for any that may still fire into the key.
 */
async function lookup(h: Handle, key: Handle): Promise<Found> {
  const found = held(h)
  if (!found) return { values: [], unknown: [], obligations: [], missing: [h] }
  const keyRows = held(key)
  if (!keyRows) return { values: [], unknown: [], obligations: [], missing: [key] }
  // Under a marked key, the key's rows are applications, not proofs.
  const fiber = isMarked(keyRows) ? [] : found.filter(([left]) => left === key.at)
  const values = fiber.filter(([, v]) => v !== E).map(([, v]) => v)
  if (values.length) return { values, unknown: [], obligations: [], missing: [] }
  const others = found.filter(row => !fiber.includes(row))
  const firing = await Promise.all(others.map(row => mayFire(h, row)))
  const missing = firing.filter((f): f is Handle => typeof f === 'object')
  if (missing.length) return { values: [], unknown: [], obligations: [], missing }
  const active = others.filter((_, i) => firing[i])
  const out = await Promise.all(active.map(row => ruledOut(into(h, row, 0), key)))
  return {
    values: [],
    unknown: active.filter((_, i) => !out[i]).map(row => atRow(h, row)),
    obligations: fiber.map(row => atRow(h, row)),
    missing: [],
  }
}

/**
 * The read handler. A request is `{ (from, node), (key, key) }`; the answer replaces the request row
 * `(handler, request)` by `(request, answer)`, the answer holding each value under `values`, each row that may still
 * fire and each unproved declaration (as one-row nodes) under `unknown` and `obligations`, and each node not at hand
 * under `missing`.
 */
export const reader: Receiver = {
  async receive(h) {
    const row = rowAt(h)
    const request = into(await holder(h), row, 1)
    const [from, key] = [heldUnder(request, name(h, 'from')), heldUnder(request, name(h, 'key'))]
    const stuck: Stepped = { row, pending: [], missing: [] }
    if (!from?.[0] || !key?.[0]) return stuck
    const found = await lookup(into(request, [name(h, 'from'), from[0]], 1), into(request, [name(h, 'key'), key[0]], 1))
    const answer = make(h, [
      ...found.values.map((v): FosPathElem => [name(h, 'values'), v]),
      ...found.unknown.map((u): FosPathElem => [name(h, 'unknown'), make(h, [rowAt(u)])]),
      ...found.obligations.map((o): FosPathElem => [name(h, 'obligations'), make(h, [rowAt(o)])]),
      ...found.missing.map((m): FosPathElem => [name(h, 'missing'), m.at]),
    ])
    return { row: [row[1], answer], pending: [], missing: [] }
  },
}

/**
 * Asks the read handler bound in scope for `key` from the node `h` is at, by a request row it answers through the
 * graph. The request is a draft made where the node is, so the handler is found where the node is; it reads only
 * what is held here. Answers what it found and the answered row; a node it lacks comes back as a handle reached
 * through a row of `h`, or `h` or `key` themselves.
 */
async function ask(h: Handle, key: Handle): Promise<{ found: Found; answered?: FosPathElem }> {
  const none: Found = { values: [], unknown: [], obligations: [], missing: [] }
  const p = await bound(h, tags.read)
  if (!p) return { found: none }
  const request = make(h, [[name(h, 'from'), h.at], [name(h, 'key'), key.at]])
  const sent: FosPathElem = [p, request]
  const message = atRow(draft(h, make(h, [sent])), sent)
  const handled = await receiver(message, p)
  if (!handled) return { found: none }
  const { row: answered } = await handled.receive(message)
  if (answered === sent) return { found: none }
  const answer = draft(h, answered[1])
  const field = (k: string) => heldUnder(answer, name(h, k)) ?? []
  const [values, unknown, obligations, missing] = [field('values'), field('unknown'), field('obligations'), field('missing')]
  const oneRows = (k: string, ones: string[]) => ones.map(one => held(into(answer, [name(h, k), one], 1))?.[0])
    .filter((r): r is FosPathElem => !!r).map(r => atRow(h, r))
  const own = held(h) ?? []
  const reached = (m: string): Handle[] => {
    if (m === h.at) return [h]
    if (m === key.at) return [key]
    const row = own.find(([l, r]) => l === m || r === m)
    return row ? [into(h, row, row[0] === m ? 0 : 1)] : []
  }
  return {
    found: { values, unknown: oneRows('unknown', unknown), obligations: oneRows('obligations', obligations), missing: missing.flatMap(reached) },
    answered,
  }
}

const answers = ({ values, unknown, obligations, missing }: Found) => values.length + unknown.length + obligations.length + missing.length > 0

/**
 * A key's entries where the row a handle is at reads it: in its input first, then in each enclosing scope outward,
 * the nearest with any entry for the key answering, so an inner entry shadows outer ones. Each scope is read where it
 * is; nothing is copied down. Scope is recursive: a row on the way down to the reader is visible from inside it, and
 * when it gives a value (the reader's proof uses the row it sits in) that row is answered under `recursive`.
 */
async function inScope(h: Handle, input: Handle, key: Handle): Promise<{ found: Found; answered: FosPathElem[]; recursive: FosPathElem[] }> {
  const first = await ask(input, key)
  const answered = first.answered ? [first.answered] : []
  if (answers(first.found)) return { found: first.found, answered, recursive: [] }
  const node = await holder(h)
  const levels: Handle[] = [node, ...node.up.map((frame, i) => ({ context: node.context, at: frame.node, up: node.up.slice(i + 1) }))]
  const ways = [rowAt(h), ...node.up.map(frame => frame.row)]
  for (const [i, level] of levels.entries()) {
    const way = ways[i] as FosPathElem
    const { found, answered: one } = await ask(level, key)
    if (one) answered.push(one)
    if (answers(found)) return { found, answered, recursive: found.values.some(v => `${key.at} ${v}` === pairOf(way)) ? [way] : [] }
  }
  return { found: first.found, answered, recursive: [] }
}

/**
 * Reads `key` from the node a handle is at, as any code does: by a request row to the read handler in scope. Nodes
 * the read needs and does not hold are fetched along the rows that reach them, and the read is asked again.
 */
export async function read(h: Handle, key: Handle): Promise<Found> {
  for (;;) {
    const { found } = await ask(h, key)
    if (!found.missing.length) return found
    const fetched = await Promise.all(found.missing.map(m => rows(m)))
    if (fetched.some(f => !f)) return found
  }
}

/**
 * A term checked against a type, one level down. A term row `(f', v)` witnesses a type row `(f, P)` when f' checks
 * against f and v against P; one witness is enough, and extra term rows are fine. A node checks against itself at
 * once and ∅ proves nothing. Against 1 any proof checks, the term row itself the witness; against ∅ none does. So a
 * term row is settled here when its sides are those of the type row or the type's right is 1. Any other candidate is
 * `open`: the pairs below it are the caller's to check next (`below`), never checked here. A type row with no
 * candidate is `mismatched`; one whose candidates are still to fire, unproved, or not at hand waits on them
 * (`pending`, `obligations`, `missing`).
 */
export type Checked = {
  verdict: 'ok' | 'mismatch' | 'undetermined'
  witnessed: [FosPathElem, FosPathElem][]
  open: { row: FosPathElem; alternatives: FosPathElem[] }[]
  mismatched: FosPathElem[]
  pending: Handle[]; obligations: Handle[]; missing: Handle[]
}

/**
 * The proofs of `key` assigned in the scopes enclosing the term (`scope`, nearest first): the nearest with any entry
 * answers. Several assignments are alternatives (a sum); every occurrence of the key reads the same ones (a named hole).
 */
async function assigned(scope: Handle[], key: Handle): Promise<Found> {
  for (const level of scope) {
    const found = await lookup(level, key)
    if (answers(found)) return found
  }
  return { values: [], unknown: [], obligations: [], missing: [] }
}

/**
 * One level of a check, from what is held here. Each type row reads the term as a key: the term's rows under the
 * same left first; when it has none, the assignments of the key in the term's enclosing scopes (`scope`); and only
 * when those hold none either, the term's other rows, each a candidate whose left is checked below.
 */
async function judge(type: Handle, term: Handle, scope: Handle[]): Promise<Checked> {
  const result: Checked = { verdict: 'ok', witnessed: [], open: [], mismatched: [], pending: [], obligations: [], missing: [] }
  // ∅ proves nothing, and nothing proves ∅.
  if (term.at === E || type.at === E) return { ...result, verdict: 'mismatch' }
  if (term.at === type.at) return result
  const [t, p] = [held(type), held(term)]
  if (!t || !p) return { ...result, verdict: 'undetermined', missing: [...t ? [] : [type], ...p ? [] : [term]] }
  const literalNumber = t.some(([l]) => l === tags.number)
  for (const row of t) {
    const [f, P] = row
    // Nothing checks against ∅.
    if (P === E) { result.mismatched.push(row); continue }
    const key = into(type, row, 0)
    const local = await lookup(term, key)
    const found = answers(local) ? local : await assigned(scope, key)
    const settled = found.values.filter(v => v === P || P === U)
    if (settled.length) result.witnessed.push(...settled.map((v): [FosPathElem, FosPathElem] => [row, [f, v]]))
    else if (found.values.length) result.open.push({ row, alternatives: found.values.map((v): FosPathElem => [f, v]) })
    else if (found.missing.length || found.unknown.length || found.obligations.length) {
      result.missing.push(...found.missing); result.pending.push(...found.unknown); result.obligations.push(...found.obligations)
    } else {
      // The key has no rows: a term row under another left may still check against it,
      // except inside numeric bit-exponent sets where bit positions are exact keys.
      // ∅ proves nothing, so a row with left ∅ or right ∅ cannot witness any type row.
      const alternatives = literalNumber ? [] : p.filter(([l, v]) => l !== f && l !== E && v !== E && !isMarked(held(into(term, [l, v], 0)) ?? []))
      if (alternatives.length) result.open.push({ row, alternatives })
      else result.mismatched.push(row)
    }
  }
  result.verdict = result.mismatched.length ? 'mismatch'
    : result.open.length || result.pending.length || result.obligations.length || result.missing.length ? 'undetermined' : 'ok'
  return result
}

/**
 * The pairs an open alternative leaves to check: the term row's left against the type row's, and right against right
 * unless the type's right is 1, which any proof meets.
 */
export function below(type: Handle, term: Handle, typeRow: FosPathElem, termRow: FosPathElem): { type: Handle; term: Handle }[] {
  return ([0, 1] as const).filter(side => typeRow[side] !== termRow[side] && !(side === 1 && typeRow[1] === U && termRow[1] !== E))
    .map(side => ({ type: into(type, typeRow, side), term: into(term, termRow, side) }))
}

/**
 * The check handler. A request is `{ (type, T), (term, p) }`; the answer replaces the request row by
 * `(request, answer)`, the answer holding the verdict, each witnessed `(type row, term row)` pair, each open type row
 * with its alternatives as a set of `(alternative, 1)`, and each mismatched type row, pending or unproved term row (as one-row
 * nodes) and node not at hand.
 */
export const checker: Receiver = {
  async receive(h) {
    const row = rowAt(h)
    const request = into(await holder(h), row, 1)
    const [type, term] = [heldUnder(request, name(h, 'type')), heldUnder(request, name(h, 'term'))]
    if (!type?.[0] || !term?.[0]) return { row, pending: [], missing: [] }
    // The request is a draft held at the term: above the message's holder are the term and the scopes enclosing it.
    const scope = h.up.slice(2).map((frame, i) => ({ context: h.context, at: frame.node, up: h.up.slice(i + 3) }))
    const checked = await judge(into(request, [name(h, 'type'), type[0]], 1), into(request, [name(h, 'term'), term[0]], 1), scope)
    const single = (r: FosPathElem) => make(h, [r])
    const answer = make(h, [
      [name(h, 'verdict'), name(h, checked.verdict)],
      ...checked.witnessed.map(([t, p]): FosPathElem => [name(h, 'witnessed'), make(h, [[single(t), single(p)]])]),
      ...checked.open.map(({ row: t, alternatives }): FosPathElem =>
        [name(h, 'open'), make(h, [[single(t), make(h, alternatives.map((a): FosPathElem => [single(a), U]))]])]),
      ...checked.mismatched.map((t): FosPathElem => [name(h, 'mismatched'), single(t)]),
      ...checked.pending.map((u): FosPathElem => [name(h, 'pending'), single(rowAt(u))]),
      ...checked.obligations.map((o): FosPathElem => [name(h, 'obligations'), single(rowAt(o))]),
      ...checked.missing.map((m): FosPathElem => [name(h, 'missing'), m.at]),
    ])
    return { row: [row[1], answer], pending: [], missing: [] }
  },
}

/**
 * Checks the node `term` is at against the node `type` is at, one level down, by a request row to the check handler
 * in scope where the claim sits (`context`, the term itself unless given): a key the term has no rows under is read
 * from the assignments in the scopes enclosing it. A caller checking the pairs a check left open passes the same
 * context on, so a nested term reads the claim's scopes, not the term it sits in. Nodes the check needs and does not
 * hold are fetched along the rows that reach them, and it is asked again.
 */
export async function check(type: Handle, term: Handle, context: Handle = term): Promise<Checked> {
  for (;;) {
    const checked = await askCheck(type, term, context)
    if (!checked.missing.length) return checked
    if ((await Promise.all(checked.missing.map(m => rows(m)))).some(f => !f)) return checked
  }
}

/** Sends one check request where the claim sits, as `ask` does a read, and reads the answer back through its rows. */
async function askCheck(type: Handle, term: Handle, context: Handle): Promise<Checked> {
  const p = await bound(context, tags.check)
  if (!p) throw new Error('check: no check handler is bound where the claim is')
  const request = make(context, [[name(context, 'type'), type.at], [name(context, 'term'), term.at]])
  const sent: FosPathElem = [p, request]
  const message = atRow(draft(context, make(context, [sent])), sent)
  const handled = await receiver(message, p)
  if (!handled) throw new Error('check: the bound check handler takes no messages')
  const { row: answered } = await handled.receive(message)
  if (answered === sent) throw new Error('check: the request was not answered')
  const answer = draft(context, answered[1])
  const field = (k: string) => (heldUnder(answer, name(context, k)) ?? []).map(v => into(answer, [name(context, k), v], 1))
  /** The one row of a one-row node of the answer. */
  const one = (at: Handle) => held(at)?.[0] as FosPathElem
  /** The row of the one-row node on one side of the one row of `at`. */
  const side = (at: Handle, s: 0 | 1) => one(into(at, one(at), s))
  const reached = (m: string): Handle[] => {
    if (m === type.at) return [type]
    if (m === term.at) return [term]
    const termRow = held(term)?.find(([l]) => l === m)
    if (termRow) return [into(term, termRow, 0)]
    const typeRow = held(type)?.find(([l]) => l === m)
    return typeRow ? [into(type, typeRow, 0)] : []
  }
  const [verdict] = field('verdict')
  return {
    verdict: verdict?.at === name(context, 'ok') ? 'ok' : verdict?.at === name(context, 'mismatch') ? 'mismatch' : 'undetermined',
    witnessed: field('witnessed').map(at => [side(at, 0), side(at, 1)]),
    open: field('open').map(at => {
      const alternatives = into(at, one(at), 1)
      return { row: side(at, 0), alternatives: (held(alternatives) ?? []).map(a => one(into(alternatives, a, 0))) }
    }),
    mismatched: field('mismatched').map(one),
    pending: field('pending').map(at => atRow(term, one(at))),
    obligations: field('obligations').map(at => atRow(term, one(at))),
    missing: field('missing').flatMap(at => reached(at.at)),
  }
}

/** For each output row, as `left right`: the row and the (rule row, entry row) pairs that produced it. */
type Witnesses = Map<string, { row: FosPathElem; pairs: [FosPathElem, FosPathElem][] }>

/**
 * One step of a derivation: the left that applied, the input it met, the value it gave, the read requests it sent as
 * they were answered, the rows on the way down to it that gave it proofs (`recursive`, when any did), the step before,
 * and under each output row (as a one-row node) the set of `{ (rule row, entry row) }` pairs that produced it, each
 * pair present as `(pair, 1)`.
 */
function derivationStep(
  h: Handle, applied: string, input: string, value: string, reads: FosPathElem[], recursive: FosPathElem[], witnesses: Witnesses, previous?: string,
) {
  const single = (row: FosPathElem) => make(h, [row])
  return make(h, [
    [name(h, 'applied'), applied], [name(h, 'input'), input], [name(h, 'value'), value], [name(h, 'reads'), make(h, reads)],
    [name(h, 'witnesses'), make(h, [...witnesses.values()].map(({ row, pairs }): FosPathElem =>
      [single(row), make(h, pairs.map(([rule, entry]): FosPathElem => [make(h, [[single(rule), single(entry)]]), U]))]))],
    ...recursive.length ? [[name(h, 'recursive'), make(h, recursive)] as FosPathElem] : [],
    ...previous ? [[name(h, 'previous'), previous] as FosPathElem] : [],
  ])
}

/**
 * Where an application's right shows it fired before: the right is a derivation whose value is the node being
 * applied, or a refilled input `{ (input, i), (previous, d) }` after one. Answers the input to apply to and the step
 * before; nothing for a first application, whose right is all input; or a node it must read first and does not hold.
 */
function firedBefore(right: Handle, applied: string): { input: Handle; previous: string } | undefined | Handle {
  const found = held(right)
  if (!found) return right
  const field = (k: string) => found.find(([l]) => l === name(right, k))
  const input = field('input')
  if (!input) return undefined
  if (found.some(([l, r]) => l === name(right, 'value') && r === applied)) return { input: into(right, input, 1), previous: right.at }
  const previous = field('previous')
  if (!previous || found.length !== 2) return undefined
  const d = into(right, previous, 1), steps = held(d)
  if (!steps) return d
  if (!steps.some(([l, r]) => l === name(right, 'value') && r === applied)) return undefined
  return { input: into(right, input, 1), previous: d.at }
}

/**
 * The left as it stands is checked against the input: its own rows are not evaluated first, here or leaf by leaf.
 * Every rule reads its projection from the input at once. Where a read cannot say yet, because rows of the input may
 * still fire into the projection, the application waits for those rows to be fired.
 */
export const step: Step = async h => {
  const row = rowAt(h)
  const stuck: Stepped = { row, pending: [], missing: [] }
  const found = held(h)
  if (!found) return { row, pending: [], missing: [h] }
  if (!isMarked(found)) return stuck
  const applied = unmarked(h, found)
  const message = await receiver(h, applied)
  if (message) return message.receive(h)
  if (isInert(found)) return stuck
  const rules = rulesIn(found)

  const right = into(await holder(h), row, 1)
  let input = right
  let previous: string | undefined
  // A left without rules reads nothing, so its right is never opened.
  if (rules.length) {
    const before = firedBefore(right, applied)
    if (before && !('previous' in before)) return { row, pending: [], missing: [before] }
    if (before) ({ input, previous } = before)
  }
  const asked = await Promise.all(rules.map(rule => inScope(h, input, premise(h, rule))))
  const founds = asked.map(a => a.found)
  const once = (handles: Handle[]) => [...new Map(handles.map(each =>
    [JSON.stringify([each.at, each.up]), each])).values()]
  const pending = once(founds.flatMap(f => f.unknown))
  const missing = once(founds.flatMap(f => f.missing))
  const obligations = once(founds.flatMap(f => f.obligations))
  const unmet = rules.filter((_, i) => !answers(founds[i]!)).map(rule => premise(h, rule))
  if (pending.length || missing.length || obligations.length) return { row, pending, missing,
    ...obligations.length ? { obligations } : {}, ...unmet.length ? { unmet } : {} }
  if (founds.some(f => !f.values.length)) return { ...stuck, unmet }

  const value: FosPathElem[] = []
  const witnesses: Witnesses = new Map()
  for (const [i, rule] of rules.entries()) {
    const [continuation] = rule
    const read = premise(h, rule).at
    for (const x of (founds[i] as Found).values) {
      const out: FosPathElem = [continuation, x]
      value.push(out)
      const key = pairOf(out)
      if (!witnesses.has(key)) witnesses.set(key, { row: out, pairs: [] })
      witnesses.get(key)?.pairs.push([rule, [read, x]])
    }
  }
  // A successful match is a derivation even when its value is the left it applied.
  const next = make(h, value)
  const d = derivationStep(h, applied, input.at, next, asked.flatMap(a => a.answered), asked.flatMap(a => a.recursive), witnesses, previous)
  return { row: [next, d], pending: [], missing: [] }
}

/**
 * Attaches a handle at the ref whose head is `root`, as the peer `name`, with the handlers every handle comes with
 * registered where it attaches: the reader for READ, `step` for APPLY, the checker for CHECK, and the link to its persistence peer for ∅.
 */
export async function open(link: Link, root: string, name: string): Promise<Handle> {
  let h = attach(link, root, name)
  h = await register(h, tags.read, 'read', reader)
  h = await register(h, tags.apply, 'step', step)
  h = await register(h, tags.check, 'check', checker)
  return register(h, E, 'persist', link)
}

/** Fires the row a handle is at with `fire`; nodes it lacked are fetched along the rows that reach them, and it fires again. */
async function fetching(fire: Step, h: Handle): Promise<Stepped> {
  const row = rowAt(h)
  let stepped = await fire(h)
  while (stepped.row === row && stepped.missing.length) {
    if ((await Promise.all(stepped.missing.map(m => rows(m)))).some(found => !found)) break
    stepped = await fire(h)
  }
  return stepped
}

/** One firing of the row a handle is at, fetching what it lacks first. */
export const stepFetching = (h: Handle) => fetching(step, h)

/** One input a task's left asks for: its continuation, and a handle at the projection to fill it under. */
export type Hole = { continuation: string; projection: Handle; filled: boolean }
/**
 * A task: a handle at its row, the inputs its left asks for, and what it waits on. A UI shows each hole as an input
 * fitting its projection; a function takes one argument per hole.
 */
export type Run = {
  task: Handle; holes: Hole[]; pending: Handle[]; missing: Handle[]
  obligations?: Handle[]; unmet?: Handle[]
}

/**
 * Steps the task a handle is at once, writes the row back when it fired, and answers what it still needs. Nodes the
 * step lacked are fetched along the rows that reach them, and it steps again.
 */
async function attempt(task: Handle): Promise<Run> {
  const row = rowAt(task)
  const node = await holder(task)
  const fire = await handler<Step>(task, tags.apply)
  const stepped: Stepped = fire ? await fetching(fire, task) : { row, pending: [], missing: [] }
  if (stepped.row !== row) {
    const written = await replace(node, new Map([[pairOf(row), stepped.row]]))
    return { task: atRow(written, stepped.row), holes: [], pending: [], missing: [] }
  }
  const right = into(node, row, 1)
  const holes = await Promise.all(rulesIn(await rows(task) ?? []).map(async (rule): Promise<Hole> => {
    const projection = premise(task, rule)
    const { found } = await inScope(task, right, projection)
    return { continuation: rule[0], projection, filled: !!found.values.length &&
      !found.obligations.length && !found.unknown.length && !found.missing.length }
  }))
  return { task, holes, pending: stepped.pending, missing: stepped.missing,
    ...stepped.obligations ? { obligations: stepped.obligations } : {},
    ...stepped.unmet ? { unmet: stepped.unmet } : {} }
}

/**
 * Submits a task from the handle, as its peer: the application `(constructor + MARKER, ∅)` under the peer's row where
 * the handle is, then runs it. It answers the holes the constructor's projections leave to fill.
 */
export async function run(h: Handle, constructor: Handle): Promise<Run> {
  const p = peer(h)
  const task: FosPathElem = [make(h, [...await rows(constructor) ?? [], MARKER]), make(h, [])]
  const tasks = (await under(h, p))?.[0]
  const at = tasks ? await add(into(h, [p, tasks], 1), [task]) : await (async () => {
    const node = make(h, [task])
    return into(await add(h, [[p, node]]), [p, node], 1)
  })()
  return attempt(atRow(at, task))
}

/**
 * Fills projections in the task's input and applies it again: a task that fired is marked anew, and its right becomes
 * the input its derivation records, filled, beside that derivation as the step before. A supplied witness discharges
 * its empty declaration; alternatives remain.
 */
export async function fill(task: Handle, entries: FosPathElem[]): Promise<Run> {
  const left = await rows(task) ?? []
  let node = await holder(task), row = rowAt(task)
  if (!isMarked(left)) {
    const marked: FosPathElem = [make(task, [...left, MARKER]), row[1]]
    node = await replace(node, new Map([[pairOf(row), marked]]))
    row = marked
  }
  let right = into(node, row, 1)
  await rows(right)
  let before = firedBefore(right, unmarked(task, left))
  while (before && !('previous' in before)) {
    if (!await rows(before)) throw new Error('The derivation being refilled is not at hand')
    before = firedBefore(right, unmarked(task, left))
  }
  const supplied = new Set(entries.filter(([, value]) => value !== E).map(([projection]) => projection))
  const incoming = entries.filter(([projection, value]) => value !== E || !supplied.has(projection))
  const existingRows = async (input: Handle) => {
    const existing = await rows(input)
    if (!existing) throw new Error('The input being filled is not at hand')
    return { existing, retained: existing.filter(([projection, value]) => value !== E || !supplied.has(projection)) }
  }
  if (before) {
    // The derivation is history: the filled input is a new node beside it, never written into it.
    const { retained } = await existingRows(before.input)
    const input = make(right, [...retained, ...incoming])
    right = await set(right, make(right, [[name(right, 'input'), input], [name(right, 'previous'), before.previous]]))
  } else {
    const { existing, retained } = await existingRows(right)
    // Replace the obligation and add every alternative in a single write. A stale
    // replacement is refused instead of overwriting a concurrent input edit.
    right = retained.length !== existing.length ? await set(right, make(right, [...retained, ...incoming])) : await add(right, incoming)
  }
  return attempt(atRow(await holder(right), rowAt(right)))
}

/** The derivation the row a handle is at is built from, as a handle: its right, when that records what was applied. */
export async function derivationOf(h: Handle): Promise<Handle | undefined> {
  const right = into(await holder(h), rowAt(h), 1)
  return (await under(right, name(h, 'applied')))?.length ? right : undefined
}

/**
 * A provenance polynomial (ℕ[X]): each monomial, its variables (rows nothing produced, as `left right`) sorted and
 * joined by `|`, with its coefficient. A product is rows used together; a sum is alternative ways to the same row.
 */
export type Polynomial = Map<string, number>
const variable = (row: FosPathElem): Polynomial => new Map([[pairOf(row), 1]])
function plus(a: Polynomial, b: Polynomial): Polynomial {
  const sum = new Map(a)
  for (const [monomial, k] of b) sum.set(monomial, (sum.get(monomial) ?? 0) + k)
  return sum
}
function times(a: Polynomial, b: Polynomial): Polynomial {
  let product: Polynomial = new Map()
  for (const [x, j] of a) for (const [y, k] of b) {
    product = plus(product, new Map([[[...x.split('|'), ...y.split('|')].sort().join('|'), j * k]]))
  }
  return product
}

/**
 * The provenance of `row` in the value the derivation a handle is at reached: the sum over its witnesses of the
 * rule's provenance (from the step before) times the entry. A row the step did not produce comes from the step
 * before; a row nothing produced is a variable.
 */
export async function provenance(d: Handle | undefined, row: FosPathElem): Promise<Polynomial> {
  if (!d) return variable(row)
  const field = async (key: string) => (await cd(d, name(d, key)))[0]
  const previous = await field('previous')
  const witnesses = await field('witnesses')
  const produced = witnesses && (await cd(witnesses, make(d, [row])))[0]
  if (!produced) return provenance(previous, row)
  let sum: Polynomial = new Map()
  for (const pairRow of await rows(produced) ?? []) {
    const pair = into(produced, pairRow, 0)
    const [inner] = await rows(pair) ?? []
    if (!inner) continue
    const [[ruleRow], [entryRow]] = await Promise.all([rows(into(pair, inner, 0)), rows(into(pair, inner, 1))]) as [FosPathElem[], FosPathElem[]]
    sum = plus(sum, times(await provenance(previous, ruleRow as FosPathElem), variable(entryRow as FosPathElem)))
  }
  return sum
}

/** A commutative semiring to read a provenance polynomial into: counting, existence, cost, clearance. */
export type Semiring<T> = { zero: T; one: T; plus(a: T, b: T): T; times(a: T, b: T): T; variable(row: string): T }

/** The one homomorphism from ℕ[X] into a semiring that sends each variable where `semiring.variable` does. */
export function evaluate<T>(polynomial: Polynomial, semiring: Semiring<T>): T {
  let sum = semiring.zero
  for (const [monomial, k] of polynomial) {
    let product = semiring.one
    for (const v of monomial.split('|')) product = semiring.times(product, semiring.variable(v))
    for (let i = 0; i < k; i++) sum = semiring.plus(sum, product)
  }
  return sum
}
