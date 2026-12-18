/** @vitest-environment node */
import { add, attach, literals, tags, value } from './graph'
import { elements, field, key } from './graph-records'
import { approveEdit, commitEdit, createHistory, currentValue, proposeEdit, redoChoices, redoEdit, undoEdit } from './edit-history'

async function setup() {
  let h = attach(undefined, tags.empty, 'ui-peer')
  const text = (s: string) => literals.text(h, s)
  h = await add(h, [[key(h, 'scope'), text('scope')]])
  return { history: await createHistory(h, text('history slot'), text('original'), text('create action')), text }
}

test('proposals do not edit the current value; approval/commit and undo/redo keep all evidence', async () => {
  const { history, text } = await setup()
  const proposal = await proposeEdit(history, text('edited'), text('UI input'))
  expect(await value(await currentValue(proposal.history))).toBe('original')
  const approval = await approveEdit(proposal.history, proposal.proposal, text('UI approval'))
  const committed = await commitEdit(approval.history, proposal.proposal, approval.approval)
  expect(await value(await currentValue(committed))).toBe('edited')
  const undone = await undoEdit(committed, text('undo click'))
  expect(await value(await currentValue(undone))).toBe('original')
  const choices = await redoChoices(undone)
  expect(choices).toHaveLength(1)
  const redone = await redoEdit(undone, choices[0]!, text('redo click'))
  expect(await value(await currentValue(redone))).toBe('edited')
  expect(await elements(await field(redone, 'proposals'))).toHaveLength(1)
  expect(await elements(await field(redone, 'approvals'))).toHaveLength(1)
  expect(await elements(await field(redone, 'commits'))).toHaveLength(2)
  expect(await elements(await field(redone, 'movements'))).toHaveLength(2)
})

test('a stale handle cannot overwrite a committed state, and missing approvals cannot commit', async () => {
  const { history, text } = await setup()
  const proposal = await proposeEdit(history, text('edited'), text('edit'))
  await expect(commitEdit(proposal.history, proposal.proposal, text('invented approval'))).rejects.toThrow(/approval/)
  const approved = await approveEdit(proposal.history, proposal.proposal, text('approve'))
  const committed = await commitEdit(approved.history, proposal.proposal, approved.approval)
  await expect(proposeEdit(history, text('stale edit'), text('edit again'))).rejects.toThrow(/Stale/)
  expect(await value(await currentValue(committed))).toBe('edited')
})

test('undo followed by a new edit preserves both redo branches without selecting one', async () => {
  const { history, text } = await setup()
  const p = await proposeEdit(history, text('first branch'), text('first'))
  const a = await approveEdit(p.history, p.proposal, text('approve first'))
  const one = await commitEdit(a.history, p.proposal, a.approval)
  const back = await undoEdit(one, text('back'))
  const q = await proposeEdit(back, text('second branch'), text('second'))
  const b = await approveEdit(q.history, q.proposal, text('approve second'))
  const two = await commitEdit(b.history, q.proposal, b.approval)
  const again = await undoEdit(two, text('back again'))
  expect(await redoChoices(again)).toHaveLength(2)
})
