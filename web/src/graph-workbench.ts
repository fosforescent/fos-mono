import { add, attach, cd, head, literals, peer, persist, tags, type Handle } from '../../shared/sync/graph'
import { open } from '../../shared/sync/structural'
import { installDocumentLanguage, runDocuments } from '../../shared/sync/document-language'
import { approveEdit, commitEdit, createHistory, currentValue, proposeEdit, redoChoices, redoEdit, undoEdit } from '../../shared/sync/edit-history'
import { elements, field, key, record, text } from '../../shared/sync/graph-records'
import { PersistencePeer } from '../../shared/sync/demand-persistence'
import type { AttachmentStorage } from './handle-storage'
import { inspectGraph } from './graph-inspection'
import { AttachmentHost } from '../../shared/sync/attachment-host'

export type Sources = { markdown: string; yaml: string }
export type WorkbenchResult = { state: 'answered'; text: string } | { state: 'waiting' | 'refused' }

/** The host's peer name and the ref its head is saved under. */
const HOST = 'workbench/host'

/** The UI is a peer with an attachment. Its only runtime state is a scoped handle, not a replica/store facade. */
export class GraphWorkbench {
  private busy = false
  private saved: string | undefined
  private host!: AttachmentHost
  private store: PersistencePeer | undefined
  constructor(private readonly storage: AttachmentStorage, private readonly newIdentity: () => string = () => crypto.randomUUID()) {}

  private async persistencePeer() {
    return this.store ??= await PersistencePeer.open(this.storage.store, { head: this.storage.head })
  }
  private async attach(): Promise<Handle> {
    const store = await this.persistencePeer()
    const id = peer(attach(undefined, tags.empty, HOST))
    const saved = await store.loadRef(id, HOST)
    if (this.host && this.saved === saved) return this.host.attachPeer('ui')
    this.saved = saved
    let h = await open(store.link, saved, HOST)
    const scopeKey = key(h, 'scope')
    if (!(await cd(h, scopeKey)).length) h = await add(h, [[scopeKey, literals.text(h, this.newIdentity())]])
    this.host = await AttachmentHost.create(h, store, host => this.saveHost(host))
    const owners: Record<string, string> = { 'parse-markdown': 'markdown', 'parse-yaml': 'yaml', lookup: 'yaml',
      'format-text': 'ui', concatenate: 'markdown', 'overlay-mappings': 'evaluator', 'evaluate-template': 'evaluator' }
    await installDocumentLanguage(this.host.handle, async (_h, capability, name, implementation) => {
      await this.host.offer(owners[name]!, capability, name, implementation)
      return this.host.handle
    })
    return this.host.attachPeer('ui')
  }
  /** Keeps the host's nodes and moves its ref, refused when another session moved it first. */
  private async saveHost(h: Handle) {
    await persist(h)
    const next = head(h)
    if (next === this.saved) return
    await (await this.persistencePeer()).saveRef(peer(h), HOST, next, this.saved ?? tags.empty)
    this.saved = next
  }
  private async keep(h: Handle) { await this.host.publish(h) }
  private action(h: Handle, name: string) { return record(h, 'ui-action', { name: literals.text(h, name), identity: literals.text(h, this.newIdentity()) }) }
  private async history(h: Handle): Promise<Handle> {
    const slot = key(h, 'source-history')
    const existing = await cd(h, slot)
    if (existing.length === 1) return existing[0]!
    if (existing.length > 1) throw new Error('Several source histories require an explicit choice')
    const initial = record(h, 'sources', { markdown: literals.text(h, '# Hello {name}\n'), yaml: literals.text(h, 'name: Ada\n') })
    return createHistory(h, slot, initial, this.action(h, 'create sources'))
  }
  private async readSources(h: Handle): Promise<Sources> {
    const current = await currentValue(h)
    return { markdown: await text(await field(current, 'markdown')), yaml: await text(await field(current, 'yaml')) }
  }
  private async serial<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('Another UI action is in progress')
    this.busy = true
    try { return await work() } finally { this.busy = false }
  }
  async load(): Promise<Sources> {
    return this.serial(async () => {
      const history = await this.history(await this.attach())
      await this.keep(history)
      return this.readSources(history)
    })
  }
  async run(sources: Sources): Promise<WorkbenchResult[]> {
    return this.serial(async () => {
      let history = await this.history(await this.attach())
      const next = record(history, 'sources', { markdown: literals.text(history, sources.markdown), yaml: literals.text(history, sources.yaml) })
      if (next !== (await currentValue(history)).at) {
        const proposal = await proposeEdit(history, next, this.action(history, 'edit sources'))
        await this.keep(proposal.history)
        const approval = await approveEdit(proposal.history, proposal.proposal, this.action(proposal.history, 'approve and run'))
        await this.keep(approval.history)
        history = await commitEdit(approval.history, proposal.proposal, approval.approval)
        await this.keep(history)
      }
      const root = (await cd(history, literals.number(history, -1)))[0]!
      const run = await runDocuments(root, sources.markdown, sources.yaml.trim() ? sources.yaml : undefined, literals.text(root, this.newIdentity()))
      await this.keep(run.scope)
      return Promise.all(run.executions.map(async execution => execution.status === 'answered'
        ? { state: 'answered' as const, text: await text(execution.value) }
        : { state: execution.status }))
    })
  }
  async undo(): Promise<Sources> {
    return this.serial(async () => {
      const history = await this.history(await this.attach())
      const undone = await undoEdit(history, this.action(history, 'undo'))
      await this.keep(undone)
      return this.readSources(undone)
    })
  }
  async redoOptions(): Promise<Array<{ commit: string; sources: Sources }>> {
    return this.serial(async () => {
      const history = await this.history(await this.attach())
      await this.keep(history)
      const options = []
      for (const commit of await redoChoices(history)) {
        // Reading candidate values is navigation through the history's own graph references.
        const candidates = await elements(await field(history, 'commits'))
        const candidate = candidates.find(h => h.at === commit)!
        const current = await field(candidate, 'value')
        options.push({ commit, sources: { markdown: await text(await field(current, 'markdown')), yaml: await text(await field(current, 'yaml')) } })
      }
      return options
    })
  }
  async redo(commit: string): Promise<Sources> {
    return this.serial(async () => {
      const history = await this.history(await this.attach())
      const redone = await redoEdit(history, commit, this.action(history, 'redo'))
      await this.keep(redone)
      return this.readSources(redone)
    })
  }
  async evidenceCounts(): Promise<{ proposals: number; approvals: number; commits: number }> {
    return this.serial(async () => {
      const h = await this.history(await this.attach())
      await this.keep(h)
      return {
        proposals: (await elements(await field(h, 'proposals'))).length,
        approvals: (await elements(await field(h, 'approvals'))).length,
        commits: (await elements(await field(h, 'commits'))).length,
      }
    })
  }
  /** The host's graph as the host reads it, down from its saved head. */
  async graph(progress?: (count: number) => void) {
    return this.serial(async () => {
      const store = await this.persistencePeer()
      const at = await store.loadRef(peer(attach(undefined, tags.empty, HOST)), HOST)
      return inspectGraph(attach(store.link, at, HOST), progress)
    })
  }
  async routing() {
    return this.serial(async () => { await this.attach(); return { routes: await this.host.routing(), peers: await this.host.connections() } })
  }
  async chooseRoute(capability: string, offer?: string) {
    return this.serial(async () => {
      const ui = await this.attach()
      await this.host.choose(ui, capability, offer)
    })
  }
}
