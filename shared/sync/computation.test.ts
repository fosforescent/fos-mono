/** @vitest-environment node */
import {
  add, attach, cd, draft, head, into, isInert, literals, make, persist, register, rows, tags,
  type Handle, type Link,
} from './graph'
import { PersistencePeer, memoryPersistence } from './demand-persistence'
import {
  computationKey, encodeComputation, inspectBranch, inspectOutcome, readComputation,
  type Answer, type Attempt, type Request, type Selection,
} from './computation'

const E = tags.empty
/** A record made in the same attachment, held before it is placed in a row. */
const at = (h: Handle, cid: string) => draft(h, cid)
const inspect = (h: Handle, expected: { request: string; scope: string }, outcome: string) =>
  inspectOutcome(at(h, outcome), { request: at(h, expected.request), scope: expected.scope })
const readAt = (h: Handle, cid: string) => readComputation(at(h, cid))

function setup(link?: Link) {
  const h = attach(link, E, 'contract-test')
  const text = (s: string) => literals.text(h, s)
  const scope = text('scope occurrence')
  const assumption = encodeComputation(h, {
    kind: 'assumption', identity: text('x binder'), scope, statement: text('x : A'),
    origin: text('peer A'), source: text('introduction occurrence'),
  })
  const a = encodeComputation(h, { kind: 'candidate', identity: text('candidate A'), value: text('same value'), evidence: text('path A') })
  const b = encodeComputation(h, { kind: 'candidate', identity: text('candidate B'), value: text('same value'), evidence: text('path B') })
  const query = encodeComputation(h, { kind: 'choice', candidates: [a, b], requirement: text('choose one') })
  const requestData: Request = {
    kind: 'request', identity: text('request occurrence'), scope, query, input: text('input'), assumptions: [assumption],
    requester: text('peer A'), recipient: text('peer B'), policy: text('evidence required'),
  }
  const request = encodeComputation(h, requestData)
  const attemptData: Attempt = { kind: 'attempt', identity: text('attempt occurrence'), request, provider: text('peer B'), handler: text('human handler') }
  const attempt = encodeComputation(h, attemptData)
  const selectionData: Selection = { kind: 'selection', attempt, candidate: a, evidence: text('decision evidence'), dependencies: [assumption] }
  const selection = encodeComputation(h, selectionData)
  const expected = { request, scope }
  return { h, text, scope, assumption, a, b, requestData, request, attemptData, attempt, selectionData, selection, expected }
}

test('all records use only inert pairs; order and duplicate set members carry no meaning', async () => {
  const { h, a, b, request, requestData, selection } = setup()
  const requirement = literals.text(h, 'one')
  expect(encodeComputation(h, { kind: 'choice', candidates: [a, b, a], requirement }))
    .toBe(encodeComputation(h, { kind: 'choice', candidates: [b, a], requirement }))
  const found = (await rows(at(h, request)))!
  expect(make(h, [...found].reverse())).toBe(request)
  for (const cid of [request, selection, a, b]) expect(isInert((await rows(at(h, cid)))!)).toBe(true)
  expect(await readAt(h, request)).toEqual({ status: 'read', record: requestData })
})

test('matching query text does not merge independent request occurrences', () => {
  const { h, text, request, requestData } = setup()
  expect(encodeComputation(h, requestData)).toBe(request)
  expect(encodeComputation(h, { ...requestData, identity: text('another occurrence') })).not.toBe(request)
})

test('a linked selection is still unchecked; introductions and candidate evidence retain provenance', async () => {
  const { h, expected, selection, assumption, a, b } = setup()
  expect(a).not.toBe(b)
  const result = await inspect(h, expected, selection)
  expect(result.status).toBe('unchecked')
  if (result.status !== 'unchecked') throw new Error('expected an envelope')
  expect(result.request.assumptions).toEqual([assumption])
  expect(result.assumptions[0]?.origin).toBe(result.request.requester)
  expect(result.candidate?.kind).toBe('candidate')
  expect(result.outcome.kind).toBe('selection')
})

test('several answers and several witnesses for the same value remain distinct', async () => {
  const { h, text, expected, attempt, assumption } = setup()
  const base: Answer = { kind: 'answer', attempt, value: text('first'), evidence: text('proof one'), dependencies: [assumption] }
  const answers = [base, { ...base, value: text('second') }, { ...base, evidence: text('proof two') }]
    .map(answer => encodeComputation(h, answer))
  expect(new Set(answers).size).toBe(3)
  for (const answer of answers) expect((await inspect(h, expected, answer)).status).toBe('unchecked')
})

test('a refusal names one attempt and supplies no answer or refutation', async () => {
  const { h, text, expected, attempt, attemptData, selectionData } = setup()
  const before = head(h)
  const refusal = encodeComputation(h, { kind: 'refusal', attempt, reason: text('declined') })
  const nextAttempt = encodeComputation(h, { ...attemptData, identity: text('other attempt'), handler: text('other handler') })
  const answer = encodeComputation(h, { ...selectionData, attempt: nextAttempt })
  const result = await inspect(h, expected, refusal)
  expect(result.status).toBe('unchecked')
  if (result.status === 'unchecked') expect(result.outcome).toEqual({ kind: 'refusal', attempt, reason: text('declined') })
  expect((await inspect(h, expected, answer)).status).toBe('unchecked')
  expect(head(h)).toBe(before) // Neither inspection commits an outcome or cancels other work.
})

test('rejects a different expected scope, request, or addressed provider', async () => {
  const { h, text, expected, selection, requestData, attemptData, selectionData } = setup()
  expect(await inspect(h, { ...expected, scope: text('other scope') }, selection)).toMatchObject({ status: 'invalid', reason: expect.stringMatching(/scope/) })
  const request = encodeComputation(h, { ...requestData, identity: text('other request') })
  expect(await inspect(h, { ...expected, request }, selection)).toMatchObject({ status: 'invalid', reason: expect.stringMatching(/another request/) })
  const attempt = encodeComputation(h, { ...attemptData, provider: text('peer C') })
  const forged = encodeComputation(h, { ...selectionData, attempt })
  expect(await inspect(h, expected, forged)).toMatchObject({ status: 'invalid', reason: expect.stringMatching(/addressed peer/) })
})

test('cached private assumptions cannot be cited without introduction in this request', async () => {
  const { h, text, expected, selectionData } = setup()
  const privateAssumption = encodeComputation(h, {
    kind: 'assumption', identity: text('private binder'), scope: text('sibling scope'), statement: text('private fact'),
    origin: text('peer B'), source: text('private introduction'),
  })
  const bad = encodeComputation(h, { ...selectionData, dependencies: [privateAssumption] })
  expect(await inspect(h, expected, bad)).toMatchObject({ status: 'invalid', reason: expect.stringMatching(/not introduced/) })
})

test('a request cannot introduce a sibling assumption or conflicting declarations of one binding', async () => {
  const s = setup()
  const { h, text, requestData, attemptData, selectionData, expected, assumption } = s
  const original = await readAt(h, assumption)
  if (original.status !== 'read' || original.record.kind !== 'assumption') throw new Error('expected assumption')
  for (const changed of [{ scope: text('other scope') }, { statement: text('x : B') }]) {
    const extra = encodeComputation(h, { ...original.record, ...changed })
    const request = encodeComputation(h, { ...requestData, assumptions: [assumption, extra] })
    const attempt = encodeComputation(h, { ...attemptData, request })
    const selection = encodeComputation(h, { ...selectionData, attempt })
    expect((await inspect(h, { ...expected, request }, selection)).status).toBe('invalid')
  }
})

test('selection requires membership in the exact offered candidate snapshot, including its evidence', async () => {
  const { h, text, expected, selectionData } = setup()
  const counterfeit = encodeComputation(h, { kind: 'candidate', identity: text('candidate A'), value: text('same value'), evidence: text('different path') })
  expect(await inspect(h, expected, encodeComputation(h, { ...selectionData, candidate: counterfeit })))
    .toMatchObject({ status: 'invalid', reason: expect.stringMatching(/not offered/) })
})

test('parallel branches may choose differently, but joining incompatible shared choices is rejected', async () => {
  const { h, scope, b, selection, selectionData } = setup()
  const other = encodeComputation(h, { ...selectionData, candidate: b })
  for (const selections of [[selection, selection], [other]]) {
    const branch = encodeComputation(h, { kind: 'branch', selections })
    expect((await inspectBranch(at(h, branch), scope)).status).toBe('unchecked')
  }
  const joined = encodeComputation(h, { kind: 'branch', selections: [selection, other] })
  expect(await inspectBranch(at(h, joined), scope)).toMatchObject({ status: 'invalid', reason: expect.stringMatching(/Conflicting selections/) })
})

test('independent choices combine without forcing equal selections', async () => {
  const { h, text, scope, b, selection, requestData, attemptData, selectionData } = setup()
  const request = encodeComputation(h, { ...requestData, identity: text('independent request') })
  const attempt = encodeComputation(h, { ...attemptData, request })
  const other = encodeComputation(h, { ...selectionData, attempt, candidate: b })
  const branch = encodeComputation(h, { kind: 'branch', selections: [selection, other] })
  expect((await inspectBranch(at(h, branch), scope)).status).toBe('unchecked')
})

test('malformed envelopes cannot hide ambiguous singleton fields or an executable extra row', async () => {
  const { h, text, request } = setup()
  const original = (await rows(at(h, request)))!
  for (const row of [[computationKey(h, 'scope'), text('other scope')], [text('unexpected'), text('rule')]] as [string, string][]) {
    expect((await readAt(h, make(h, [...original, row]))).status).toBe('invalid')
  }
  expect((await readAt(h, make(h, original.filter(([l]) => l !== computationKey(h, 'scope'))))).status).toBe('invalid')
})

test('missing evidence stays pending; a CID without its witness is not accepted', async () => {
  const s = setup()
  const missing = literals.text(attach(undefined, E, 'unavailable'), 'not present here')
  const answer = encodeComputation(s.h, { ...s.selectionData, evidence: missing })
  expect(await inspect(s.h, s.expected, answer)).toEqual({ status: 'pending', missing: [missing] })
  const evidence = into(at(s.h, answer), [computationKey(s.h, 'evidence'), missing], 1)
  expect(await readComputation(evidence)).toEqual({ status: 'pending', missing: [missing] })
})

test('request, assumptions, selection and evidence can be inspected after persistence and fresh attachment', async () => {
  const store = await PersistencePeer.open(memoryPersistence())
  const { h, expected, selection } = setup(store.link)
  const registered = await register(h, E, 'persist', store.link)
  const row: [string, string] = [expected.request, selection]
  const root = await add(registered, [row])
  await persist(root)
  const fresh = attach(store.link, head(root), 'reader')
  await store.grant(fresh.context.peer, head(root))
  await rows(fresh)
  const found = await inspectOutcome(into(fresh, row, 1), { request: into(fresh, row, 0), scope: expected.scope })
  expect(found).toEqual(await inspect(h, expected, selection))
})

test('persisted bytes must match the advertised content address', async () => {
  const persistence = memoryPersistence()
  const store = await PersistencePeer.open(persistence)
  const { h, text, request } = setup(store.link)
  const root = await add(await register(h, E, 'persist', store.link), [[text('request'), request]])
  await persist(root)
  await persistence.put({ [request]: { children: [] } })
  const fresh = attach(store.link, head(root), 'reader')
  await store.grant(fresh.context.peer, head(root))
  const [found] = await cd(fresh, literals.text(fresh, 'request'))
  expect(await readComputation(found as Handle)).toMatchObject({ status: 'invalid', reason: expect.stringMatching(/CID/) })
})
