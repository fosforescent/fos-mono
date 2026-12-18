/** Small graph codecs. Every operation enters through a handle; no independent store or registry. */
import { computationKey } from './computation'
import { into, literals, make, rows, tags, under, value, type Handle } from './graph'
import type { FosPathElem } from '../types'

export const key = (h: Handle, name: string) => computationKey(h, `language/${name}`)
export const record = (h: Handle, type: string, fields: Record<string, string>) =>
  make(h, [[key(h, type), tags.unit], ...Object.entries(fields).map(([k, v]): FosPathElem => [key(h, k), v])])
export async function field(h: Handle, name: string): Promise<Handle> {
  const k = key(h, name), found = await under(h, k)
  if (found?.length !== 1) throw new Error(`Expected one ${name}`)
  return into(h, [k, found[0]!], 1)
}
export const hasType = async (h: Handle, type: string) => (await under(h, key(h, type)))?.includes(tags.unit) ?? false
export const sequence = (h: Handle, entries: string[]) => make(h, [
  [key(h, 'sequence'), tags.unit],
  ...entries.map((cid, i): FosPathElem => [literals.number(h, i), cid]),
])
export async function elements(h: Handle): Promise<Handle[]> {
  if (!await hasType(h, 'sequence')) throw new Error('Expected a sequence')
  const found = await rows(h)
  if (!found) throw new Error('Sequence is unavailable')
  const entries: Array<{ index: number; handle: Handle }> = []
  for (const row of found) {
    if (row[0] === key(h, 'sequence')) continue
    const index = await value(into(h, row, 0))
    if (typeof index !== 'bigint' || index < 0n || index > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Invalid sequence position')
    entries.push({ index: Number(index), handle: into(h, row, 1) })
  }
  entries.sort((a, b) => a.index - b.index)
  if (entries.some((entry, i) => entry.index !== i)) throw new Error('Sequence positions must be unique and contiguous')
  return entries.map(entry => entry.handle)
}
export async function text(h: Handle): Promise<string> {
  const found = await value(h)
  if (typeof found !== 'string') throw new Error('Expected graph text')
  return found
}
