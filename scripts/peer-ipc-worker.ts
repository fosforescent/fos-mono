/** Test fixture: each process owns its own graph, interpreter handle, cache and signing key. */
import { generateKeyPairSync, createPublicKey, randomUUID, sign } from 'node:crypto'
import { add, attach, into, literals, make, persist, rows, tags, type Handle } from '../shared/sync/graph'
import { open } from '../shared/sync/structural'
import { key } from '../shared/sync/graph-records'
import { PersistencePeer, memoryPersistence } from '../shared/sync/demand-persistence'
import { inputOf, install, invoke } from '../shared/sync/invocation'
import { SignedPeer, type SignedPacket } from '../shared/sync/signed-peer'

const role = process.argv[2]!
const keys = generateKeyPairSync('ed25519'), session = randomUUID()
const cache = memoryPersistence()
let link: SignedPeer, store: PersistencePeer, h: Handle, calls = 0, sent = 0, privateAnswer = false
let responseFault = ''
const pending = new Map<string, { resolve: (p: SignedPacket) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()
const send = (m: unknown) => process.send!(m)
async function start() {
  // The remote peer is asked for a node this process's store lacks, once a read of it is granted here.
  store = await PersistencePeer.open(cache, { remote: cid => link ? link.fetch(cid) : Promise.resolve(undefined) })
  h = await open(store.link, tags.empty, role)
  h = await add(h, [[key(h, 'scope'), literals.text(h, `${role}/scope`)]])
  const secret = literals.text(h, `${role}: do not disclose this content`)
  const input = make(h, [[tags.number, secret]])
  // Capabilities of the fixture's own: tags, each `{ (name, ∅) }`.
  const cap = make(h, [[literals.text(h, 'inspect'), tags.unit]])
  const otherCap = make(h, [[literals.text(h, 'other'), tags.unit]])
  await persist(h)
  send({ kind: 'ready', role, session, publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }), secret, input, cap, otherCap })
  process.on('message', async (m: any) => {
    if (m.kind === 'wireResult') {
      const p = pending.get(m.id)
      if (p) { clearTimeout(p.timer); pending.delete(m.id); m.error ? p.reject(new Error(m.error)) : p.resolve(m.packet) }
      return
    }
    if (m.kind === 'deliver') {
      try {
        let packet = await link.receive(m.packet)
        if (responseFault) {
          const envelope = JSON.parse(packet.body)
          if (responseFault === 'content') envelope.payload.rows = []
          if (responseFault === 'request') envelope.requestHash = 'wrong request'
          if (responseFault === 'session') envelope.session = 'old session'
          responseFault = ''
          const body = JSON.stringify(envelope)
          packet = { body, signature: sign(null, Buffer.from(body), keys.privateKey).toString('base64') }
        }
        send({ kind: 'delivered', id: m.id, packet })
      }
      catch (e) { send({ kind: 'delivered', id: m.id, error: String(e) }) }
      return
    }
    if (m.kind !== 'command') return
    try {
      let result: unknown
      if (m.command === 'connect') {
        link = new SignedPeer({ handle: () => h, store, ...keys, remoteKey: createPublicKey(m.remote.publicKey), session,
          remoteSession: m.remote.session, exchange: packet => new Promise((resolve, reject) => {
            const id = randomUUID(); sent++
            const timer = setTimeout(() => { pending.delete(id); reject(new Error('IPC timeout; outcome may be uncertain')) }, 10000)
            pending.set(id, { resolve, reject, timer }); send({ kind: 'wire', id, packet })
          }) })
        await link.disclose(input)
        if (role === 'provider') {
          h = await install(h, cap, 'remote-inspect', async request => {
            calls++
            if (privateAnswer) return { value: secret, evidence: secret }
            const inputRows = await rows(await inputOf(request))
            if (!inputRows?.length) return { refusal: literals.text(request, 'Input unavailable') }
            const value = make(request, [[tags.number, tags.string]])
            const evidence = make(request, [[tags.read, tags.apply]])
            await persist(request)
            await link.disclose(value, evidence)
            return { value, evidence }
          })
          link.allow(cap)
        } else h = await install(h, cap, 'remote-proxy', link.primitive(cap))
        result = true
      } else if (m.command === 'run') {
        const r = await invoke(h, cap, input, literals.text(h, randomUUID()))
        result = { status: r.status, ...(r.status === 'answered' ? { cid: r.value.at, rows: await rows(r.value), evidence: r.outcome.at } : {}) }
      } else if (m.command === 'read') {
        // A CID named in this process's own graph, then read through that row: knowing it is not being given it.
        const probe = attach(store.link, tags.empty, role), wanted = key(probe, 'wanted')
        const named = await add(probe, [[wanted, m.cid]]).catch(() => undefined)
        result = named ? await rows(into(named, [wanted, m.cid], 1)).catch(() => undefined) ?? null : null
      }
      else if (m.command === 'privateAnswer') { privateAnswer = true; result = true }
      else if (m.command === 'fault') { responseFault = m.fault; result = true }
      else if (m.command === 'resign') result = { body: m.body, signature: sign(null, Buffer.from(m.body), keys.privateKey).toString('base64') }
      else if (m.command === 'callOn') result = (await link.request({ kind: 'call', capability: cap, input: m.cid })).answer
      else if (m.command === 'fetch') result = await link.fetch(m.cid) ?? null
      else if (m.command === 'cached') result = await cache.rows(m.cid) ?? null
      else if (m.command === 'revoke') { await link.withhold(m.cid); result = true }
      else if (m.command === 'unauthorized') result = (await link.request({ kind: 'call', capability: otherCap, input })).answer
      else if (m.command === 'stats') result = { calls, sent }
      else throw new Error('Unknown command')
      send({ kind: 'result', id: m.id, result })
    } catch (e) { send({ kind: 'result', id: m.id, error: String(e) }) }
  })
}
start().catch(e => { process.stderr.write(String(e)); process.exit(1) })
