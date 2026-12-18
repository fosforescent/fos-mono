/** @vitest-environment node */
import { attach, head, literals, make, set, tags } from './graph'
import { inspectGraph } from '../../web/src/graph-inspection'

test('inspection retains every operand, shared node, and literal internals without changing the head', async () => {
  let h = attach(undefined, tags.empty, 'inspect')
  const word = literals.text(h, 'Hello')
  const shared = make(h, [[word, tags.empty]])
  h = await set(h, make(h, [[shared, word], [word, shared]]))
  const before = head(h)
  const snapshot = await inspectGraph(h)
  expect(head(h)).toBe(before)
  const root = snapshot.nodes[snapshot.root]!
  expect(root.rows).toHaveLength(2)
  const [[a, b], [c, d]] = root.rows
  expect(a).toBe(d); expect(b).toBe(c)
  const wordNode = snapshot.nodes.find(n => n.label === '"Hello"')!
  expect(wordNode.rows).toHaveLength(6)
  expect(snapshot.nodes.some(n => n.label === 'empty')).toBe(true)
  expect(snapshot.nodes.some(n => n.label === '72')).toBe(true)
  for (const node of snapshot.nodes) for (const id of node.rows.flat()) expect(snapshot.nodes[id]).toBeDefined()
})

test('unavailable references remain visible and are not confused with empty nodes', async () => {
  let h = attach(undefined, tags.empty, 'inspect')
  const other = attach(undefined, tags.empty, 'elsewhere')
  const missing = literals.text(other, 'not locally available')
  h = await set(h, make(h, [[tags.empty, missing]]))
  const snapshot = await inspectGraph(h)
  expect(snapshot.nodes.filter(n => !n.available)).toHaveLength(1)
  expect(snapshot.nodes.find(n => n.label === 'empty')!.available).toBe(true)
})
