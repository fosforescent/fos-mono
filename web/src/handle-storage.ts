/** Browser storage for the persistence peer: its native node store and its own head. UI actions receive handles. */
import { isCurrentCid, verifyCid } from '../../shared/dag-implementation/cid'
import { persistenceOver, type HeadStore, type Persistence } from '../../shared/sync/demand-persistence'

export type AttachmentStorage = { store: Persistence; head: HeadStore }

export function browserAttachment(storage: Pick<Storage, 'getItem' | 'setItem'>): AttachmentStorage {
  const prefix = 'fos.handle.node:'
  const headKey = 'fos.persistence.head'
  return {
    head: {
      async load() {
        const cid = storage.getItem(headKey)
        if (cid && !isCurrentCid(cid)) throw new Error('Saved graph uses an incompatible version; explicitly reset that graph before opening it.')
        return cid ?? undefined
      },
      async save(cid) {
        if (!isCurrentCid(cid)) throw new Error('Cannot save an incompatible graph head')
        storage.setItem(headKey, cid)
      },
    },
    store: persistenceOver(async cid => {
      const serialized = storage.getItem(prefix + cid)
      if (serialized === null) return undefined
      const node = JSON.parse(serialized)
      if (!node || !Array.isArray(node.children) || !node.children.every((r: unknown) => Array.isArray(r) && r.length === 2 && r.every(isCurrentCid)) || !verifyCid(cid, node)) {
        throw new Error('Stored node failed content verification')
      }
      return node.children
    }, async nodes => {
      for (const [cid, node] of Object.entries(nodes)) {
        if (!verifyCid(cid, node)) throw new Error('Cannot store content under a different address')
        const serialized = JSON.stringify(node)
        if (storage.getItem(prefix + cid) !== serialized) storage.setItem(prefix + cid, serialized)
      }
    }),
  }
}
