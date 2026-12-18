/** @vitest-environment node */
import { GraphWorkbench } from '../../web/src/graph-workbench'
import { browserAttachment } from '../../web/src/handle-storage'

vi.setConfig({ testTimeout: 180000 })

function setup() {
  const saved = new Map<string, string>()
  const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { saved.set(key, value) } }
  let identity = 0
  return () => new GraphWorkbench(browserAttachment(storage), () => `test occurrence ${++identity}`)
}

test('UI edits, results, and undo/redo survive closing and reopening the attachment', async () => {
  const reopen = setup()
  const initial = await reopen().load()
  const sources = { markdown: 'Hello {name}', yaml: 'name: Grace' }
  expect(await reopen().run(sources)).toEqual([{ state: 'answered', text: 'Hello Grace' }])
  expect(await reopen().load()).toEqual(sources)
  expect(await reopen().evidenceCounts()).toEqual({ proposals: 1, approvals: 1, commits: 2 })
  const graph = await reopen().graph()
  expect(graph.nodes.some(n => n.label === 'intro')).toBe(true)
  expect(graph.nodes.some(n => n.label === 'answer')).toBe(true)
  expect(graph.nodes.some(n => n.label === '"Hello Grace"')).toBe(true)
  expect(graph.nodes.filter(n => n.label.startsWith('Peer: ')).map(n => n.label).sort()).toEqual([
    'Peer: Attachment host', 'Peer: evaluator', 'Peer: markdown', 'Peer: ui', 'Peer: yaml',
  ])
  expect(await reopen().undo()).toEqual(initial)
  const options = await reopen().redoOptions()
  expect(options).toHaveLength(1)
  expect(await reopen().redo(options[0]!.commit)).toEqual(sources)
  expect(await reopen().run(sources)).toEqual([{ state: 'answered', text: 'Hello Grace' }])
  expect(await reopen().evidenceCounts()).toEqual({ proposals: 1, approvals: 1, commits: 2 })
})

test('one live workbench uses its peer handles for frontmatter, routing policies and result delivery', async () => {
  const wb = setup()()
  await wb.load()
  const topology = await wb.routing()
  expect(topology.peers.map(p => p.name).sort()).toEqual(['evaluator', 'markdown', 'ui', 'yaml'])
  const formatter = topology.routes.find(r => r.name === 'format-text')!
  await wb.chooseRoute(formatter.capability, formatter.offers[0]!.id)
  expect((await wb.routing()).routes.find(r => r.name === 'format-text')!.selected).toBe(formatter.offers[0]!.id)
  expect(await wb.run({ markdown: '---\nname: Front\n---\nHi {name}', yaml: 'name: Default' })).toEqual([{ state: 'answered', text: 'Hi Front' }])
  const delivered = await wb.routing()
  expect(delivered.peers.every(p => p.inbox > 0 && p.outbox > 0)).toBe(true)
  await wb.chooseRoute(formatter.capability)
  expect((await wb.routing()).routes.find(r => r.name === 'format-text')!.selected).toBeUndefined()
})

test('a new edit after undo retains both redo choices across reload', async () => {
  const reopen = setup()
  await reopen().load()
  const a = { markdown: '{name}', yaml: 'name: Ada' }
  const b = { markdown: '{name}', yaml: 'name: Grace' }
  await reopen().run(a)
  await reopen().undo()
  await reopen().run(b)
  await reopen().undo()
  const choices = await reopen().redoOptions()
  expect(choices.map(c => c.sources.yaml).sort()).toEqual(['name: Ada', 'name: Grace'])
  expect(await reopen().redo(choices.find(c => c.sources.yaml === a.yaml)!.commit)).toEqual(a)
})
