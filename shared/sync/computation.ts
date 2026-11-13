/**
 * The first computation contract. Records are inert graph nodes, never node-data or executable opcodes.
 * Reading/checking this envelope does not prove its claims, authenticate peers, or authorize an effect.
 * Import directly while the legacy sync barrel is being migrated.
 */
import type { FosPathElem } from '../types'
import { isCurrentCid, verifyCid } from '../dag-implementation/cid'
import { into, literals, make, rows, tags, type Handle } from './graph'

type Cid = string
export type Assumption = {
  kind: 'assumption'; identity: Cid; scope: Cid; statement: Cid; origin: Cid; source: Cid
}
export type Request = {
  kind: 'request'; identity: Cid; scope: Cid; query: Cid; input: Cid; assumptions: Cid[]
  requester: Cid; recipient: Cid; policy: Cid
}
export type Attempt = { kind: 'attempt'; identity: Cid; request: Cid; provider: Cid; handler: Cid }
export type Candidate = { kind: 'candidate'; identity: Cid; value: Cid; evidence: Cid }
export type Choice = { kind: 'choice'; candidates: Cid[]; requirement: Cid }
export type Answer = { kind: 'answer'; attempt: Cid; value: Cid; evidence: Cid; dependencies: Cid[] }
export type Selection = { kind: 'selection'; attempt: Cid; candidate: Cid; evidence: Cid; dependencies: Cid[] }
export type Refusal = { kind: 'refusal'; attempt: Cid; reason: Cid }
export type Branch = { kind: 'branch'; selections: Cid[] }
export type Introduction = { kind: 'intro'; actor: Cid; scope: Cid; subject: Cid; source: Cid; previous: Cid }
export type Outcome = Answer | Selection | Refusal
export type ComputationRecord = Assumption | Request | Attempt | Candidate | Choice | Branch | Introduction | Outcome
type Kind = ComputationRecord['kind']

const fields = {
  assumption: ['identity', 'scope', 'statement', 'origin', 'source'],
  request: ['identity', 'scope', 'query', 'input', 'assumptions', 'requester', 'recipient', 'policy'],
  attempt: ['identity', 'request', 'provider', 'handler'],
  candidate: ['identity', 'value', 'evidence'],
  choice: ['candidates', 'requirement'],
  answer: ['attempt', 'value', 'evidence', 'dependencies'],
  selection: ['attempt', 'candidate', 'evidence', 'dependencies'],
  refusal: ['attempt', 'reason'],
  branch: ['selections'],
  intro: ['actor', 'scope', 'subject', 'source', 'previous'],
} as const
const setFields = new Set(['assumptions', 'candidates', 'dependencies', 'selections'])
const E = tags.empty
const U = tags.unit

/** Vocabulary identities are graph literals; comparing their CIDs does not inspect display names. */
const vocabularies = new WeakMap<Handle['context'], Map<string, Cid>>()
export function computationKey(h: Handle, name: string): Cid {
  let vocabulary = vocabularies.get(h.context)
  if (!vocabulary) { vocabulary = new Map(); vocabularies.set(h.context, vocabulary) }
  let cid = vocabulary.get(name)
  if (!cid) { cid = literals.text(h, `fos/computation/1/${name}`); vocabulary.set(name, cid) }
  return cid
}
const kindKey = (h: Handle, kind: Kind) => computationKey(h, `record/${kind}`)

/** Explicit occurrence identities are supplied by the caller; equal queries alone do not identify an occurrence. */
export function encodeComputation(h: Handle, record: ComputationRecord): Cid {
  const required = fields[record.kind]
  if (!required) throw new Error('Unknown computation record')
  if (Object.keys(record).some(k => k !== 'kind' && !(required as readonly string[]).includes(k))) {
    throw new Error('Unexpected computation field')
  }
  const data = record as unknown as Record<string, unknown>
  const encoded: FosPathElem[] = [[kindKey(h, record.kind), U]]
  for (const field of required) {
    const value = data[field]
    if (setFields.has(field)) {
      if (!Array.isArray(value) || !value.every(isCurrentCid)) throw new Error(`Invalid ${field}`)
      encoded.push([computationKey(h, field), make(h, value.map(cid => [cid, U]))])
    } else {
      if (typeof value !== 'string' || !isCurrentCid(value)) throw new Error(`Invalid ${field}`)
      encoded.push([computationKey(h, field), value])
    }
  }
  return make(h, encoded)
}

export type Unavailable = { status: 'pending'; missing: Cid[] } | { status: 'invalid'; reason: string }
export type RecordRead = { status: 'read'; record: ComputationRecord } | Unavailable
class Missing extends Error { constructor(readonly cid: Cid) { super(`Missing ${cid}`) } }

async function checkedRows(h: Handle): Promise<FosPathElem[]> {
  if (!isCurrentCid(h.at)) throw new Error('Invalid or incompatible CID')
  const found = await rows(h)
  if (!found) throw new Missing(h.at)
  if (!found.every(row => Array.isArray(row) && row.length === 2 && row.every(isCurrentCid)) ||
      !verifyCid(h.at, { children: found })) throw new Error('Content does not match its CID')
  return found
}

/** A handle at the single value of a record field, reached through its row. */
async function fieldOf(h: Handle, name: string): Promise<Handle> {
  const k = computationKey(h, name)
  const values = (await checkedRows(h)).filter(([l]) => l === k)
  if (values.length !== 1) throw new Error(`Expected one ${name}`)
  return into(h, values[0] as FosPathElem, 1)
}

const unavailable = (error: unknown): Unavailable => error instanceof Missing
  ? { status: 'pending', missing: [error.cid] }
  : { status: 'invalid', reason: error instanceof Error ? error.message : String(error) }

async function decode(h: Handle): Promise<ComputationRecord> {
  const found = await checkedRows(h)
  const kinds = (Object.keys(fields) as Kind[]).filter(kind => found.some(([l, r]) => l === kindKey(h, kind) && r === U))
  if (kinds.length !== 1) throw new Error('Expected one computation record tag')
  const kind = kinds[0]!
  const required = fields[kind]
  if (found.length !== required.length + 1) throw new Error('Unexpected or repeated computation field')
  const record: Record<string, unknown> = { kind }
  for (const field of required) {
    const values = found.filter(([l]) => l === computationKey(h, field)).map(([, r]) => r)
    if (values.length !== 1) throw new Error(`Expected one ${field}`)
    const value = values[0]!
    if (setFields.has(field)) {
      const entries = await checkedRows(into(h, [computationKey(h, field), value], 1))
      if (entries.some(([, r]) => r !== U)) throw new Error(`Expected an unordered set for ${field}`)
      record[field] = [...new Set(entries.map(([l]) => l))].sort()
    } else record[field] = value
  }
  return record as ComputationRecord
}

/** The record a handle is at. Missing records remain pending. Scalar referents are opaque until a checker needs them. */
export async function readComputation(h: Handle): Promise<RecordRead> {
  try { return { status: 'read', record: await decode(h) } } catch (error) { return unavailable(error) }
}

/** A handle at a record's field value, through its row: how a caller moves from a record to what it names. */
export const recordField = (h: Handle, name: string) => fieldOf(h, name)

/** Handles at the members of a record's set field, each through its row. */
export async function recordMembers(h: Handle, name: string): Promise<Handle[]> {
  const set = await fieldOf(h, name)
  return (await checkedRows(set)).map(row => into(set, row, 0))
}

async function expect<K extends Kind>(h: Handle, kind: K): Promise<Extract<ComputationRecord, { kind: K }>> {
  const record = await decode(h)
  if (record.kind !== kind) throw new Error(`Expected ${kind}`)
  return record as Extract<ComputationRecord, { kind: K }>
}

export type InspectedOutcome = {
  /** Envelope checks passed; this is NOT an accepted proof, signature, selection, or refusal. */
  status: 'unchecked'
  request: Request
  attempt: Attempt
  outcome: Outcome
  assumptions: Assumption[]
  choice?: Choice
  candidate?: Candidate
}

/**
 * Check a direct response against the caller's expected request and scope identity, not values claimed by the
 * response. Introductions belong to this exact scope; importing an outer premise needs a new introduction with
 * provenance. Scope IDs name occurrences, not authority. The later acceptance checker must verify evidence,
 * its actual free assumptions, policy, and the provider/handler's authority before committing any outcome.
 * The outcome and the request are read where the caller reached them.
 */
export async function inspectOutcome(
  outcomeAt: Handle, expected: { request: Handle; scope: Cid },
): Promise<InspectedOutcome | Unavailable> {
  try {
    const request = await expect(expected.request, 'request')
    if (request.scope !== expected.scope) throw new Error('Request belongs to another scope')
    const assumptions: Assumption[] = []
    const identities = new Set<Cid>()
    for (const at of await recordMembers(expected.request, 'assumptions')) {
      const assumption = await expect(at, 'assumption')
      if (assumption.scope !== expected.scope) throw new Error('Assumption belongs to another scope')
      if (identities.has(assumption.identity)) throw new Error('Conflicting introductions of one binding')
      identities.add(assumption.identity)
      assumptions.push(assumption)
    }
    const decoded = await decode(outcomeAt)
    if (decoded.kind !== 'answer' && decoded.kind !== 'selection' && decoded.kind !== 'refusal') {
      throw new Error('Expected an outcome')
    }
    const outcome = decoded
    const attempt = await expect(await fieldOf(outcomeAt, 'attempt'), 'attempt')
    if (attempt.request !== expected.request.at) throw new Error('Outcome belongs to another request')
    if (attempt.provider !== request.recipient) throw new Error('Provider is not the addressed peer')
    const result: InspectedOutcome = { status: 'unchecked', request, attempt, outcome, assumptions }
    if (outcome.kind === 'refusal') return result
    if (outcome.dependencies.some(cid => !request.assumptions.includes(cid))) {
      throw new Error('Outcome cites an assumption not introduced by the request')
    }
    // Knowing these CIDs alone is not evidence. Require the offered witness to be available for a later checker.
    await checkedRows(await fieldOf(outcomeAt, 'evidence'))
    if (outcome.kind === 'selection') {
      const choiceAt = await fieldOf(expected.request, 'query')
      const choice = await expect(choiceAt, 'choice')
      if (!choice.candidates.includes(outcome.candidate)) throw new Error('Selected candidate was not offered')
      const candidateAt = (await recordMembers(choiceAt, 'candidates')).find(at => at.at === outcome.candidate) as Handle
      const candidate = await expect(candidateAt, 'candidate')
      await checkedRows(await fieldOf(candidateAt, 'evidence'))
      return { ...result, choice, candidate }
    }
    return result
  } catch (error) { return unavailable(error) }
}

/** Alternative branches may choose differently; within one branch a request occurrence has one selection. */
export async function inspectBranch(
  branchAt: Handle, scope: Cid,
): Promise<{ status: 'unchecked'; selections: InspectedOutcome[] } | Unavailable> {
  try {
    await expect(branchAt, 'branch')
    const choices = new Map<Cid, { request: Cid; candidate: Cid }>()
    const selections: InspectedOutcome[] = []
    for (const at of await recordMembers(branchAt, 'selections')) {
      const selection = await expect(at, 'selection')
      const attemptAt = await fieldOf(at, 'attempt')
      const attempt = await expect(attemptAt, 'attempt')
      const checked = await inspectOutcome(at, { request: await fieldOf(attemptAt, 'request'), scope })
      if (checked.status !== 'unchecked') return checked
      const previous = choices.get(checked.request.identity)
      if (previous && (previous.request !== attempt.request || previous.candidate !== selection.candidate)) {
        throw new Error('Conflicting selections for one request occurrence')
      }
      choices.set(checked.request.identity, { request: attempt.request, candidate: selection.candidate })
      selections.push(checked)
    }
    return { status: 'unchecked', selections }
  } catch (error) { return unavailable(error) }
}
