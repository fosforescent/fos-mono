/**
 * Local peer host. Each sub-peer has its own attachment, its own ref, and an inbox and outbox: chains of entries in
 * its own head. The host routes a call to an offer and journals it in its own graph; every message is delivered by
 * being added to the recipient's inbox, and the recipient reads it there. Nodes pass between attachments only through
 * the persistence peer, by grants: the caller gives the host its call, the host gives the recipient the message, and
 * the recipient gives the host and the caller its response. Only native implementations live in memory.
 */
import type { FosPathElem } from '../types'
import {
  add, cd, draft, head, held, into, literals, make, peer, persist, primitive, register, replace, root, rows, scoped, scopedAt, set, tags,
  under, type Handle,
} from './graph'
import { open } from './structural'
import { field, hasType, key, record } from './graph-records'
import { encodeComputation, inspectOutcome, readComputation, recordField } from './computation'
import { install, invokeLocal, occurrence, routingCapability, type Invocation, type InvocationRouter, type Primitive } from './invocation'
import type { PersistencePeer } from './demand-persistence'

const E = tags.empty
const U = tags.unit
type Offer = { id: string; capability: string; provider: string; handler: string; name: string }
export type RoutingOption = { capability: string; name: string; selected?: string; offers: { id: string; name: string; provider: string }[] }

/** Adds `message` as the newest entry of the chain under `box` at the root of `h`'s attachment; answers a handle at it there. */
async function append(h: Handle, box: string, message: string): Promise<Handle> {
  const r = root(h), k = key(r, box)
  const previous = (await under(r, k))?.[0]
  const entry = make(r, [[key(r, 'previous'), previous ?? E], [key(r, 'message'), message]])
  const written = previous === undefined ? await add(r, [[k, entry]]) : await replace(r, new Map([[`${k} ${previous}`, [k, entry]]]))
  return into(into(written, [k, entry], 1), [key(r, 'message'), message], 1)
}

/** How many entries the chain under `box` at the root of `h`'s attachment holds. */
async function count(h: Handle, box: string): Promise<number> {
  let n = 0
  for (let at = (await cd(root(h), key(h, box)))[0]; at && at.at !== E; at = (await cd(at, key(at, 'previous')))[0]) { await rows(at); n++ }
  return n
}

/** Makes in `to` the node `cid` made in `from`, and every node its rows name: a node handed over along with an instruction. */
function adopt(from: Handle, to: Handle, cid: string): string {
  const found = held(draft(from, cid))
  if (!found) throw new Error('Only a node the host holds can be handed to a peer')
  return make(to, found.map(([l, r]): FosPathElem => [adopt(from, to, l), adopt(from, to, r)]))
}

/** A peer's scope identity, which the peer and its host both build from the peer's node. */
const scopeOf = (h: Handle, id: string) => record(h, 'peer-scope-identity', { peer: id })
/** An offer and its introduction, as the offering peer and its host both build them. */
function offerRecords(h: Handle, capability: string, provider: string, handlerName: string) {
  const offer = record(h, 'capability-offer', { capability, provider, handler: primitive(h, handlerName, capability), name: literals.text(h, handlerName) })
  const intro = encodeComputation(h, { kind: 'intro', actor: provider, scope: scopeOf(h, provider), subject: offer,
    source: key(h, 'host/register-offer'), previous: E })
  return { offer, intro }
}

/** One local sub-peer: its attachment and the ref its head is saved under. Writes to its mailboxes go one at a time. */
class LocalPeer {
  private queue: Promise<unknown> = Promise.resolve()
  constructor(readonly name: string, private readonly h: Handle, private readonly store: PersistencePeer, private saved: string) {}
  get id() { return peer(this.h) }
  get root() { return root(this.h) }
  private serially<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work)
    this.queue = next.catch(() => undefined)
    return next
  }
  private async saveNow() {
    await persist(this.root)
    const at = head(this.h)
    if (at !== this.saved) { await this.store.saveRef(this.id, `workbench/${this.name}`, at, this.saved); this.saved = at }
  }
  /** Keeps what the peer made and saves its head under its ref. */
  save() { return this.serially(() => this.saveNow()) }
  /** Adds a message to one of the peer's mailboxes and keeps it: answers a handle at the message there. */
  post(box: 'inbox' | 'outbox', message: string) {
    return this.serially(async () => { const at = await append(this.h, box, message); await this.saveNow(); return at })
  }
  /** The work row of one delivered request, `(request, context)` under `work` at the root: where it is answered. */
  workOn(request: string, context: string) {
    return this.serially(async () => {
      const r = this.root, k = key(r, 'work')
      const existing = (await cd(r, k))[0]
      if (!existing) {
        const node = make(r, [[request, context]])
        return into(into(await add(r, [[k, node]]), [k, node], 1), [request, context], 1)
      }
      await rows(existing)
      return into(await add(existing, [[request, context]]), [request, context], 1)
    })
  }
  /**
   * Answers a request message: it is added to the inbox, read there, and answered in its work row by the offer the
   * route selected, with the context the route grants. The response goes to the outbox.
   */
  async serve(message: string): Promise<string> {
    const delivered = await this.post('inbox', message)
    const request = await field(delivered, 'request'), route = await field(delivered, 'route')
    const context = await field(route, 'context')
    const read = await readComputation(request)
    if (read.status !== 'read' || read.record.kind !== 'request') throw new Error('Delivered message holds no request')
    const work = await this.workOn(request.at, context.at)
    const result = await invokeLocal(work, read.record.query, read.record.input, occurrence(work, read.record.identity, 'delivery'))
    const response = result.status === 'waiting'
      ? record(work, 'peer-pending', { request: request.at, state: result.state.at })
      : record(work, 'peer-response', { request: request.at, outcome: result.outcome.at, route: route.at })
    await this.post('outbox', response)
    return response
  }
  async counts() { return { inbox: await count(this.h, 'inbox'), outbox: await count(this.h, 'outbox') } }
}

export class AttachmentHost implements InvocationRouter {
  private peers = new Map<string, LocalPeer>()
  private offers = new Map<string, Offer>()
  private writes: Promise<unknown> = Promise.resolve()
  private active = new Set<string>()
  private constructor(private h: Handle, readonly store: PersistencePeer, private checkpoint: (h: Handle) => Promise<void>) {}

  static async create(h: Handle, store: PersistencePeer, checkpoint: (h: Handle) => Promise<void> = persist) {
    if (!(await under(h, key(h, 'scope')))?.length) throw new Error('Host requires an explicit scope identity')
    const descriptor = record(h, 'peer-endpoint', { name: literals.text(h, 'Attachment host'), identity: peer(h), parent: E })
    return new AttachmentHost(await add(h, [[key(h, 'host-peer'), descriptor]]), store, checkpoint)
  }

  get handle() { return root(this.h) }

  /** Runs a write to the host's graph after the ones before it, and checkpoints it. */
  private write<T>(work: (r: Handle) => Promise<T>): Promise<T> {
    const next = this.writes.then(async () => {
      const result = await work(root(this.h))
      await this.checkpoint(root(this.h))
      return result
    })
    this.writes = next.catch(() => undefined)
    return next
  }

  private peerId(name: string) { return primitive(root(this.h), `workbench/${name}`) }

  /** A sub-peer's application content. Its attachment, context and head are its own; its ref is `workbench/<name>`. */
  async attachPeer(name: string): Promise<Handle> {
    const id = this.peerId(name)
    const existing = this.peers.get(id)
    if (existing) return field(existing.root, 'content')
    const saved = await this.store.loadRef(id, `workbench/${name}`)
    let p = await open(this.store.link, saved, `workbench/${name}`)
    if (saved === E) {
      const descriptor = record(p, 'peer-endpoint', { identity: id, name: literals.text(p, name) })
      const content = record(p, 'peer-scope', { scope: scopeOf(p, id) })
      p = await add(p, [[key(p, 'endpoint'), descriptor], [key(p, 'content'), content]])
    }
    p = await register(root(p), routingCapability(p), 'host-dispatch', this)
    const local = new LocalPeer(name, p, this.store, saved)
    this.peers.set(id, local)
    await local.save()
    if (!(await under(root(this.h), id))?.length) {
      await this.write(async r => {
        const descriptor = record(r, 'peer-endpoint', { identity: id, name: literals.text(r, name), parent: peer(r) })
        this.h = await add(r, [[id, descriptor]])
      })
    }
    return field(local.root, 'content')
  }

  /** Keeps what a peer made and saves its head. */
  async publish(h: Handle) {
    const local = this.peers.get(peer(h))
    if (!local) throw new Error('Peer is not attached to this host')
    await local.save()
  }

  async offer(name: string, capability: string, handlerName: string, implementation: Primitive) {
    let p = await this.attachPeer(name)
    const local = this.peers.get(this.peerId(name)) as LocalPeer
    // The host hands the capability's node to the peer along with the instruction to offer it.
    const offered = adopt(root(this.h), p, capability)
    p = await install(p, offered, handlerName, implementation)
    const { offer, intro } = offerRecords(p, offered, peer(p), handlerName)
    p = await add(p, [[key(p, 'registered-offer'), offer], [offer, intro]])
    const r = root(p), k = key(r, 'offers')
    const previous = (await under(r, k))?.[0]
    const listed = previous === undefined ? [] : await rows(into(r, [k, previous], 1)) ?? []
    const offers = make(r, [...listed, [offer, U]])
    if (previous === undefined) await add(r, [[k, offers]])
    else await replace(r, new Map([[`${k} ${previous}`, [k, offers]]]))
    await local.save()
    const id = await this.write(async r => {
      const built = offerRecords(r, capability, this.peerId(name), handlerName)
      this.h = await add(r, [[capability, built.offer], [built.offer, built.intro]])
      return built.offer
    })
    this.offers.set(id, { id, capability, provider: local.id, handler: primitive(root(this.h), handlerName, capability), name: handlerName })
    return id
  }

  private selectionKey(capability: string) { return record(root(this.h), 'route-for', { capability }) }
  private async policyOffer(capability: string): Promise<{ policy?: string; offer?: string }> {
    const r = root(this.h), k = this.selectionKey(capability)
    const policy = (await under(r, k))?.[0]
    return policy ? { policy, offer: (await field(into(r, [k, policy], 1), 'offer')).at } : {}
  }

  async routing(): Promise<RoutingOption[]> {
    const groups = new Map<string, Offer[]>()
    for (const offer of this.offers.values()) groups.set(offer.capability, [...groups.get(offer.capability) ?? [], offer])
    const result: RoutingOption[] = []
    for (const [capability, offers] of groups) {
      const { offer: selected } = await this.policyOffer(capability)
      result.push({ capability, name: offers[0]!.name, selected, offers: offers.map(o => ({ id: o.id, name: o.name, provider: this.peers.get(o.provider)!.name })) })
    }
    return result
  }

  async connections() {
    const result = []
    for (const [id, p] of this.peers) {
      result.push({ name: p.name, ...await p.counts(), capabilities: [...this.offers.values()].filter(o => o.provider === id).map(o => o.name) })
    }
    return result
  }

  /** Explicit UI policy; this affects new/unassigned calls, never an already dispatched occurrence. */
  async choose(actor: Handle, capability: string, offer?: string) {
    if (!this.peers.has(peer(actor))) throw new Error('Chooser is not attached')
    if (offer && this.offers.get(offer)?.capability !== capability) throw new Error('Choice is not an eligible offer')
    await this.write(async r => {
      const k = this.selectionKey(capability)
      const selection = record(r, 'routing-policy', { capability, offer: offer ?? E, actor: peer(actor) })
      const intro = encodeComputation(r, { kind: 'intro', actor: peer(actor), scope: (await scoped(r, key(r, 'scope')))[0]!, subject: selection,
        source: key(r, 'ui/routing-choice'), previous: (await under(r, k))?.[0] ?? E })
      const kept = (await rows(r) ?? []).filter(([left]) => left !== k)
      this.h = await set(r, make(r, [...kept, ...(offer ? [[k, selection] as FosPathElem] : []), [selection, intro]]))
    })
  }

  /** Gives a peer a message and adds it to the peer's inbox: answers a handle at it there. */
  private async deliver(to: LocalPeer, message: string): Promise<Handle> {
    await this.store.grant(to.id, message)
    return to.post('inbox', message)
  }

  /** Delivers a recipient's response to the caller, which reads the outcome and its evidence in its own graph. */
  private async answer(caller: LocalPeer, response: string, scope: string): Promise<Invocation> {
    const at = await this.deliver(caller, response)
    if (await hasType(at, 'peer-pending')) return { status: 'waiting', state: await field(at, 'state') }
    const outcome = await field(at, 'outcome')
    const requestAt = await recordField(await recordField(outcome, 'attempt'), 'request')
    const checked = await inspectOutcome(outcome, { request: requestAt, scope })
    if (checked.status !== 'unchecked') throw new Error('Caller received invalid response evidence')
    if (checked.outcome.kind === 'refusal') return { status: 'refused', outcome }
    if (checked.outcome.kind !== 'answer') throw new Error('Unexpected outcome')
    return { status: 'answered', value: await recordField(outcome, 'value'), outcome, request: requestAt }
  }

  /** A host record delivered to the caller as what its call waits on. */
  private async waiting(caller: LocalPeer, state: string): Promise<Invocation> {
    return { status: 'waiting', state: await this.deliver(caller, state) }
  }

  async invoke(h: Handle, capability: string, input: string, identity: string): Promise<Invocation> {
    const caller = this.peers.get(peer(h))
    if (!caller) throw new Error('Caller is not attached to this host')
    const scopes = await scoped(h, key(h, 'scope'))
    if (scopes.length !== 1) throw new Error('Call requires one scope identity')
    // The caller writes its call into its outbox, with the providers introduced where it calls and the offer
    // restrictions in scope there, and gives it to the host.
    const restrictions: FosPathElem[] = []
    for (const cap of new Set([...this.offers.values()].map(o => o.capability))) {
      const k = record(root(this.h), 'offers-for', { capability: cap })
      for (const candidate of await scoped(h, k)) restrictions.push([k, candidate])
    }
    const introduced = (await scopedAt(h, key(h, 'introduced'))).map((at): FosPathElem => [key(h, 'introduced'), at.at])
    const call = make(h, [[key(h, 'capability'), capability], [key(h, 'input'), input], [key(h, 'identity'), identity],
      [key(h, 'scope'), scopes[0]!], ...introduced, ...restrictions])
    await caller.post('outbox', call)
    await this.store.grant(peer(root(this.h)), call)
    // The host takes the call into its journal and reads it there.
    const received = await this.write(async r => { const at = await append(r, 'host-journal', call); this.h = root(at); return at })
    const callRows = await rows(received) ?? []
    const one = (name: string) => callRows.find(([k]) => k === key(received, name))?.[1] as string
    const scope = one('scope')
    const callKey = record(root(this.h), 'call-identity', { requester: caller.id, scope, identity })
    const prior = (await under(root(this.h), callKey))?.[0]
    if (prior) {
      const recorded = into(root(this.h), [callKey, prior], 1)
      const oldRequest = await readComputation(await field(recorded, 'request'))
      if (oldRequest.status !== 'read' || oldRequest.record.kind !== 'request' || oldRequest.record.input !== input || oldRequest.record.query !== capability) {
        throw new Error('A dispatched occurrence cannot change its input or capability')
      }
      const response = (await field(recorded, 'response')).at
      if (response !== E) return this.answer(caller, response, scope)
      return this.waiting(caller, prior) // dispatched/uncertain: never replay implicitly
    }
    const declared = callRows.filter(([k]) => k === record(root(this.h), 'offers-for', { capability })).map(([, v]) => v)
    const visible = declared.length ? declared : await under(root(this.h), capability) ?? []
    const eligible = visible.map(id => this.offers.get(id)).filter((o): o is Offer => !!o && o.capability === capability)
    const { policy, offer: selected } = await this.policyOffer(capability)
    const offer = selected ? eligible.find(o => o.id === selected) : eligible.length === 1 ? eligible[0] : undefined
    if (!offer) {
      const pending = await this.write(async r => {
        const waiting = record(r, 'routing-choice', { identity: callKey, capability, requester: caller.id, input,
          offers: make(r, eligible.map(o => [o.id, U])), reason: key(r, eligible.length ? 'choose-handler' : 'missing-handler') })
        this.h = await add(r, [[key(r, 'pending-route'), waiting]])
        return waiting
      })
      return this.waiting(caller, pending)
    }
    if (this.active.has(callKey)) return this.waiting(caller, callKey)
    this.active.add(callKey)
    try {
      const recipient = this.peers.get(offer.provider) as LocalPeer
      const message = await this.write(async r => {
        const request = encodeComputation(r, { kind: 'request', identity, scope, query: capability, input, assumptions: [], requester: caller.id,
          recipient: offer.provider, policy: policy ?? key(r, 'only-eligible-offer') })
        const context = make(r, [[key(r, 'scope'), scope], [capability, offer.handler],
          ...callRows.filter(([k]) => k === key(r, 'introduced') || restrictions.some(([rk]) => rk === k))])
        const route = record(r, 'routing-decision', { request, host: peer(r), offer: offer.id, context,
          candidates: make(r, eligible.map(o => [o.id, U])), policy: policy ?? key(r, 'only-eligible-offer') })
        const message = record(r, 'peer-message', { request, route })
        const call = record(r, 'host-call', { request, scope, route, outcome: E, response: E })
        const journaled = await append(await add(r, [[callKey, call]]), 'host-journal', message)
        this.h = root(journaled)
        return message // durable intent before dispatch
      })
      await this.store.grant(recipient.id, message)
      const response = await recipient.serve(message)
      await this.store.grant(peer(root(this.h)), response)
      await this.write(async r => {
        const at = await append(r, 'host-journal', response)
        this.h = root(at)
        if (await hasType(at, 'peer-pending')) return
        const outcome = await field(at, 'outcome')
        const requestAt = await recordField(await recordField(outcome, 'attempt'), 'request')
        const checked = await inspectOutcome(outcome, { request: requestAt, scope })
        if (checked.status !== 'unchecked') throw new Error('Host received invalid response evidence')
        const recorded = (await under(root(this.h), callKey))![0]!
        const request = (await field(into(root(this.h), [callKey, recorded], 1), 'request')).at
        const route = (await field(into(root(this.h), [callKey, recorded], 1), 'route')).at
        const h2 = root(this.h)
        const attempt = encodeComputation(h2, { kind: 'attempt', identity: occurrence(h2, identity, 'host-attempt'), request, provider: offer.provider, handler: offer.handler })
        const receipt = record(h2, 'delivery-evidence', { route, response, provider: offer.provider })
        const hostOutcome = encodeComputation(h2, checked.outcome.kind === 'refusal' ? { kind: 'refusal', attempt, reason: receipt }
          : { kind: 'answer', attempt, value: (checked.outcome as { value: string }).value, evidence: receipt, dependencies: [] })
        const done = record(h2, 'host-call', { request, scope, route, outcome: hostOutcome, response })
        this.h = await replace(h2, new Map([[`${callKey} ${recorded}`, [callKey, done]]]))
      })
      return this.answer(caller, response, scope)
    } finally { this.active.delete(callKey) }
  }
}
