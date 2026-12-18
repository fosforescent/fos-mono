/** @vitest-environment node */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import type { FosPathElem } from '../types'
import { hashContent } from '../dag-implementation/cid'
import { filePersistence } from './file-persistence'
import { PersistencePeer, memoryHead } from './demand-persistence'
import {
  MARKER, add, attach, cd, cdPath, draft, head, into, isInert, literals, make, mark, persist, primitive, register, replace, rows, set, tags,
  under, value, write, type Handle,
} from './graph'

const E = tags.empty
const fresh = () => attach(undefined, E, 'test')
const number = (h: Handle, n: number) => literals.number(h, n)
const text = (h: Handle, s: string) => literals.text(h, s)
/** A handle at a node made in the same attachment, held before it is placed in a row. */
const at = (h: Handle, cid: string) => draft(h, cid)

test('content owns immutable row snapshots after hashing', async () => {
  const h = fresh(), a = text(h, 'a'), b = text(h, 'b')
  const row: FosPathElem = [a, b], input = [row]
  const cid = make(h, input)
  row[1] = a; input.push([b, a])
  const found = (await rows(at(h, cid)))!
  expect(found).toEqual([[a, b]])
  expect(() => found.push([b, a])).toThrow()
  expect(() => { found[0]![1] = a }).toThrow()
  expect(make(h, [[a, b]])).toBe(cid)
})

test('imported content is snapshotted and cannot introduce duplicate rows or malformed operands', async () => {
  const h = fresh(), a = text(h, 'a'), b = text(h, 'b')
  const source: FosPathElem[] = [[a, b]]
  const cid = hashContent({ children: source })
  const link = { read: async () => source, store: async () => {} }
  const reader = attach(link, cid, 'reader')
  expect(await rows(reader)).toEqual([[a, b]])
  source[0]![1] = a
  expect(await rows(reader)).toEqual([[a, b]])
  const duplicate: FosPathElem[] = [[a, b], [a, b]]
  const invalid = attach({ ...link, read: async () => duplicate }, hashContent({ children: duplicate }), 'reader')
  await expect(rows(invalid)).rejects.toThrow(/set of node pairs/)
  expect(() => make(h, [[a, 'not a node CID']])).toThrow(/pair of current node CIDs/)
  expect(() => make(h, [[a, b, a] as unknown as FosPathElem])).toThrow(/pair of current node CIDs/)
})

test('numbers are tagged sets of their set exponents, each exponent a number; 0 is the tag alone', () => {
  const h = fresh()
  const U = tags.unit
  expect(number(h, 0)).toBe(make(h, [[tags.number, U]]))
  expect(number(h, 1)).toBe(make(h, [[tags.number, U], [number(h, 0), U]]))
  expect(number(h, 10)).toBe(make(h, [[tags.number, U], [number(h, 1), U], [number(h, 3), U]]))
})

test('a negative number is tagged (NUM, NUM) over the exponents of its magnitude', async () => {
  const h = fresh()
  expect(number(h, -2)).toBe(make(h, [[tags.number, tags.number], [number(h, 1), tags.unit]]))
  expect(await value(at(h, number(h, -6)))).toBe(-6n)
})

test('strings are tagged records from position, counted from 0, to code point', () => {
  const h = fresh()
  expect(text(h, 'ab')).toBe(make(h, [[tags.string, tags.unit], [number(h, 0), number(h, 97)], [number(h, 1), number(h, 98)]]))
})

test('only a marked left can fire: literals, primitives and unmarked rules are inert', async () => {
  const h = fresh()
  const rules = make(h, [[text(h, 'x'), text(h, 'index')]])
  for (const cid of [number(h, 5), text(h, 'name'), primitive(h, 'read'), E, tags.apply, rules]) {
    expect(isInert(await rows(at(h, cid)) ?? [])).toBe(true)
  }
  expect(isInert(await rows(at(h, mark(h, rules))) ?? [])).toBe(false)
  expect(isInert(await rows(at(h, make(h, [MARKER]))) ?? [])).toBe(false)
})

test('a YAML file holds the graph as it is; nodes written in parallel are read back by key', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fos-'))
  try {
    const path = join(dir, 'graph.yaml')
    const persistence = filePersistence(path)
    const heads = memoryHead()
    const store = await PersistencePeer.open(persistence, { head: heads })
    let h = await register(attach(store.link, E, 'test'), E, 'persist', store.link)
    const fn: FosPathElem = [text(h, 'x'), text(h, 'index')]
    const fnNode = make(h, [fn])
    const record = (i: number): FosPathElem[] => [[text(h, 'i'), number(h, i)], [fnNode, number(h, i)]]
    const records = Array.from({ length: 20 }, (_, i) => make(h, record(i)))
    await Promise.all([
      ...records.map((r, i) => persistence.put({ [r]: { children: record(i) } })),
      persistence.put({ [fnNode]: { children: [fn] } }),
    ])
    expect(parse(await readFile(path, 'utf8'))[fnNode]).toEqual([fn])
    h = await add(h, records.map((r, i): FosPathElem => [number(h, i), r]))
    await persist(h)
    // A fresh attachment over the file reaches the records only down from the root it was granted.
    const reopened = await PersistencePeer.open(filePersistence(path), { head: heads })
    const again = attach(reopened.link, head(h), 'test')
    const read = await Promise.all(records.map(async (_, i) => under((await cd(again, number(again, i)))[0] as Handle, text(again, 'i'))))
    expect(read).toEqual(records.map((_, i) => [number(again, i)]))
    const ungranted = hashContent({ children: [[fnNode, head(h)]] })
    await expect(rows(attach(reopened.link, ungranted, 'test'))).rejects.toThrow(/refused/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a write through a handle remakes only the nodes on the way back up, and moves the head of the ref', async () => {
  const h = fresh()
  const leaf = make(h, [[text(h, 'v'), number(h, 1)]])
  const mid = make(h, [[text(h, 'leaf'), leaf], [text(h, 'other'), number(h, 9)]])
  const root = await add(h, [[text(h, 'mid'), mid], [text(h, 'side'), number(h, 8)]])
  expect(head(h)).toBe(root.at)
  const [atLeaf] = await cdPath(root, [text(h, 'mid'), text(h, 'leaf')])
  const row: FosPathElem = [text(h, 'v'), number(h, 1)]
  const written = await replace(atLeaf as Handle, new Map([[`${row[0]} ${row[1]}`, [text(h, 'v'), number(h, 2)]]]))
  expect(await under(written, text(h, 'v'))).toEqual([number(h, 2)])
  const [up] = await cd(written, number(h, -1))
  expect(await under(up as Handle, text(h, 'other'))).toEqual([number(h, 9)])
  const [top] = await cd(written, number(h, -2))
  expect(top?.at).toBe(head(h))
  expect(head(h)).not.toBe(root.at)
  expect(await under(top as Handle, text(h, 'side'))).toEqual([number(h, 8)])
})

test('every node above a handle is reached by applying it to a negative number: -1 the parent, -2 the one above', async () => {
  const h = fresh()
  const leaf = make(h, [[text(h, 'v'), number(h, 1)]])
  const mid = make(h, [[text(h, 'leaf'), leaf]])
  const root = await add(h, [[text(h, 'mid'), mid]])
  const [atLeaf] = await cdPath(root, [text(h, 'mid'), text(h, 'leaf')])
  expect(atLeaf?.at).toBe(leaf)
  const [up] = await cd(atLeaf as Handle, number(h, -1))
  expect(up?.at).toBe(mid)
  const [top] = await cd(atLeaf as Handle, number(h, -2))
  expect(top?.at).toBe(root.at)
  expect(top?.up).toEqual([])
  expect(await cd(atLeaf as Handle, number(h, -3))).toEqual([])
  expect((await cdPath(top as Handle, [text(h, 'mid'), text(h, 'leaf')]))[0]?.at).toBe(leaf)
})

test('a path through the graph can end in a string or number read and written as one', async () => {
  const h = fresh()
  const record = make(h, [[text(h, 'name'), text(h, 'fos')], [text(h, 'count'), number(h, 41)]])
  const root = await add(h, [[text(h, 'item'), record]])
  const [name] = await cdPath(root, [text(h, 'item'), text(h, 'name')])
  expect(await value(name as Handle)).toBe('fos')
  const renamed = await write(name as Handle, 'fosforescent')
  const [top] = await cd(renamed, number(h, -2))
  const [again] = await cdPath(top as Handle, [text(h, 'item'), text(h, 'name')])
  expect(await value(again as Handle)).toBe('fosforescent')
  const [count] = await cdPath(top as Handle, [text(h, 'item'), text(h, 'count')])
  expect(await value(count as Handle)).toBe(41n)
  // and a string can be walked as a graph: its position 1 is the code point of 'o'
  const [o] = await cd(name as Handle, number(h, 1))
  expect(await value(o as Handle)).toBe(BigInt('o'.codePointAt(0) as number))
})

test('a handle moves only along rows that are there; only a node made here is held as a draft, and a draft is not written through', async () => {
  const h = fresh()
  const leaf = make(h, [[text(h, 'v'), number(h, 1)]])
  const root = await add(h, [[text(h, 'leaf'), leaf]])
  expect(() => into(root, [text(h, 'elsewhere'), leaf], 1)).toThrow(/no such row/)
  const other = attach(undefined, E, 'other')
  expect(() => draft(other, leaf)).toThrow(/made here/)
  await expect(add(draft(root, leaf), [[text(h, 'w'), number(h, 2)]])).rejects.toThrow(/draft/)
})

test('rows added through two handles both stay; replacing a node someone changed since is a stale write', async () => {
  const h = fresh()
  const root = await add(h, [[text(h, 'a'), make(h, [])], [text(h, 'b'), make(h, [[text(h, 'v'), number(h, 1)]])]])
  const [a] = await cd(root, text(h, 'a'))
  const [b] = await cd(root, text(h, 'b'))
  await rows(a as Handle); await rows(b as Handle)
  await add(a as Handle, [[text(h, 'x'), number(h, 1)]])
  const both = await add(b as Handle, [[text(h, 'y'), number(h, 2)]])
  const [top] = await cd(both, number(h, -1))
  expect(await under((await cd(top as Handle, text(h, 'a')))[0] as Handle, text(h, 'x'))).toEqual([number(h, 1)])
  await expect(set(b as Handle, make(h, []))).rejects.toThrow(/Stale/)
})

test('a handler is registered by a row binding its node to the capability, where the handle is', async () => {
  const h = fresh()
  const bound = await register(h, tags.read, 'reader', 'impl')
  const handler = primitive(h, 'reader', tags.read)
  expect(await under(bound, tags.read)).toEqual([handler])
  // The handler's node presents the capability's tag: it is a proof of it.
  expect(await under(at(h, handler), tags.read)).toEqual([tags.unit])
  const elsewhere = fresh()
  await expect(register(bound, make(elsewhere, [[text(elsewhere, 'not held'), E]]), 'misfit', 'impl')).rejects.toThrow(/not held/)
})
