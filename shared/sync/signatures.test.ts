import { generateKeyPairSync, sign, verify, createPublicKey, type KeyObject } from 'node:crypto'
import { createReplica, put, content, headCid, resolveScope, addTask } from './index'
import { checkChain, keyIdentity, keyNode, keyOf, signaturesOf, signNode, type SignatureCheck, type Signer } from './signatures'
import type { FosStore } from '../dag-implementation/store'

const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex')
/** A device's key pair: its key node in `store`, and its signing primitive (the private key stays here). */
function device(store: FosStore): Signer & { privateKey: KeyObject } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64')
  return { privateKey, key: keyNode(store, raw), sign: payload => sign(null, Buffer.from(payload), privateKey).toString('base64') }
}
const check: SignatureCheck = (payload, signature, publicKey) =>
  verify(null, Buffer.from(payload), createPublicKey({ key: Buffer.concat([SPKI_ED25519, Buffer.from(publicKey, 'base64')]), format: 'der', type: 'spki' }), Buffer.from(signature, 'base64'))

test('a key is content: the same public key is the same node, and a node reads back what it holds', () => {
  const store = createReplica('a').store, other = createReplica('b').store
  const k = keyNode(store, 'AAAA')
  expect(keyNode(store, 'AAAA')).toBe(k)
  expect(keyNode(other, 'AAAA')).toBe(k)
  expect(keyOf(store, k)).toEqual({ publicKey: 'AAAA', algorithm: 'ed25519' })
  expect(keyOf(store, put(store, { data: {}, children: [] }))).toBeNull()
})

test('signatures chain: each covers the node and the signatures before it; any change or reorder breaks the chain', async () => {
  const r = addTask(createReplica('e'), [], 'A message', 1, 'm'), store = r.store
  const e = device(store), d = device(store)
  const message = resolveScope(store, headCid(r), ['m'])!
  const once = await signNode(store, message, e)
  const twice = await signNode(store, once, d)
  const trusted = (key: string) => key === keyIdentity(store, e.key)
  expect(checkChain(store, twice, trusted, check)).toEqual({ valid: true, signers: [e.key, d.key] })
  // D's signature covers E's: dropping E's breaks D's
  const node = content(store, twice)
  const withoutFirst = put(store, { ...node, children: node.children.filter(edge => edge[0] !== e.key) })
  expect(checkChain(store, withoutFirst, key => key === keyIdentity(store, d.key), check)).toMatchObject({ valid: false, problem: /does not match/ })
  // the content is covered too
  const changed = put(store, { ...node, data: { ...node.data, updated: { time: 99 } } })
  expect(checkChain(store, changed, trusted, check)).toMatchObject({ valid: false })
  expect(signaturesOf(store, twice).map(s => s.key)).toEqual([e.key, d.key])
})

test('the first signer must be trusted here, directly or by a key certified by a trusted one', async () => {
  const r = addTask(createReplica('a'), [], 'Hello', 1, 'm'), store = r.store
  const server = device(store), alice = device(store)
  const message = await signNode(store, resolveScope(store, headCid(r), ['m'])!, alice)
  const trustsServer = (key: string) => key === keyIdentity(store, server.key)
  expect(checkChain(store, message, trustsServer, check)).toMatchObject({ valid: false, problem: /not trusted/ })
  // the server certifies alice's key: a signature row on her key node
  const certified = await signNode(store, alice.key, server)
  const fromCertified = await signNode(store, resolveScope(store, headCid(r), ['m'])!, { key: certified, sign: alice.sign })
  expect(checkChain(store, fromCertified, trustsServer, check)).toMatchObject({ valid: true })
  // a certificate from an untrusted key does not help
  const stranger = device(store), selfMade = await signNode(store, alice.key, stranger)
  const fromSelfMade = await signNode(store, resolveScope(store, headCid(r), ['m'])!, { key: selfMade, sign: alice.sign })
  expect(checkChain(store, fromSelfMade, trustsServer, check)).toMatchObject({ valid: false })
  expect(checkChain(store, resolveScope(store, headCid(r), ['m'])!, trustsServer, check)).toMatchObject({ valid: false, problem: /not signed/ })
})
