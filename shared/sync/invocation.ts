/** Native calls use the same scoped handle and message-row boundary as structural evaluation. */
import { encodeComputation, inspectOutcome, readComputation, recordField, type Request, type Outcome } from './computation'
import {
  add, atRow, bound, cd, draft, handler, into, literals, make, mark, pairOf, peer, primitive, register, replace, scoped, scopedAt, tags, under,
  type Handle,
} from './graph'
import { step, type Receiver, type Stepped } from './structural'
import { field, hasType, key, record, sequence } from './graph-records'

export type PrimitiveAnswer = { value: string; evidence: string } | { waiting: string[] } | { refusal: string }
/** Primitive receives only a handle at its request, never a store, table, or detached runtime context. */
export type Primitive = (request: Handle) => Promise<PrimitiveAnswer>

export async function install(h: Handle, capability: string, name: string, implementation: Primitive): Promise<Handle> {
  // The handler's own node: the message row's left is that node marked as an application.
  const self = primitive(h, name, capability)
  const receiver: Receiver = { receive: async (message): Promise<Stepped> => {
    const row = message.up[0]?.row
    if (!row) throw new Error('A primitive requires a message row')
    const holder = (await cd(message, literals.number(message, -1)))[0] as Handle
    const requestHandle = into(holder, row, 1)
    const read = await readComputation(requestHandle)
    if (read.status !== 'read' || read.record.kind !== 'request') throw new Error('Invalid primitive request')
    const request = read.record
    if (request.recipient !== self || request.query !== capability) throw new Error('Primitive request is addressed incorrectly')
    const attempt = encodeComputation(message, {
      kind: 'attempt', identity: make(message, [[request.identity, self]]), request: requestHandle.at,
      provider: self, handler: self,
    })
    const answer = await implementation(requestHandle)
    if ('waiting' in answer) {
      const waiting = record(message, 'waiting', { request: requestHandle.at, goals: sequence(message, answer.waiting) })
      return { row: [waiting, tags.empty], pending: [], missing: [] }
    }
    const outcome: Outcome = 'refusal' in answer
      ? { kind: 'refusal', attempt, reason: answer.refusal }
      : { kind: 'answer', attempt, ...answer, dependencies: request.assumptions }
    return { row: [encodeComputation(message, outcome), tags.empty], pending: [], missing: [] }
  } }
  const subject = record(h, 'native-binding', { capability, handler: self })
  const scopes = await scoped(h, key(h, 'scope'))
  if (scopes.length > 1) throw new Error('Native introduction requires an unambiguous scope')
  const registered = await register(h, capability, name, receiver)
  // Reattaching the same host implementation retains its original introduction.
  // Stored evidence never installs code: register above is still an explicit host action.
  if ((await under(h, subject))?.length) return registered
  const introduction = encodeComputation(registered, {
    kind: 'intro', actor: peer(h), scope: scopes[0] ?? h.at, subject,
    source: key(h, 'host/native-registration'), previous: tags.empty,
  })
  return add(registered, [[subject, introduction]])
}

export type Invocation = { status: 'answered'; value: Handle; outcome: Handle; request: Handle }
  | { status: 'waiting'; state: Handle }
  | { status: 'refused'; outcome: Handle }

export type InvocationRouter = { invoke(h: Handle, capability: string, input: string, identity: string): Promise<Invocation> }
export const routingCapability = (h: Handle) => make(h, [[key(h, 'host-dispatch'), tags.unit]])

/** Pure call construction/dispatch. Committing externally visible effects belongs to the host's journal handler. */
export async function invoke(h: Handle, capability: string, input: string, identity: string): Promise<Invocation> {
  const router = await handler<InvocationRouter>(h, routingCapability(h))
  return router ? router.invoke(h, capability, input, identity) : invokeLocal(h, capability, input, identity)
}

/**
 * Invokes the native binding in scope where `h` is: the call is the row `(handler, request)` written there, and the
 * handler's answer replaces it, so the request and its outcome are reached through rows of the caller's graph.
 * Nested calls still use the registered router.
 */
export async function invokeLocal(h: Handle, capability: string, input: string, identity: string): Promise<Invocation> {
  const target = await bound(h, capability)
  if (!target) return { status: 'waiting', state: draft(h, record(h, 'waiting', { goals: sequence(h, [capability]) })) }
  const scopes = await scoped(h, key(h, 'scope'))
  if (scopes.length !== 1) throw new Error('Invocation requires exactly one introduced scope identity')
  const scope = scopes[0]!
  const requestData: Request = {
    kind: 'request', identity, scope, query: capability, input, assumptions: [], requester: peer(h),
    recipient: target, policy: key(h, 'local-invocation'),
  }
  const request = encodeComputation(h, requestData)
  const call: [string, string] = [mark(h, target), request]
  // A call made while answering a request sits beside that request's call: the request itself never changes.
  const answering = await readComputation(h)
  const site = answering.status === 'read' && answering.record.kind === 'request'
    ? (await cd(h, literals.number(h, -1)))[0] as Handle : h
  const placed = await add(site, [call])
  const result = await step(atRow(placed, call))
  if (result.row === call) throw new Error('The bound handler did not answer the call')
  const written = await replace(placed, new Map([[pairOf(call), result.row]]))
  const outcome = atRow(written, result.row)
  if (await hasType(outcome, 'waiting')) return { status: 'waiting', state: outcome }
  const requestAt = await recordField(await recordField(outcome, 'attempt'), 'request')
  const checked = await inspectOutcome(outcome, { request: requestAt, scope })
  if (checked.status !== 'unchecked') throw new Error(checked.status === 'invalid' ? checked.reason : 'Primitive evidence is unavailable')
  if (checked.outcome.kind === 'refusal') return { status: 'refused', outcome }
  if (checked.outcome.kind !== 'answer') throw new Error('Primitive returned an unexpected selection')
  // This attests execution by the locally installed primitive. It is not a general logical proof checker.
  return { status: 'answered', value: await recordField(outcome, 'value'), outcome, request: requestAt }
}

export async function inputOf(request: Handle): Promise<Handle> {
  const read = await readComputation(request)
  if (read.status !== 'read' || read.record.kind !== 'request') throw new Error('Expected request')
  return recordField(request, 'input')
}

/** Explicit local introduction is a trusted host operation, not something granted by mentioning a peer CID. */
export async function introduce(h: Handle, source: string, content: string, role: string): Promise<{ scope: Handle; provider: string }> {
  const scopes = await scoped(h, key(h, 'scope'))
  if (scopes.length !== 1) throw new Error('Introduction requires exactly one scope identity')
  const scope = scopes[0]!
  const introduction = encodeComputation(h, {
    kind: 'intro', actor: peer(h), scope, subject: content, source, previous: tags.empty,
  })
  const provider = record(h, 'local-peer', {
    source, content, role: key(h, role),
    verification: introduction,
  })
  return { scope: await add(h, [[key(h, 'introduced'), provider]]), provider }
}

/** The provider introduced in this lexical scope, reached through the row that introduced it. */
export async function introduced(h: Handle, provider: string): Promise<Handle> {
  const found = (await scopedAt(h, key(h, 'introduced'))).find(at => at.at === provider)
  if (!found) throw new Error('Provider is not introduced in this scope')
  return found
}

/** Only providers explicitly introduced in this lexical scope may serve reads, even if other nodes are cached. */
export async function providerContent(h: Handle, provider: string): Promise<Handle> {
  return field(await introduced(h, provider), 'content')
}

export const occurrence = (h: Handle, parent: string, purpose: string) => make(h, [[parent, literals.text(h, purpose)]])
