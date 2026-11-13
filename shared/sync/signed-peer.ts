/** Node IPC bootstrap adapter. Private keys and transport stay native; graph access uses only handles. */
import { createHash, randomUUID, sign, verify, type KeyObject } from 'node:crypto'
import { isCurrentCid, verifyCid } from '../dag-implementation/cid'
import { literals, make, primitive, type Handle } from './graph'
import { record } from './graph-records'
import { invoke, type Primitive } from './invocation'
import { readComputation } from './computation'
import type { PersistencePeer } from './demand-persistence'
import type { FosPathElem } from '../types'

export type SignedPacket = { body: string; signature: string }
type Request = { kind: 'read'; cid: string } | { kind: 'call'; capability: string; input: string }
type Reply = { status: 'denied' | 'missing' | 'waiting' }
  | { status: 'node'; cid: string; rows: FosPathElem[] }
  | { status: 'answer'; value: string; evidence: string }
type Envelope = {
  protocol: 'fos-peer/1'; from: string; to: string; session: string; destinationSession: string
  id: string; direction: 'request' | 'response'; requestHash?: string; payload: Request | Reply
}
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export const publicIdentity = (key: KeyObject) => digest(key.export({ type: 'spki', format: 'der' }).toString('base64'))
const LIMIT = 1024 * 1024

/** One pinned, authenticated peer connection. Disclosures are grants of exact CIDs to the remote peer, rows in the
 * local persistence peer's graph; the remote's reads name one CID, so a grant reaches nothing below it.
 * Local native handlers are trusted. This boundary protects the other process, not against hostile native code
 * inside this process. Sessions and the bounded call ledger are ephemeral; reconnect never resumes old effects.
 */
export class SignedPeer {
  private capabilities = new Set<string>()
  private calls = new Map<string, { body: string; result: Promise<Reply> }>()
  readonly identity: string
  readonly remoteIdentity: string
  constructor(private options: {
    handle: () => Handle; store: PersistencePeer; privateKey: KeyObject; publicKey: KeyObject; remoteKey: KeyObject
    session: string; remoteSession: string; exchange: (packet: SignedPacket) => Promise<SignedPacket>
  }) {
    if ([options.privateKey, options.publicKey, options.remoteKey].some(k => k.asymmetricKeyType !== 'ed25519')) {
      throw new Error('Peer signing requires Ed25519 keys')
    }
    if (![options.session, options.remoteSession].every(s => typeof s === 'string' && s.length > 0 && s.length <= 128)) {
      throw new Error('Invalid peer session')
    }
    this.identity = publicIdentity(options.publicKey)
    this.remoteIdentity = publicIdentity(options.remoteKey)
  }
  /** The remote peer as a requester of the local persistence peer. */
  private get remote() { return primitive(this.options.handle(), `remote/${this.remoteIdentity}`) }
  private disclosed(cid: string) { return this.options.store.granted(this.remote, cid) }
  async disclose(...cids: string[]) {
    if (!cids.every(isCurrentCid)) throw new Error('Invalid disclosure CID')
    for (const cid of cids) await this.options.store.grant(this.remote, cid)
  }
  async withhold(...cids: string[]) { for (const cid of cids) await this.options.store.revoke(this.remote, cid) }
  allow(capability: string) {
    if (!isCurrentCid(capability)) throw new Error('Invalid capability CID')
    this.capabilities.add(capability)
  }
  deny(capability: string) { this.capabilities.delete(capability) }
  private pack(direction: Envelope['direction'], id: string, payload: Envelope['payload'], requestHash?: string): SignedPacket {
    const body = JSON.stringify({ protocol: 'fos-peer/1', from: this.identity, to: this.remoteIdentity,
      session: this.options.session, destinationSession: this.options.remoteSession, id, direction,
      ...(requestHash ? { requestHash } : {}), payload } satisfies Envelope)
    if (Buffer.byteLength(body) > LIMIT) throw new Error('Peer message too large')
    return { body, signature: sign(null, Buffer.from(body), this.options.privateKey).toString('base64') }
  }
  private unpack(packet: SignedPacket, direction: Envelope['direction']): Envelope {
    if (!packet || typeof packet.body !== 'string' || Buffer.byteLength(packet.body) > LIMIT
      || typeof packet.signature !== 'string' || packet.signature.length > 256
      || !verify(null, Buffer.from(packet.body), this.options.remoteKey, Buffer.from(packet.signature, 'base64'))) {
      throw new Error('Invalid peer signature')
    }
    const e = JSON.parse(packet.body) as Envelope
    if (e.protocol !== 'fos-peer/1' || e.from !== this.remoteIdentity || e.to !== this.identity
      || e.session !== this.options.remoteSession || e.destinationSession !== this.options.session
      || e.direction !== direction || typeof e.id !== 'string' || !e.id.length || e.id.length > 128
      || !e.payload || typeof e.payload !== 'object') throw new Error('Invalid peer envelope')
    return e
  }
  async receive(packet: SignedPacket): Promise<SignedPacket> {
    const e = this.unpack(packet, 'request'), q = e.payload as Request
    let answer: Reply
    if (q.kind === 'read' && isCurrentCid(q.cid)) {
      if (!await this.disclosed(q.cid)) answer = { status: 'denied' }
      else {
        const found = await this.options.store.link.read(this.remote, [q.cid]).catch(() => { throw new Error('Peer node unavailable') })
        if (!await this.disclosed(q.cid)) answer = { status: 'denied' }
        else if (!found) answer = { status: 'missing' }
        else {
          if (!verifyCid(q.cid, { children: found })) throw new Error('Local node failed CID verification')
          answer = { status: 'node', cid: q.cid, rows: found }
        }
      }
    } else if (q.kind === 'call' && isCurrentCid(q.capability) && isCurrentCid(q.input)) {
      if (!this.capabilities.has(q.capability)) answer = { status: 'denied' }
      else {
        const old = this.calls.get(e.id)
        if (old && old.body !== packet.body) throw new Error('Call identity reused with changed request')
        if (!old) {
          if (this.calls.size >= 1024) throw new Error('Peer session call limit reached')
          // Insert before executing; an exception remains uncertain and is never automatically retried.
          const result = Promise.resolve().then(async (): Promise<Reply> => {
            // Require the caller to supply this input, not merely guess the address of our private content.
            // This grants no authority to input references: native services must validate dependent accesses.
            const inputRows = await this.fetch(q.input)
            if (!inputRows || !this.capabilities.has(q.capability)) return { status: 'denied' }
            const h = this.options.handle()
            if (make(h, inputRows) !== q.input) throw new Error('Invalid admitted input')
            const identity = literals.text(h, `${this.remoteIdentity}/${e.session}/${e.id}`)
            const result = await invoke(h, q.capability, q.input, identity)
            if (result.status !== 'answered') return { status: result.status === 'waiting' ? 'waiting' : 'denied' }
            const read = await readComputation(result.outcome)
            if (read.status !== 'read' || read.record.kind !== 'answer') throw new Error('Invalid local answer')
            const { value, evidence } = read.record
            return { status: 'answer', value, evidence }
          }).catch(() => { throw new Error('Peer call outcome uncertain') })
          this.calls.set(e.id, { body: packet.body, result })
        }
        answer = await this.calls.get(e.id)!.result
        // Recheck disclosure on replay too. Private proof trees never travel with an answer implicitly.
        if (!this.capabilities.has(q.capability) || (answer.status === 'answer'
          && (!await this.disclosed(answer.value) || !await this.disclosed(answer.evidence)))) answer = { status: 'denied' }
      }
    } else throw new Error('Invalid peer request')
    return this.pack('response', e.id, answer, digest(packet.body))
  }
  async request(payload: Request): Promise<{ answer: Reply; receipt: SignedPacket }> {
    const request = this.pack('request', randomUUID(), payload)
    const receipt = await this.options.exchange(request), e = this.unpack(receipt, 'response')
    if (e.id !== JSON.parse(request.body).id || e.requestHash !== digest(request.body)) throw new Error('Response does not match request')
    return { answer: e.payload as Reply, receipt }
  }
  async fetch(cid: string): Promise<FosPathElem[] | undefined> {
    const { answer } = await this.request({ kind: 'read', cid })
    if (answer.status === 'denied' || answer.status === 'missing') return undefined
    if (answer.status !== 'node' || answer.cid !== cid || !Array.isArray(answer.rows)
      || answer.rows.length > 4096 || !answer.rows.every(r => Array.isArray(r) && r.length === 2 && r.every(isCurrentCid))
      || !verifyCid(cid, { children: answer.rows })) throw new Error('Peer node failed CID verification')
    return answer.rows
  }
  /** Install this with install/host.offer like any other primitive. It attests a remote answer, not its logic. */
  primitive(capability: string): Primitive {
    return async request => {
      const read = await readComputation(request)
      if (read.status !== 'read' || read.record.kind !== 'request') throw new Error('Expected graph request')
      const { answer, receipt } = await this.request({ kind: 'call', capability, input: read.record.input })
      if (answer.status === 'waiting') return { waiting: [capability] }
      if (answer.status === 'denied') return { refusal: literals.text(request, 'Remote peer refused') }
      if (answer.status !== 'answer' || !isCurrentCid(answer.value) || !isCurrentCid(answer.evidence)) throw new Error('Invalid peer answer')
      return { value: answer.value, evidence: record(request, 'signed-peer-answer', {
        provider: literals.text(request, this.remoteIdentity), remoteEvidence: answer.evidence,
        signedBody: literals.text(request, receipt.body), signature: literals.text(request, receipt.signature),
      }) }
    }
  }
}
