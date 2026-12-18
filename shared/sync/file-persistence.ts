/**
 * The persistence handler over one YAML file, for hosts with a file system (the desktop app, the server). The browser
 * binds another handler to the same capability.
 *
 * The file is the graph as it is: a mapping from each node's address to its rows, each `[left, right]`, read as that
 * map. Projections read single entries of it. Nodes never change, so a write appends the nodes the file does not hold
 * yet, in one append.
 */
import { appendFile, readFile } from 'node:fs/promises'
import { parse } from 'yaml'
import type { FosPathElem } from '../types'
import { persistenceOver, type Persistence } from './demand-persistence'

const entry = (cid: string, rows: FosPathElem[]) => rows.length
  ? `${JSON.stringify(cid)}:\n${rows.map(row => `  - ${JSON.stringify(row)}\n`).join('')}`
  : `${JSON.stringify(cid)}: []\n`

export function filePersistence(path: string): Persistence {
  const held = readFile(path, 'utf8').then(
    text => new Map(Object.entries(parse(text, { uniqueKeys: false }) as Record<string, FosPathElem[]> ?? {})),
    (error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return new Map<string, FosPathElem[]>(); throw error },
  )
  let writing: Promise<unknown> = Promise.resolve()

  return persistenceOver(async cid => (await held).get(cid), async nodes => {
    const map = await held
    const fresh = Object.entries(nodes).filter(([cid]) => !map.has(cid))
    for (const [cid, { children }] of fresh) map.set(cid, children)
    if (fresh.length) await (writing = writing.then(() => appendFile(path, fresh.map(([cid, { children }]) => entry(cid, children)).join(''))))
  })
}
