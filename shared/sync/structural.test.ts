/** @vitest-environment node */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FosPathElem } from '../types'
import { filePersistence } from './file-persistence'
import { PersistencePeer, memoryPersistence, type Persistence } from './demand-persistence'
import {
  MARKER, add, atRow, attach, cd, draft, head, held, heldUnder, into, literals, make, mark, peer, persist, primitive, register, replace,
  root, rows, tags, under, type Handle,
} from './graph'
import { below, check, derivationOf, evaluate, fill, open, provenance, read, run, step, stepFetching, type Checked, type Stepped } from './structural'

const E = tags.empty
const U = tags.unit
const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))

/** Each native store the kernel's persistence peer runs over. */
const handlers: [string, () => Promise<Persistence>][] = [
  ['memory', async () => memoryPersistence()],
  ['a YAML file', async () => { const dir = await mkdtemp(join(tmpdir(), 'fos-')); dirs.push(dir); return filePersistence(join(dir, 'graph.yaml')) }],
]

const pairOf = ([l, r]: FosPathElem) => `${l} ${r}`

/** Fires a row of `main`, fetching what it lacks, and writes the row it becomes back: answers that, and a handle at it. */
async function fire(main: Handle, row: FosPathElem) {
  const stepped = await stepFetching(atRow(main, row))
  const written = stepped.row === row ? main : await replace(main, new Map([[pairOf(row), stepped.row]]))
  return { ...stepped, main: written, at: atRow(written, stepped.row) }
}

/** Marks a row of `main` again, to apply its left once more: answers the marked row and `main` with it written. */
async function remark(main: Handle, row: FosPathElem) {
  const marked: FosPathElem = [mark(main, row[0]), row[1]]
  return { main: await replace(main, new Map([[pairOf(row), marked]])), row: marked }
}

describe.each(handlers)('over %s', (_, openHandler) => {
  /**
   * An author attaches, makes the fixtures, and puts a program under `main` at its root; what it made is persisted
   * (but for what `keep` drops), and a fresh handle attaches at that root and goes to `main`, reading only what was
   * persisted, through the persistence peer.
   */
  const setup = async () => {
    const persistence = await openHandler()
    let keep = (_: string) => true
    const filtered: Persistence = { rows: persistence.rows, put: nodes => persistence.put(Object.fromEntries(Object.entries(nodes).filter(([cid]) => keep(cid)))) }
    const store = await PersistencePeer.open(filtered)
    const author = await open(store.link, E, 'author')
    const node = (...rows: FosPathElem[]) => make(author, rows)
    /** An application: a left of these rules, marked. */
    const ap = (...rows: FosPathElem[]) => make(author, [...rows, MARKER])
    const s = (v: string) => literals.text(author, v)
    const n = (v: number) => literals.number(author, v)
    const program = async (body: string, k: (cid: string) => boolean = () => true) => {
      keep = k
      const root = await add(author, [[s('main'), body]])
      await persist(root)
      await store.grant(peer(attach(undefined, E, 'test')), root.at)
      const h = await open(store.link, root.at, 'test')
      const main = (await cd(h, literals.text(h, 'main')))[0] as Handle
      await rows(main)
      return main
    }
    /** Makes again where `h` is a node the author made, and every node its rows name, as a peer building it itself would. */
    const copy = (h: Handle, cid: string): string => {
      const found = held(draft(author, cid)) as FosPathElem[]
      return make(h, found.map(([l, r]): FosPathElem => [copy(h, l), copy(h, r)]))
    }
    /** A node held where `h` is: one it made, or a key or constructor the author made, built there to hand to the kernel. */
    const at = (h: Handle, cid: string) => {
      try { return draft(h, cid) } catch { return draft(h, copy(h, cid)) }
    }
    return { store, node, ap, s, n, program, at }
  }

  test('a step fires one marked row: (x, index) on { (index, 3) } gives (x, 3), unmarked, built from its derivation', async () => {
    const { node, ap, s, n, program } = await setup()
    const left = node([s('x'), s('index')])
    const input = node([s('index'), n(3)])
    const row: FosPathElem = [ap([s('x'), s('index')]), input]
    const main = await program(node(row))
    const { row: next, pending, main: after, at: fired } = await fire(main, row)
    expect(pending).toEqual([])
    expect(await under(fired, tags.apply)).toEqual([])
    expect(await under(fired, s('x'))).toEqual([n(3)])
    const d = await derivationOf(fired)
    expect(d?.at).toBe(into(after, next, 1).at)
    expect(await under(d as Handle, s('applied'))).toEqual([left])
    expect(await under(d as Handle, s('input'))).toEqual([input])
    // Firing consumed the marker: the row is a claim now, and stepping it changes nothing.
    expect((await stepFetching(fired)).row).toEqual(next)
  })

  test('an unmarked row is a claim: it never fires, whatever its input, and no read waits on it', async () => {
    const { node, s, n, program, at } = await setup()
    const row: FosPathElem = [node([s('x'), s('index')]), node([s('index'), n(3)])]
    const main = await program(node(row))
    expect(await stepFetching(atRow(main, row))).toEqual({ row, pending: [], missing: [] })
    expect(await read(main, at(main, node([s('x'), n(3)])))).toEqual({ values: [], unknown: [], obligations: [], missing: [] })
  })

  test('a step reads only what is held: a node not fetched yet is missing until the driver fetches it', async () => {
    const { node, ap, s, n, program } = await setup()
    const row: FosPathElem = [ap([s('x'), s('index')]), node([s('index'), n(3)])]
    const main = await program(node(row))
    const first = await step(atRow(main, row))
    expect(first.row).toEqual(row)
    expect(first.missing.length).toBeGreaterThan(0)
    expect((await fire(main, row)).missing).toEqual([])
  })

  test('a fired row written back is (value, derivation), up to the head', async () => {
    const { node, ap, s, n, program } = await setup()
    const input = node([s('index'), n(3)])
    const row: FosPathElem = [ap([s('x'), s('index')]), input]
    const main = await program(node(row))
    const before = head(main)
    const done = (await fire(main, row)).at
    const [value] = done.up[0]?.row as FosPathElem
    expect(value).toBe(node([s('x'), n(3)]))
    const holder = (await cd(done, literals.number(done, -1)))[0] as Handle
    const right = into(holder, done.up[0]?.row as FosPathElem, 1)
    expect(await under(right, s('input'))).toEqual([input])
    expect(await under(right, s('value'))).toEqual([value])
    expect(head(main)).not.toBe(before)
  })

  test('application is relational: every entry under the projection is kept', async () => {
    const { node, ap, s, n, program } = await setup()
    const row: FosPathElem = [ap([s('x'), s('index')]), node([s('index'), n(3)], [s('index'), n(4)])]
    const main = await program(node(row))
    const { at } = await fire(main, row)
    expect((await under(at, s('x')))?.sort()).toEqual([n(3), n(4)].sort())
  })

  test('a left whose rules do not all meet is a constructor: stepping it changes nothing, and names what is unmet', async () => {
    const { node, ap, s, n, program } = await setup()
    const row: FosPathElem = [ap([s('x'), s('index')], [s('y'), s('other')]), node([s('index'), n(3)])]
    const main = await program(node(row))
    const stepped = await stepFetching(atRow(main, row))
    expect([stepped.row, stepped.pending, stepped.missing]).toEqual([row, [], []])
    expect(stepped.unmet?.map(u => u.at)).toEqual([s('other')])
  })

  test('a left with no rules never reads its right; a row with ∅ on the left is a rule like any other', async () => {
    const { node, ap, s, n, program } = await setup()
    const elsewhere = node([s('far'), n(9)])
    const nullary: FosPathElem = [ap(), elsewhere]
    const keyed: FosPathElem = [ap([E, s('index')]), node([s('index'), n(3)])]
    const main = await program(node(nullary, keyed), cid => cid !== elsewhere)
    const fired = await stepFetching(atRow(main, nullary))
    expect([fired.pending, fired.missing, fired.row[0]]).toEqual([[], [], E])
    const { at } = await fire(main, keyed)
    expect(await under(at, E)).toEqual([n(3)])
  })

  test('marking a fired row again applies its value to the input it kept, and its derivation chains by previous', async () => {
    const { node, ap, s, n, program } = await setup()
    // `a` leads to 1, and 1 leads to 5; the value `{ (7, 1) }`, marked again, projects 1 from the same input.
    const input = node([s('a'), n(1)], [n(1), n(5)])
    const row: FosPathElem = [ap([n(7), s('a')]), input]
    const main = await program(node(row))
    const first = await fire(main, row)
    const again = await remark(first.main, first.row)
    const second = await fire(again.main, again.row)
    expect(await under(second.at, n(7))).toEqual([n(5)])
    expect(await stepFetching(second.at)).toEqual({ row: second.row, pending: [], missing: [] })
    const d = await derivationOf(second.at)
    const [previous] = await cd(d as Handle, s('previous'))
    expect(await cd(previous as Handle, s('previous'))).toEqual([])
  })

  test('a read answers one key: rows whose keys are complete constructors other than it are never looked into', async () => {
    const { node, s, n, program, at } = await setup()
    const elsewhere = node([s('far'), n(9)])
    const main = await program(node([s('index'), n(3)], [s('other'), elsewhere]), cid => cid !== elsewhere)
    expect(await read(main, at(main, s('index')))).toEqual({ values: [n(3)], unknown: [], obligations: [], missing: [] })
  })

  test('a proof under the key satisfies a read: other rows\' lefts are opened only when the key has none', async () => {
    const { node, ap, s, n, program, at } = await setup()
    const pending = ap([s('index'), s('source')])
    const main = await program(node([s('index'), n(3)], [pending, node([s('source'), n(4)])]), cid => cid !== pending)
    expect(await read(main, at(main, s('index')))).toEqual({ values: [n(3)], unknown: [], obligations: [], missing: [] })
    const absent = await read(main, at(main, s('other')))
    expect(absent.missing.map(m => m.at)).toEqual([pending])
  })

  /**
   * A check carried all the way down, as a caller asking for a full verdict would: each open row needs one alternative
   * whose pairs below all check, each in the scopes of the claim.
   */
  async function verify(type: Handle, term: Handle, context: Handle = term): Promise<Checked['verdict']> {
    const checked = await check(type, term, context)
    if (checked.verdict !== 'undetermined' || checked.pending.length || checked.obligations.length || checked.missing.length) return checked.verdict
    for (const { row, alternatives } of checked.open) {
      let found = false
      for (const alternative of alternatives) {
        const verdicts = await Promise.all(below(type, term, row, alternative).map(pair => verify(pair.type, pair.term, context)))
        if (verdicts.every(v => v === 'ok')) { found = true; break }
      }
      if (!found) return 'mismatch'
    }
    return 'ok'
  }

  test('a record checks against a type of pattern rows: every type row has a witness, extra rows are fine, 1 takes any proof', async () => {
    const { node, s, n, program, at } = await setup()
    const type = node([s('name'), U], [s('age'), U])
    const term = node([s('name'), s('bob')], [s('age'), n(3)], [s('extra'), n(1)])
    const main = await program(node([s('type'), type], [s('term'), term]))
    const checked = await check(at(main, type), at(main, term))
    expect(checked.verdict).toBe('ok')
    expect(checked.witnessed.map(([, w]) => w).sort()).toEqual([[s('name'), s('bob')], [s('age'), n(3)]].sort())
    // With no row under `age`, the term's other rows are candidates whose left is checked next; `name` is not `age`.
    const short = await check(at(main, type), at(main, node([s('name'), s('bob')])))
    expect(short.open).toEqual([{ row: [s('age'), U], alternatives: [[s('name'), s('bob')]] }])
    expect(await verify(at(main, type), at(main, node([s('name'), s('bob')])))).toBe('mismatch')
    expect((await check(at(main, type), at(main, node([E, s('bob')])))).mismatched.sort()).toEqual([[s('name'), U], [s('age'), U]].sort())
    expect((await check(at(main, type), at(main, E))).verdict).toBe('mismatch')
    expect((await check(at(main, term), at(main, term))).verdict).toBe('ok')
  })

  test('against ∅ nothing checks; a tag { (name, 1) } takes any proof of its name; a node carrying (T, 1) proves T', async () => {
    const { node, s, program, at } = await setup()
    const T = node([s('a tag'), U])
    const main = await program(node())
    expect((await check(at(main, T), at(main, T))).verdict).toBe('ok')
    expect((await check(at(main, T), at(main, node([s('a tag'), s('x')])))).verdict).toBe('ok')
    expect((await check(at(main, node([s('name'), E])), at(main, node([s('name'), s('bob')])))).verdict).toBe('mismatch')
    const proof = await check(at(main, node([T, U])), at(main, node([T, U], [s('name'), s('bob')])))
    expect([proof.verdict, proof.witnessed]).toEqual(['ok', [[[T, U], [T, U]]]])
  })

  test('a key the term has no rows under is read from the assignments in the scopes enclosing it: one of several is enough', async () => {
    const { node, s, n, program, at } = await setup()
    const T = node([s('a tag'), U])
    const term = node([s('name'), s('bob')])
    const main = await program(node([T, n(1)], [T, n(2)], [s('term'), term]))
    const [atTerm] = await cd(main, s('term'))
    const assigned = await check(at(main, node([T, U])), atTerm as Handle)
    expect([assigned.verdict, assigned.witnessed.map(([, w]) => w).sort()]).toEqual(['ok', [[T, n(1)], [T, n(2)]].sort()])
    expect((await check(at(main, node([T, n(2)])), atTerm as Handle)).verdict).toBe('ok')
    const unassigned = await check(at(main, node([s('other'), U])), atTerm as Handle)
    expect(unassigned.open).toEqual([{ row: [s('other'), U], alternatives: [[s('name'), s('bob')]] }])
  })

  test('a term that declares a field unproved waits on it; one with a marked row that may fire into it waits on that row', async () => {
    const { node, ap, s, n, program, at } = await setup()
    const unproved = node([s('age'), E], [s('name'), s('bob')])
    // Fired, the row's left becomes `{ (x, 3) }`: the field the type asks for.
    const firing: FosPathElem = [ap([s('x'), s('index')]), node([s('index'), n(3)])]
    const main = await program(node([s('a'), unproved], [s('b'), node(firing)]))
    const declared = await check(at(main, node([s('age'), U])), at(main, unproved))
    expect([declared.verdict, declared.obligations.map(o => o.up[0]?.row)]).toEqual(['undetermined', [[s('age'), E]]])
    const pending = await check(at(main, node([node([s('x'), n(3)]), U])), at(main, node(firing)))
    expect([pending.verdict, pending.pending.map(u => u.up[0]?.row)]).toEqual(['undetermined', [firing]])
  })

  test('a literal as a type is a pattern: 3 holds every row of 1, so checks against it; 1 does not hold 3\'s', async () => {
    const { node, s, n, program, at } = await setup()
    const main = await program(node())
    expect(await verify(at(main, node([s('age'), n(1)])), at(main, node([s('age'), n(3)])))).toBe('ok')
    expect(await verify(at(main, node([s('age'), n(3)])), at(main, node([s('age'), n(1)])))).toBe('mismatch')
    expect(await verify(at(main, node([s('age'), n(3)])), at(main, node([s('age'), n(3)])))).toBe('ok')
    expect(await verify(at(main, node([s('name'), U])), at(main, node([s('names'), s('x')])))).toBe('ok')
    expect(await verify(at(main, node([s('names'), U])), at(main, node([s('name'), s('x')])))).toBe('mismatch')
  })

  test('a check answers one level; nested records and parameterized fields are checked by the pairs it leaves open', async () => {
    const { node, s, program, at } = await setup()
    const type = node([s('address'), node([s('city'), U])])
    const term = node([s('address'), node([s('city'), s('Oslo')], [s('zip'), s('0150')])])
    const main = await program(node())
    const checked = await check(at(main, type), at(main, term))
    expect([checked.verdict, checked.open.length]).toEqual(['undetermined', 1])
    expect(await verify(at(main, type), at(main, term))).toBe('ok')
    expect(await verify(at(main, type), at(main, node([s('address'), node([s('zip'), s('0150')])])))).toBe('mismatch')
    // A field asking for any alias is met by a field carrying a particular one.
    const aliased = node([s('alias'), U])
    const title = node([s('alias'), s('title')])
    expect(await verify(at(main, node([aliased, U])), at(main, node([title, s('Buy milk')])))).toBe('ok')
  })

  test('a check reads the term\'s rows under the type\'s fields first: another row\'s left is opened only when they have none', async () => {
    const { node, ap, s, n, program, at } = await setup()
    const elsewhere = ap([s('age'), s('source')])
    const term = node([s('age'), n(3)], [elsewhere, node([s('source'), n(4)])])
    const main = await program(node([s('term'), term]), cid => cid !== elsewhere)
    const [atTerm] = await cd(main, s('term'))
    expect((await check(at(main, node([s('age'), U])), atTerm as Handle)).verdict).toBe('ok')
    const absent = await check(at(main, node([s('other'), U])), atTerm as Handle)
    expect([absent.verdict, absent.missing.map(m => m.at)]).toEqual(['undetermined', [elsewhere]])
  })

  test('a list of strings is plain data: reading a position fires nothing', async () => {
    const { node, s, n, program, at } = await setup()
    const main = await program(node([n(0), s('x')], [n(1), s('y')], [n(2), s('z')]))
    expect(await read(main, at(main, n(1)))).toEqual({ values: [s('y')], unknown: [], obligations: [], missing: [] })
  })

  test('a read fires nothing: a marked row that may still become the key is unknown until it is fired', async () => {
    const { node, ap, s, n, program, at } = await setup()
    const row: FosPathElem = [ap([s('x'), s('index')]), node([s('index'), n(3)])]
    const key = node([s('x'), n(3)])
    const main = await program(node(row))
    expect((await read(main, at(main, key))).unknown.map(u => u.up[0]?.row)).toEqual([row])
    const { main: stepped } = await fire(main, row)
    const found = await read(stepped, at(stepped, key))
    expect([found.values.length, found.unknown]).toEqual([1, []])
  })

  test('what is written of a row that may still fire rules it out of a key without its continuations', async () => {
    const { node, ap, s, n, program, at } = await setup()
    const row: FosPathElem = [ap([s('x'), s('index')]), node([s('index'), n(3)])]
    const key = node([s('y'), n(3)])
    const main = await program(node(row))
    expect(await read(main, at(main, key))).toEqual({ values: [], unknown: [], obligations: [], missing: [] })
  })

  test('a step waits on rows of its input that may still fire into a projection, and on input not at hand', async () => {
    const { node, ap, s, n, program } = await setup()
    // the inner row may still fire into `{ (a, 1) }`, the projection the outer rule reads
    const projection = node([s('a'), n(1)])
    const inner: FosPathElem = [ap([s('a'), s('raw')]), node([s('raw'), n(1)])]
    const waitsOnRow: FosPathElem = [ap([s('x'), projection]), node(inner)]
    const missing = node([s('index'), n(4)])
    const waitsOnInput: FosPathElem = [ap([s('x'), s('index')]), missing]
    const main = await program(node(waitsOnRow, waitsOnInput), cid => cid !== missing)
    const onRow = await stepFetching(atRow(main, waitsOnRow))
    expect(onRow.row).toEqual(waitsOnRow)
    expect(onRow.pending.map(p => p.up[0]?.row)).toEqual([inner])
    // a pending handle is where to step next
    const fired = await stepFetching(onRow.pending[0] as Handle)
    expect(fired.row[0]).toBe(projection)
    const onInput = await stepFetching(atRow(main, waitsOnInput))
    expect(onInput.missing.map(m => m.at)).toEqual([missing])
  })

  test('provenance: the same row reached two ways is a sum, and counting is one evaluation of it', async () => {
    const { node, ap, s, n, program } = await setup()
    const viaA: FosPathElem = [s('x'), s('a')]
    const viaB: FosPathElem = [s('x'), s('b')]
    const a3: FosPathElem = [s('a'), n(3)]
    const b3: FosPathElem = [s('b'), n(3)]
    const row: FosPathElem = [ap(viaA, viaB), node(a3, b3)]
    const main = await program(node(row))
    const { at } = await fire(main, row)
    const p = await provenance(await derivationOf(at), [s('x'), n(3)])
    const key = (...vars: FosPathElem[]) => vars.map(pairOf).sort().join('|')
    expect(p).toEqual(new Map([[key(viaA, a3), 1], [key(viaB, b3), 1]]))
    expect(evaluate(p, { zero: 0, one: 1, plus: (x, y) => x + y, times: (x, y) => x * y, variable: () => 1 })).toBe(2)
  })

  test('persistence is a capability: a handle where nothing binds it keeps nothing', async () => {
    const { store } = await setup()
    const bare = attach(store.link, E, 'bare')
    const made = make(bare, [[literals.text(bare, 'new'), literals.number(bare, 2)]])
    const placed = await add(bare, [[literals.text(bare, 'holds'), made]])
    await persist(placed)
    const reader = attach(store.link, head(placed), 'reader')
    await store.grant(peer(reader), head(placed))
    expect(await rows(reader)).toBeUndefined()
  })

  test('running a constructor submits a task under the handle’s peer row and answers its holes; filling them fires it', async () => {
    const { node, s, n, program, at } = await setup()
    const constructor = node([s('x'), s('index')])
    const main = await program(node())
    const asked = await run(main, at(main, constructor))
    expect(asked.holes.map(hole => [hole.continuation, hole.projection.at, hole.filled])).toEqual([[s('x'), s('index'), false]])
    const [tasks, holding] = await Promise.all([-1, -2].map(k => cd(asked.task, literals.number(asked.task, k)))) as [Handle[], Handle[]]
    expect(await under(holding[0] as Handle, peer(main))).toEqual([tasks[0]?.at])
    const filled = await fill(asked.task, [[s('index'), n(3)]])
    expect(filled.holes).toEqual([])
    expect(await under(filled.task, s('x'))).toEqual([n(3)])
  })

  test('a row whose marked left is a handler’s node is a message: stepping it hands the row to the handler, which answers its replacement', async () => {
    const { node, s, n, program, at } = await setup()
    const main = await program(node())
    const capability = at(main, node([s('echo'), U])).at
    const echo = { receive: async (h: Handle): Promise<Stepped> => ({ row: [h.up[0]?.row[1] as string, E], pending: [], missing: [] }) }
    const bound = await register(main, capability, 'echo', echo)
    const message: FosPathElem = [mark(bound, primitive(bound, 'echo', capability)), node([s('said'), n(1)])]
    const sent = await add(bound, [message])
    expect((await read(sent, at(sent, s('anything')))).unknown.map(u => u.up[0]?.row)).toEqual([message])
    expect((await step(atRow(sent, message))).row).toEqual([message[1], E])
  })

  describe('rows read as (type, proof)', () => {
    test('task holes do not count empty obligations as filled and preserve their diagnostics', async () => {
      const { node, s, program, at } = await setup()
      const A = s('A'), B = s('B'), fn = node([B, A])
      const main = await program(node())
      const started = await run(main, at(main, fn))
      expect(started.unmet?.map(h => h.at)).toEqual([A])
      const waiting = await fill(started.task, [[A, E]])
      expect(waiting.holes.map(h => h.filled)).toEqual([false])
      expect(waiting.obligations?.map(h => h.up[0]?.row)).toEqual([[A, E]])
      const filled = await fill(waiting.task, [[A, s('first')], [A, s('second')], [A, E]])
      expect(filled.holes).toEqual([])
      expect(filled.obligations).toBeUndefined()
      expect((await under(filled.task, B))?.sort()).toEqual([s('first'), s('second')].sort())
    })

    test('partial parameters stay in the application until every one is supplied', async () => {
      const { node, s, n, program, at } = await setup()
      const A = s('A'), F = s('F'), G = s('G')
      const constructor = node([s('a'), A], [s('f'), F], [s('g'), G])
      const main = await program(node())
      const started = await run(main, at(main, constructor))
      const partial = await fill(started.task, [[A, n(1)], [F, E]])
      expect(partial.holes.filter(h => h.filled).map(h => h.projection.at)).toEqual([A])
      expect(partial.obligations?.map(h => h.up[0]?.row)).toEqual([[F, E]])
      expect(partial.unmet?.map(h => h.at)).toEqual([G])
      const supplied = await fill(partial.task, [[F, n(2)], [G, n(3)]])
      expect(supplied.holes).toEqual([])
      expect(await under(supplied.task, s('a'))).toEqual([n(1)])
    })

    test('filling a fired row marks it again, updates its kept input and preserves its derivation', async () => {
      const { node, s, n, program, at } = await setup()
      const constructor = node([s('out'), s('arg')])
      const main = await program(node())
      const started = await run(main, at(main, constructor))
      const first = await fill(started.task, [[s('arg'), at(started.task, s('next')).at]])
      const previous = await derivationOf(first.task)
      const second = await fill(first.task, [[s('next'), at(first.task, n(7)).at]])
      expect(await under(second.task, s('out'))).toEqual([n(7)])
      expect(await under((await derivationOf(second.task))!, s('previous'))).toEqual([previous!.at])
      // The retained input remains the source of parameters, not the evidence wrapper.
      const right = into((await cd(second.task, literals.number(second.task, -1)))[0]!, second.task.up[0]!.row, 1)
      expect(await under(right, s('next'))).toEqual([])
      // An application that initially inherited all inputs has no retained input
      // row yet; a later fill must create one without replacing its derivation.
      const inherited = await add(main, [[s('arg'), at(main, s('next')).at]])
      const fromScope = await run(inherited, at(inherited, constructor))
      expect(await under(fromScope.task, s('out'))).toEqual([s('next')])
      const resumed = await fill(fromScope.task, [[s('next'), at(fromScope.task, n(8)).at]])
      expect(await under(resumed.task, s('out'))).toEqual([n(8)])
      expect(await under((await derivationOf(resumed.task))!, s('previous'))).toEqual([(await derivationOf(fromScope.task))!.at])
    })

    test('a successful local match records its proof even when it preserves the constructor', async () => {
      const { node, s, program, at } = await setup()
      const A = s('A'), B = s('B'), constructor = node([B, A])
      const main = await program(node())
      const started = await run(main, at(main, constructor))
      const matched = await fill(started.task, [[A, A]])
      expect(await under((await derivationOf(matched.task))!, s('value'))).toEqual([constructor])
      expect((await stepFetching(matched.task)).row).toEqual(matched.task.up[0]!.row)
    })

    test('a dependent read waits on a constructor with empty input and ancestor-supplied parameters', async () => {
      const { node, ap, s, n, program, at } = await setup()
      const inner: FosPathElem = [ap([s('out'), s('arg')]), E]
      const target = node([s('out'), n(4)])
      const outer: FosPathElem = [ap([s('joined'), target]), node(inner)]
      const main = await program(node([s('arg'), n(4)], outer))
      const waiting = await stepFetching(atRow(main, outer))
      expect(waiting.pending.map(h => h.up[0]?.row)).toEqual([inner])
      const supplied = await stepFetching(waiting.pending[0]!)
      expect(supplied.row[0]).toBe(target)
    })

    test('composing an open constructor preserves its projections until their parameters are supplied', async () => {
      const { node, ap, s, n, program, at } = await setup()
      // The wrapper's continuation is the marked constructor, so what it composes is an application.
      const applied = ap([s('out'), s('capability')], [s('argument'), s('arg')])
      const input = node([s('arg'), n(1)])
      const wrapper: FosPathElem = [ap([applied, s('payload')]), node([s('payload'), input])]
      const main = await program(node([s('capability'), E], wrapper))
      const composed = await fire(main, wrapper)
      const inner: FosPathElem = [applied, input]
      const required = await stepFetching(atRow(composed.at, inner))
      expect(required.row).toEqual(inner)
      expect(required.obligations?.map(h => h.up[0]?.row)).toEqual([[s('capability'), E]])
      const expected = node([s('out'), n(2)], [s('argument'), n(1)])
      expect((await read(composed.at, at(composed.at, expected))).unknown.map(h => h.up[0]?.row)).toEqual([inner])
      const supplied = await fill(atRow(composed.at, inner), [[s('capability'), at(composed.at, n(2)).at]])
      const container = (await cd(supplied.task, literals.number(supplied.task, -1)))[0]!
      expect((await read(container, at(container, expected))).values).toHaveLength(1)
    })

    /**
     * Types are inert tags, `{ (name, 1) }`; `(T, p)` is a proof of T built from p; succ's rule `(Nat, Nat)` takes a
     * proof of Nat built from x to `(Nat, x)`, and `succ` here is marked: its application.
     */
    const vocabulary = (node: (...rows: FosPathElem[]) => string, s: (v: string) => string) => {
      const tag = (x: string) => node([s(x), U])
      const Nat = tag('Nat')
      return { tag, Nat, Bool: tag('Bool'), nil: tag('nil'), yes: tag('true'), succ: node([Nat, Nat], MARKER) }
    }
    /** Down from `h` along rows, reading each node on the way. */
    const down = async (h: Handle, ...steps: [FosPathElem, 0 | 1][]) => {
      let at = h
      for (const [row, side] of steps) { await rows(at); at = into(at, row, side) }
      await rows(at)
      return at
    }
    /** What a step's new left holds under `key`. */
    const gave = (h: Handle, stepped: Stepped, key: string) => heldUnder(draft(h, stepped.row[0]), key)
    /** Fires a row of `main` and writes it back: a handle at the node holding it. */
    const settle = async (main: Handle, row: FosPathElem) => (await fire(main, row)).main

    test('a node is a set of (left, right) rows down to ∅: row order means nothing, operand order does', async () => {
      const { node, s } = await setup()
      const [a, b] = [s('a'), s('b')]
      expect(node([a, b], [b, a])).toBe(node([b, a], [a, b]))
      expect(node([a, b], [a, b])).toBe(node([a, b]))
      expect(node([a, b])).not.toBe(node([b, a]))
      expect(node()).toBe(E)
    })

    test('a proof reads its enclosing scopes where they are, nearest first, and one shared node reads each scope it sits in', async () => {
      const { node, s, program } = await setup()
      const { tag, Nat, nil, succ } = vocabulary(node, s)
      const one = tag('one')
      const app: FosPathElem = [succ, E]
      const shared = node(app)
      const deep = node([s('k'), shared]), near = node([Nat, one], [s('k'), shared])
      const main = await program(node([Nat, nil], [s('deep'), deep], [s('near'), near]))
      const viaDeep = await down(main, [[s('deep'), deep], 1], [[s('k'), shared], 1], [app, 0])
      const viaNear = await down(main, [[s('near'), near], 1], [[s('k'), shared], 1], [app, 0])
      const [fromDeep, fromNear] = [await stepFetching(viaDeep), await stepFetching(viaNear)]
      expect(gave(main, fromDeep, Nat)).toEqual([nil])
      expect(gave(main, fromNear, Nat)).toEqual([one])
      // Nothing was copied in: the input its derivation records stays ∅.
      expect(heldUnder(draft(main, fromDeep.row[1]), s('input'))).toEqual([E])
    })

    test('an unproved declaration is not a proof: a reader waits on (Nat, ∅), while the nullary nil proves Nat', async () => {
      const { node, s, program } = await setup()
      const { Nat, nil, succ } = vocabulary(node, s)
      const app: FosPathElem = [succ, E]
      const unproved = node([Nat, E], [s('k'), node(app)]), proved = node([Nat, nil], [s('k'), node(app)])
      const main = await program(node([s('unproved'), unproved], [s('proved'), proved]))
      const waiting = await stepFetching(await down(main, [[s('unproved'), unproved], 1], [[s('k'), node(app)], 1], [app, 0]))
      expect(waiting.row).toEqual(app)
      expect(waiting.obligations?.map(o => o.up[0]?.row)).toEqual([[Nat, E]])
      const fired = await stepFetching(await down(main, [[s('proved'), proved], 1], [[s('k'), node(app)], 1], [app, 0]))
      expect(gave(main, fired, Nat)).toEqual([nil])
    })

    test('a proof using an unresolved capability stays open, waiting on it; supplying the capability discharges it', async () => {
      const { node, s, program } = await setup()
      const { tag } = vocabulary(node, s)
      const [F, A, a, f] = [tag('A -> B'), tag('A'), tag('a'), tag('f')]
      const q: FosPathElem = [node([s('out'), F], [s('arg'), A], MARKER), E]
      const holder = node(q)
      const main = await program(node([F, E], [A, a], [s('q'), holder]))
      const open = await stepFetching(await down(main, [[s('q'), holder], 1], [q, 0]))
      expect(open.row).toEqual(q)
      expect(open.obligations?.map(o => o.up[0]?.row)).toEqual([[F, E]])
      expect(open.unmet).toBeUndefined()
      const supplied = await replace(main, new Map([[pairOf([F, E]), [F, f]]]))
      const closed = await stepFetching(await down(supplied, [[s('q'), holder], 1], [q, 0]))
      expect(closed.obligations).toBeUndefined()
      expect([gave(main, closed, s('out')), gave(main, closed, s('arg'))]).toEqual([[f], [a]])
    })

    test('succ(succ(nil)) is built and checked by the same steps: each succ takes a proof of Nat and gives one', async () => {
      const { node, s, program } = await setup()
      const { Nat, nil, succ } = vocabulary(node, s)
      // The inner succ is given nil in its own input: with ∅ it would read the row it sits in, (Nat, thunk).
      const app: FosPathElem = [succ, node([Nat, nil])]
      const thunk = node(app)
      const outer: FosPathElem = [succ, node([Nat, thunk])]
      const two = node(outer)
      const main = await program(node([s('two'), two]))
      const at = await down(main, [[s('two'), two], 1], [outer, 1], [[Nat, thunk], 1])
      const inner = await stepFetching(atRow(at, app))
      expect(gave(main, inner, Nat)).toEqual([nil])
      const one = atRow(await replace(at, new Map([[pairOf(app), inner.row]])), inner.row)
      const [settledOne] = one.up[0]?.row as FosPathElem
      const top = (await cd(root(one), s('main')))[0] as Handle
      const twoNow = (await cd(top, s('two')))[0] as Handle
      const [outerNow] = held(twoNow) as FosPathElem[]
      const result = await stepFetching(atRow(twoNow, outerNow as FosPathElem))
      const [predecessor] = gave(main, result, Nat) as string[]
      expect(held(draft(main, predecessor as string))?.map(([l]) => l)).toEqual([settledOne])
      expect(heldUnder(draft(main, settledOne as string), Nat)).toEqual([nil])
    })

    test('succ(true) does not check: true is in scope, but as a proof of Bool, so succ’s Nat stays unmet', async () => {
      const { node, s, program } = await setup()
      const { Nat, Bool, yes, succ } = vocabulary(node, s)
      const app: FosPathElem = [succ, E]
      const direct: FosPathElem = [succ, node([Bool, yes])]
      const main = await program(node([Bool, yes], [s('bad'), node(app)], direct))
      for (const h of [await down(main, [[s('bad'), node(app)], 1], [app, 0]), atRow(main, direct)]) {
        const stepped = await stepFetching(h)
        expect(stepped.row).toEqual(h.up[0]?.row)
        expect(stepped.unmet?.map(u => u.at)).toEqual([Nat])
      }
    })

    test('a proof needing two pending siblings waits on both; they fire independently, in either order, to the same head', async () => {
      const { node, ap, s, n, program } = await setup()
      const rowA: FosPathElem = [ap([s('ka'), s('src')]), node([s('src'), n(1)])]
      const rowB: FosPathElem = [ap([s('kb'), s('src')]), node([s('src'), n(2)])]
      const [valueA, valueB] = [node([s('ka'), n(1)]), node([s('kb'), n(2)])]
      const rowC: FosPathElem = [ap([s('x'), valueA], [s('y'), valueB]), E]
      const body = node(rowA, rowB, rowC)
      const [first, second] = [await program(body), await program(body)]
      const waiting = await stepFetching(atRow(first, rowC))
      expect(waiting.pending.map(p => pairOf(p.up[0]?.row as FosPathElem)).sort()).toEqual([pairOf(rowA), pairOf(rowB)].sort())
      expect((await stepFetching(atRow(first, rowA))).pending).toEqual([])
      const ab = await settle(await settle(first, rowA), rowB)
      const ba = await settle(await settle(second, rowB), rowA)
      expect(head(ab)).toBe(head(ba))
      const joined = await stepFetching(atRow(ab, rowC))
      expect(joined.pending).toEqual([])
      expect(gave(ab, joined, s('x'))).toHaveLength(1)
      expect(gave(ab, joined, s('y'))).toHaveLength(1)
    })

    test('repeated applications obey local rules on each requested step', async () => {
      const { node, ap, s, program } = await setup()
      const loop: FosPathElem = [ap([s('x'), s('a')]), node([s('a'), s('b')], [s('b'), s('a')])]
      const main = await program(node(loop))
      const once = await fire(main, loop)
      const marked = await remark(once.main, once.row)
      const again = await fire(marked.main, marked.row)
      expect(await under(again.at, s('x'))).toEqual([s('a')])
      const markedAgain = await remark(again.main, again.row)
      const third = await fire(markedAgain.main, markedAgain.row)
      expect(await under(third.at, s('x'))).toEqual([s('b')])
      expect(await under((await derivationOf(third.at))!, s('previous'))).toEqual([(await derivationOf(again.at))!.at])
    })

    test('scope is recursive: a row may take its proof from the row it sits in, and its derivation records that', async () => {
      const { node, s, program } = await setup()
      const { Nat, succ } = vocabulary(node, s)
      const app: FosPathElem = [succ, E]
      const own: FosPathElem = [Nat, node(app)]
      const main = await program(node(own))
      const self = await stepFetching(await down(main, [own, 1], [app, 0]))
      expect(gave(main, self, Nat)).toEqual([node(app)])
      const fired = await fire(await down(main, [own, 1]), app)
      expect(await under((await derivationOf(fired.at))!, s('recursive'))).toEqual([node(own)])
    })
  })
})
