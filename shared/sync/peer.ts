/** Minimal retained-handle delivery. Import directly while the legacy barrel is migrated. */
import type { FosPathElem } from '../types'
import { verifyCid } from '../dag-implementation/cid'
import { add, atRow, draft, into, make, peer, rows, type Handle as Cursor } from './graph'
import { field, record } from './graph-records'

type Cid = string
type Nodes = Record<Cid, FosPathElem[]>
export type Submission = { handle: Cid; row: FosPathElem; nodes: Nodes }
/** The adapter authenticates the remote identity; message fields cannot override it. */
export type Connection = {
  remote: Cid
  readHandle(cid: Cid): Promise<Nodes | undefined>
  submit(message: Submission): Promise<void>
}
export type PeerHandle = {
  cid: Cid
  submit(row: FosPathElem, from: Cursor): Promise<void>
}
export type SocketPolicy = {
  /** Host-installed checker; the graph requirements do not install executable code. */
  accepts(remote: Cid, query: Cursor, requirements: Cursor): Promise<boolean>
}
export type Worker = (query: Cursor, runtime: Peer) => Promise<void>

async function snapshot(at: Cursor, out: Nodes = {}): Promise<Nodes> {
  if (out[at.at]) return out
  const found = await rows(at)
  if (!found) throw new Error(`Unavailable submission content: ${at.at}`)
  out[at.at] = found
  for (const row of found) for (const side of [0, 1] as const) await snapshot(into(at, row, side), out)
  return out
}
function importNodes(at: Cursor, nodes: Nodes) {
  // Validate the entire delivery before introducing any nodes.
  for (const [cid, children] of Object.entries(nodes)) {
    if (!Array.isArray(children) || !verifyCid(cid, { children })) throw new Error('Invalid delivered content')
  }
  for (const children of Object.values(nodes)) make(at, children)
}

export class Peer {
  readonly id: Cid
  private connections = new Map<Cid, Connection>()
  private sockets = new Map<Cid, { at: Cursor; description: Cid; policy: SocketPolicy }>()
  private queue: Promise<void> = Promise.resolve()
  private jobs = new Set<Promise<void>>()
  private errors: unknown[] = []
  private closed = false
  constructor(private readonly graph: Cursor, private readonly worker: Worker) { this.id = peer(graph) }

  /** Establishment/authentication belongs to the supplied transport adapter. */
  async connect(open: () => Promise<Connection>) { this.accept(await open()) }
  accept(connection: Connection) {
    if (this.closed) throw new Error('Peer is closed')
    this.connections.set(connection.remote, connection)
  }

  /** identity distinguishes occurrences even when their initial contents are identical. */
  async expose(at: Cursor, identity: Cid, requirements: Cid, policy: SocketPolicy): Promise<PeerHandle> {
    if (at.context !== this.graph.context) throw new Error('Socket belongs to another attachment')
    const description = record(at, 'reply-handle', { destination: this.id, socket: identity, requirements })
    if (this.sockets.has(description)) throw new Error('Socket already exposed')
    this.sockets.set(description, { at, description, policy })
    return (await this.attach(description))!
  }

  /** Only explicitly exposed descriptors are disclosed, not arbitrary cached nodes. */
  async readHandle(cid: Cid): Promise<Nodes | undefined> {
    return this.sockets.has(cid) ? snapshot(draft(this.graph, cid)) : undefined
  }

  async attach(cid: Cid): Promise<PeerHandle | undefined> {
    if (this.closed) return undefined
    if (this.sockets.has(cid)) return this.handle(cid, message => this.receive(this.id, message))
    for (const connection of this.connections.values()) {
      const nodes = await connection.readHandle(cid)
      if (!nodes?.[cid]) continue
      importNodes(this.graph, nodes)
      const destination = await field(draft(this.graph, cid), 'destination')
      if (destination.at !== connection.remote) continue
      return this.handle(cid, message => connection.submit(message))
    }
    return undefined
  }
  private handle(cid: Cid, deliver: (message: Submission) => Promise<void>): PeerHandle {
    return { cid, submit: async (row, from) => {
      if (this.closed) throw new Error('Peer is closed')
      const nodes = await snapshot(draft(from, make(from, [row])))
      await deliver({ handle: cid, row, nodes })
    } }
  }

  /** Acknowledges placement, not evaluation. Unknown sockets are silently dropped. */
  async receive(remote: Cid, message: Submission): Promise<void> {
    const socket = this.sockets.get(message.handle)
    if (this.closed || !socket) return
    const delivery = this.queue.then(async () => {
      importNodes(this.graph, message.nodes)
      const query = atRow(draft(this.graph, make(this.graph, [message.row])), message.row)
      const requirements = await field(draft(this.graph, socket.description), 'requirements')
      if (!await socket.policy.accepts(remote, query, requirements)) return
      socket.at = await add(socket.at, [message.row])
      const placed = atRow(socket.at, message.row)
      const job = Promise.resolve().then(() => this.worker(placed, this)).catch(error => { this.errors.push(error) })
      this.jobs.add(job)
      void job.then(() => this.jobs.delete(job))
    })
    this.queue = delivery.catch(() => {})
    await delivery
  }
  /** Explicit local drain for tests/shutdown; unrelated submissions never wait on workers. */
  async idle() {
    await this.queue
    while (this.jobs.size) await Promise.all([...this.jobs])
    if (this.errors.length) throw this.errors.shift()
  }
  close() { this.closed = true; this.connections.clear() }
}
