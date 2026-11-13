/** Proposed local edits and approvals are graph evidence. All navigation/writes use the supplied attachment handle. */
import { encodeComputation } from './computation'
import { add, into, make, peer, rows, scoped, set, tags, under, type Handle } from './graph'
import { elements, field, hasType, key, record, sequence } from './graph-records'

async function requireHistory(h: Handle) {
  if (!await hasType(h, 'edit-history')) throw new Error('Expected an edit history')
}
async function ids(h: Handle, name: string) { return (await elements(await field(h, name))).map(item => item.at) }
/** The recorded entry `cid` of the history's list `name`, reached through the list. */
async function entry(h: Handle, name: string, cid: string) {
  const found = (await elements(await field(h, name))).find(item => item.at === cid)
  if (!found) throw new Error(`Missing recorded ${name.replace(/s$/, '')}`)
  return found
}
/** Replaces fields of the history; the write is refused when the history changed since this handle read it. */
async function update(h: Handle, changes: Record<string, string>): Promise<Handle> {
  const keys = new Set(Object.keys(changes).map(name => key(h, name)))
  return set(h, make(h, [
    ...(await rows(h) ?? []).filter(([k]) => !keys.has(k)),
    ...Object.entries(changes).map(([name, value]): [string, string] => [key(h, name), value]),
  ]))
}

/** The caller supplies an occurrence/slot identity; making graph nodes alone does not constitute an introduction. */
export async function createHistory(h: Handle, slot: string, initial: string, source: string): Promise<Handle> {
  if ((await under(h, slot))?.length) throw new Error('History slot is already occupied')
  const scope = await scoped(h, key(h, 'scope'))
  if (scope.length !== 1) throw new Error('An edit history requires one scope identity')
  const intro = encodeComputation(h, { kind: 'intro', actor: peer(h), scope: scope[0]!, subject: initial, source, previous: tags.empty })
  const first = record(h, 'initial-commit', { value: initial, evidence: intro })
  const history = record(h, 'edit-history', {
    cursor: first, commits: sequence(h, [first]), proposals: sequence(h, []), approvals: sequence(h, []),
    movements: sequence(h, []),
  })
  const parent = await add(h, [[slot, history]])
  return into(parent, [slot, history], 1)
}

export async function currentValue(h: Handle): Promise<Handle> {
  await requireHistory(h)
  return field(await field(h, 'cursor'), 'value')
}

export async function proposeEdit(h: Handle, next: string, source: string): Promise<{ history: Handle; proposal: string }> {
  await requireHistory(h)
  const scope = await scoped(h, key(h, 'scope'))
  if (scope.length !== 1) throw new Error('Proposal requires one scope identity')
  const before = await field(h, 'cursor')
  const intro = encodeComputation(h, {
    kind: 'intro', actor: peer(h), scope: scope[0]!, subject: next, source, previous: (await field(before, 'value')).at,
  })
  const proposal = record(h, 'edit-proposal', { before: before.at, value: next, evidence: intro })
  return { history: await update(h, { proposals: sequence(h, [...await ids(h, 'proposals'), proposal]) }), proposal }
}

/** Local approval is an explicit host action. Imported approval claims must pass a verifier before calling commit. */
export async function approveEdit(h: Handle, proposal: string, source: string): Promise<{ history: Handle; approval: string }> {
  await requireHistory(h)
  if (!(await ids(h, 'proposals')).includes(proposal)) throw new Error('Proposal does not belong to this history')
  const approval = record(h, 'local-edit-approval', { proposal, actor: peer(h), source })
  return { history: await update(h, { approvals: sequence(h, [...await ids(h, 'approvals'), approval]) }), approval }
}

export async function commitEdit(h: Handle, proposal: string, approval: string): Promise<Handle> {
  await requireHistory(h)
  if (!(await ids(h, 'proposals')).includes(proposal) || !(await ids(h, 'approvals')).includes(approval)) throw new Error('Missing recorded proposal or approval')
  const approved = await entry(h, 'approvals', approval)
  if (!await hasType(approved, 'local-edit-approval') || (await field(approved, 'proposal')).at !== proposal ||
      (await field(approved, 'actor')).at !== peer(h)) throw new Error('Approval requires verification for this actor and proposal')
  const proposed = await entry(h, 'proposals', proposal), before = await field(proposed, 'before')
  if (before.at !== (await field(h, 'cursor')).at) throw new Error('Stale proposal: current commit changed')
  const existing = await ids(h, 'commits')
  for (const commit of await elements(await field(h, 'commits'))) if (await hasType(commit, 'edit-commit') && (await field(commit, 'proposal')).at === proposal) {
    throw new Error('This proposal was already committed; use redo')
  }
  const commit = record(h, 'edit-commit', { previous: before.at, value: (await field(proposed, 'value')).at, proposal, approval })
  return update(h, { cursor: commit, commits: sequence(h, [...existing, commit]) })
}

async function move(h: Handle, cursor: string, action: string, source: string) {
  const event = record(h, action, { before: (await field(h, 'cursor')).at, after: cursor, actor: peer(h), source })
  return update(h, { cursor, movements: sequence(h, [...await ids(h, 'movements'), event]) })
}

/** Undo moves a graph-state cursor. It dispatches no compensating or repeated external effects. */
export async function undoEdit(h: Handle, source: string): Promise<Handle> {
  await requireHistory(h)
  const cursor = await field(h, 'cursor')
  if (!await hasType(cursor, 'edit-commit')) return h
  return move(h, (await field(cursor, 'previous')).at, 'undo', source)
}

export async function redoChoices(h: Handle): Promise<string[]> {
  await requireHistory(h)
  const cursor = (await field(h, 'cursor')).at
  const choices: string[] = []
  for (const commit of await elements(await field(h, 'commits'))) {
    if (await hasType(commit, 'edit-commit') && (await field(commit, 'previous')).at === cursor) choices.push(commit.at)
  }
  return choices
}

/** Selecting a successor is explicit; divergent histories never choose a redo by row order. */
export async function redoEdit(h: Handle, commit: string, source: string): Promise<Handle> {
  if (!(await redoChoices(h)).includes(commit)) throw new Error('Commit is not a redo candidate')
  return move(h, commit, 'redo', source)
}
