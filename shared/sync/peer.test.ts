/** @vitest-environment node */
import { Peer } from './peer'
import { attach, literals, rows, tags, type Handle } from './graph'
import { field, record } from './graph-records'

const fresh = (name: string) => attach(undefined, tags.empty, name)
const allow = { accepts: async () => true }
function connect(a: Peer, b: Peer) {
  a.accept({ remote: b.id, readHandle: cid => b.readHandle(cid), submit: m => b.receive(a.id, m) })
  b.accept({ remote: a.id, readHandle: cid => a.readHandle(cid), submit: m => a.receive(b.id, m) })
}

test('retains a graph reply handle and answers after original delivery and worker finish', async () => {
  const ga = fresh('a'), gb = fresh('b')
  const answers: string[] = []
  let retained: string | undefined
  const a = new Peer(ga, async query => { answers.push(query.up[0]!.row[1]) })
  const b = new Peer(gb, async query => { retained = (await field(query, 'reply')).at })
  connect(a, b)
  const reply = await a.expose(ga, literals.text(ga, 'reply occurrence'), tags.unit, allow)
  const target = await b.expose(gb, literals.text(gb, 'request occurrence'), tags.unit, allow)
  const request = record(ga, 'query-context', { reply: reply.cid })
  await (await a.attach(target.cid))!.submit([request, tags.empty], ga)
  await b.idle()
  expect(retained).toBe(reply.cid)
  expect(answers).toEqual([])
  // Only a CID is retained. No promise or original caller stack supplies the destination.
  const restored = await b.attach(retained!)
  const result = literals.text(gb, 'answer later')
  await restored!.submit([tags.unit, result], gb)
  await a.idle()
  expect(answers).toEqual([result])
})

test('unknown handles drop and receiving policy denies writes even with a known descriptor', async () => {
  const ga = fresh('a'), gb = fresh('b'), calls: Handle[] = []
  const a = new Peer(ga, async () => {}), b = new Peer(gb, async q => { calls.push(q) })
  connect(a, b)
  expect(await a.attach(literals.text(ga, 'unknown'))).toBeUndefined()
  const socket = await b.expose(gb, literals.text(gb, 'restricted'), tags.unit, { accepts: async remote => remote === b.id })
  await (await a.attach(socket.cid))!.submit([tags.unit, tags.empty], ga)
  await b.idle()
  expect(calls).toEqual([])
  expect(await rows(gb)).toEqual([])
})

test('a suspended worker does not block another submission', async () => {
  const g = fresh('worker')
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  let started = 0
  const p = new Peer(g, async () => { started++; await pending })
  const h = await p.expose(g, literals.text(g, 'socket'), tags.unit, allow)
  await h.submit([tags.unit, tags.empty], g)
  await h.submit([tags.empty, tags.unit], g)
  expect(started).toBe(2)
  release()
  await p.idle()
})
