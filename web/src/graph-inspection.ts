import { into, rows, tags, value, type Handle } from '../../shared/sync/graph'

export type InspectedNode = { id: number; label: string; available: boolean; rows: [number, number][] }
export type GraphSnapshot = { root: number; nodes: InspectedNode[] }

/** Explicit read-only traversal through the attachment. No storage enumeration or evaluation. */
export async function inspectGraph(root: Handle, progress?: (count: number) => void): Promise<GraphSnapshot> {
  const handles = [root], indices = new Map([[root.at, 0]])
  const nodes: InspectedNode[] = []
  const literalLabels = new Map<string, string>()
  const bases = new Map(Object.entries(tags).map(([name, cid]) => [cid, name]))
  for (let index = 0; index < handles.length; index++) {
    const h = handles[index]!, content = await rows(h).catch(() => undefined)
    const pairs: [number, number][] = []
    for (const row of content ?? []) {
      const ids = row.map((cid, side) => {
        if (!indices.has(cid)) { indices.set(cid, handles.length); handles.push(into(h, row, side as 0 | 1)) }
        return indices.get(cid)!
      })
      pairs.push([ids[0]!, ids[1]!])
    }
    let label = bases.get(h.at) ?? ''
    if (!label && content?.some(([left]) => left === tags.number || left === tags.string)) {
      try {
        const scalar = await value(h)
        if (scalar !== undefined) label = typeof scalar === 'string' ? JSON.stringify(scalar) : String(scalar)
      } catch { /* Missing literal components remain visible as graph rows. */ }
    }
    if (label) literalLabels.set(h.at, label)
    nodes.push({ id: index, label, available: content !== undefined, rows: pairs })
    if (index % 100 === 0) {
      progress?.(index + 1)
      await new Promise(resolve => setTimeout(resolve, 0))
    }
  }
  for (const n of nodes) {
    if (n.label) continue
    const tag = n.rows.find(([left, right]) => handles[right]!.at === tags.empty && literalLabels.has(handles[left]!.at))
    const tagName = tag && literalLabels.get(handles[tag[0]]!.at)
    n.label = tagName ? tagName.replace(/^"|"$/g, '').replace(/^fos\/computation\/1\/(language\/|record\/)?/, '')
      : n.available ? `${n.rows.length} pairs` : 'Unavailable node'
  }
  const namedField = (n: InspectedNode, name: string) => n.rows.find(([left]) => nodes[left]!.label === JSON.stringify(`fos/computation/1/language/${name}`))?.[1]
  for (const n of nodes) {
    if (n.label !== 'peer-endpoint' && n.label !== 'capability-offer') continue
    const name = namedField(n, 'name')
    if (name === undefined) continue
    const label = nodes[name]!.label.replace(/^"|"$/g, '')
    if (n.label === 'peer-endpoint') {
      n.label = `Peer: ${label}`
      const identity = namedField(n, 'identity')
      if (identity !== undefined) nodes[identity]!.label = `Peer identity: ${label}`
    } else n.label = `Offer: ${label}`
  }
  return { root: 0, nodes }
}
