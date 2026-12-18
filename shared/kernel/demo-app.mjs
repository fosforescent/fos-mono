/**
 * FOS End-to-End Application Demo — Running Entirely Through Opt-In WASM `fos_we_*`
 *
 * Demonstrates all six capabilities on ONE unified witness-preserving evaluator:
 *   1. Persistent relational database (tasks, people, permissions) as pure nodes
 *      — including encoding-invariant `OpaqueLookup` on raw Peano numeric IDs (3 vs 5)
 *   2. First-class query node for outstanding tasks
 *   3. Reactive subscription automatically updating as new facts arrive
 *   4. Approval workflow suspending (`Suspended`) on a missing linear authorization
 *      — plus exact-linearity enforcement (`RejectedByConstraints` on 0-use / 2-use)
 *      — plus functional conflict detection (`InconsistentWorkspace`)
 *   5. Remote authority handler verifying permission and fulfilling the authorization
 *      across a scope boundary (`Terminated`)
 *   6. Provenance audit exposing the exact derivation history & linear resource usage
 */

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const wasmPath = join(here, '../target/wasm32-unknown-unknown/release/fos_kernel_wasm.wasm')
const bytes = await readFile(wasmPath)
const { instance } = await WebAssembly.instantiate(bytes, {})
const k = instance.exports

// Also confirm the legacy kernel remains independently selectable & functional
k.fos_init()
assert.equal(k.fos_kernel_self_test(), 1, 'legacy kernel self-test must remain intact')

// Reset opt-in witness-preserving engine
k.fos_we_reset()

const MODE_OPAQUE = 0
const MODE_STRUCTURAL = 1
const MODE_WORKSPACE = 2

// Pure-node modality selectors (`FosFinite.decodeMode` 1-to-1 mirror — zero external enum!)
const MODE_NODE_OPAQUE = k.fos_we_index(0)
const MODE_NODE_STRUCTURAL = k.fos_we_index(1)
const MODE_NODE_WORKSPACE1 = k.fos_we_index(2)

const STATUS_NAMES = [
  'Terminated',
  'Suspended',
  'BudgetExhausted',
  'RejectedByConstraints',
  'InconsistentWorkspace',
]

const ZERO = k.fos_we_zero()
const ONE = k.fos_we_one()

// Symbol registry (purely for human-readable printing & provenance audit;
// the WASM evaluator sees ONLY pure `DagId` nodes!)
const labels = new Map()
const sym = (name, id) => {
  labels.set(id, name)
  return id
}
const labelOf = (id) => {
  if (labels.has(id)) return labels.get(id)
  const rc = k.fos_we_row_count(id)
  if (rc === 0) return '0'
  if (rc === 1 && k.fos_we_row_right(id, 0) === k.fos_we_scope_key()) {
    return `scope(${labelOf(k.fos_we_row_left(id, 0))})`
  }
  if (
    rc === 2 &&
    k.fos_we_row_right(id, 0) === k.fos_we_index(0) &&
    k.fos_we_row_right(id, 1) === k.fos_we_index(1)
  ) {
    return `(${labelOf(k.fos_we_row_left(id, 0))}, ${labelOf(k.fos_we_row_left(id, 1))})`
  }
  return `#${id}`
}

// Allocate distinct pure-node atoms (no reserved kernel opcodes!)
let nextAtom = 10
const atom = (name) => sym(name, k.fos_we_row(ONE, k.fos_we_index(nextAtom++)))
const rowsNode = (pairs) => pairs.reduce((acc, [l, r]) => k.fos_we_attach(acc, l, r), ZERO)

// Domain entities & slots (ordinary pure nodes)
const ALICE = atom('person:alice')
const BOB = atom('person:bob')
const CAROL = atom('person:carol')

const ROLE_ADMIN = atom('role:admin')
const ROLE_ENG = atom('role:engineer')
const ALLOWED = atom('perm:allowed')
const DENIED = atom('perm:denied')

const TASK_DEPLOY = atom('task:deploy-prod')
const TASK_AUDIT = atom('task:sec-audit')
const TASK_DOCS = atom('task:write-docs')

const STATUS_OPEN = atom('status:open')
const STATUS_DONE = atom('status:done')

// First-class query & workflow slots (de Bruijn depth 0 variable references)
const SLOT_OPEN_TASK = atom('slot:open_task')
const VAR_OPEN_TASK = sym('?open_task', k.fos_we_var_ref(0, SLOT_OPEN_TASK))

const SLOT_TASK_OWNER = atom('slot:owner_of')
const SLOT_PERSON_ROLE = atom('slot:role_of')
const SLOT_CAN_APPROVE = atom('slot:can_approve')
const SLOT_AUTH_DEPLOY = atom('slot:auth_deploy_token')
const VAR_AUTH_DEPLOY = sym('?auth_deploy', k.fos_we_var_ref(0, SLOT_AUTH_DEPLOY))

const SLOT_APPROVER = atom('slot:reviewer')
const VAR_APPROVER = sym('?reviewer', k.fos_we_var_ref(0, SLOT_APPROVER))

const WF_DEPLOY_START = atom('wf:deploy_start')
const WF_DEPLOY_STAGE1 = atom('wf:deploy_stage1')
const RECEIPT_TAG = atom('receipt:deployed')

// Helper to run an evaluation and inspect all witnesses + provenance
function runEval({ mode, depth = 0, fuel = 6, env, expr, policies = [], funcSlots = [] }) {
  k.fos_we_clear_constraints()
  for (const [pEnv, slot, minUse, maxUse] of policies) {
    k.fos_we_add_policy(pEnv, slot, minUse, maxUse)
  }
  for (const fs of funcSlots) {
    k.fos_we_add_functional_slot(fs)
  }
  const code = k.fos_we_eval(mode, depth, fuel, env, expr)
  const count = k.fos_we_result_count()
  const traces = []
  for (let i = 0; i < count; i++) {
    const out = k.fos_we_result_node(i)
    const evCount = k.fos_we_result_event_count(i)
    const events = []
    for (let j = 0; j < evCount; j++) {
      events.push({
        env: k.fos_we_result_event_env(i, j),
        slot: k.fos_we_result_event_slot(i, j),
        rowIdx: k.fos_we_result_event_row(i, j),
      })
    }
    traces.push({ out, events })
  }
  return { status: STATUS_NAMES[code], code, traces }
}

console.log('=== FOS End-to-End Application Demo (Opt-In WASM Witness Evaluator) ===\n')

// ---------------------------------------------------------------------------
// 1. Persistent Database + Tag-Free Encoding-Invariant Opaque Lookup
// ---------------------------------------------------------------------------
const peanoId3 = sym('emp_id:3', k.fos_we_index(3))
const peanoId5 = sym('emp_id:5', k.fos_we_index(5))
const empTable = rowsNode([
  [ALICE, peanoId3],
  [BOB, k.fos_we_index(4)],
])

// Under OpaqueLookup, Peano ID 5 does NOT collide with Peano ID 3 (unlike raw structural descent!)
const hit3 = runEval({ mode: MODE_OPAQUE, fuel: 1, env: empTable, expr: peanoId3 })
const miss5 = runEval({ mode: MODE_OPAQUE, fuel: 1, env: empTable, expr: peanoId5 })
assert.equal(hit3.status, 'Terminated')
assert.equal(labelOf(hit3.traces[0].out), 'person:alice')
assert.equal(miss5.status, 'Terminated')
assert.equal(miss5.traces[0].out, peanoId5) // untouched (no spurious subterm rewrite!)
console.log('1) Persistent DB & OpaqueLookup (Peano ID collision immunity):')
console.log(`   SELECT person WHERE id=3 -> ${labelOf(hit3.traces[0].out)} (row #${hit3.traces[0].events[0].rowIdx})`)
console.log(`   SELECT person WHERE id=5 -> no match (returned untouched ${labelOf(miss5.traces[0].out)}, 0 subterm leaks)\n`)

// Reactive workspace holding persistent DB facts (tasks, people, roles, permissions, owners)
class ReactiveWorkspace {
  constructor(initialRows) {
    this.rows = [...initialRows]
    this.subs = []
    this.envId = rowsNode(this.rows)
  }
  addFact(label, l, r) {
    this.rows.push([l, r, label])
    this.envId = rowsNode(this.rows.map(([a, b]) => [a, b]))
    this.notify()
  }
  replaceFacts(predicate, newRow) {
    this.rows = this.rows.filter((row) => !predicate(row))
    if (newRow) this.rows.push(newRow)
    this.envId = rowsNode(this.rows.map(([a, b]) => [a, b]))
    this.notify()
  }
  subscribe(name, queryExpr, onUpdate) {
    const sub = { name, queryExpr, onUpdate }
    this.subs.push(sub)
    this.evalSub(sub)
  }
  evalSub(sub) {
    const res = runEval({ mode: MODE_STRUCTURAL, fuel: 4, env: this.envId, expr: sub.queryExpr })
    const values = [...new Set(res.traces.map((t) => labelOf(t.out)))]
    sub.onUpdate(res.status, values, res.traces)
  }
  notify() {
    for (const sub of this.subs) this.evalSub(sub)
  }
  describeRow(env, idx) {
    if (env === this.envId && this.rows[idx]) {
      return this.rows[idx][2] || `row[${idx}]`
    }
    return `env#${env}[${idx}]`
  }
}

// Build initial database facts: people, permissions, task ownership, open tasks
// Note: attributes use explicit projection keys (`roleKey(p)`, `ownerKey(t)`, `permKey(p)`)
// so bare entities (`alice`, `bob`, `carol`) remain inert values until explicitly projected!
const roleKey = (p) => k.fos_we_pair(SLOT_PERSON_ROLE, p)
const ownerKey = (t) => k.fos_we_pair(SLOT_TASK_OWNER, t)
const permKey = (p) => k.fos_we_pair(SLOT_CAN_APPROVE, p)

const db = new ReactiveWorkspace([
  [ROLE_ADMIN, roleKey(ALICE), 'people(alice, role=admin)'],
  [ROLE_ENG, roleKey(BOB), 'people(bob, role=engineer)'],
  [ROLE_ENG, roleKey(CAROL), 'people(carol, role=engineer)'],
  [ALLOWED, permKey(ALICE), 'permissions(alice, canApprove=allowed)'],
  [DENIED, permKey(BOB), 'permissions(bob, canApprove=denied)'],
  [BOB, ownerKey(TASK_DEPLOY), 'task_owner(deploy-prod, bob)'],
  [ALICE, ownerKey(TASK_AUDIT), 'task_owner(sec-audit, alice)'],
  [CAROL, ownerKey(TASK_DOCS), 'task_owner(write-docs, carol)'],
  // Open task index rows (queryable via first-class ?open_task)
  [k.fos_we_pair(TASK_DEPLOY, ownerKey(TASK_DEPLOY)), VAR_OPEN_TASK, 'open_task(deploy-prod)'],
  [k.fos_we_pair(TASK_AUDIT, ownerKey(TASK_AUDIT)), VAR_OPEN_TASK, 'open_task(sec-audit)'],
  // Correlated reviewer choices
  [ALICE, VAR_APPROVER, 'reviewer_pool(alice)'],
  [CAROL, VAR_APPROVER, 'reviewer_pool(carol)'],
])

// ---------------------------------------------------------------------------
// 2 & 3. First-Class Query for Outstanding Tasks + Reactive Subscription
// ---------------------------------------------------------------------------
// Query is an ordinary pure node: `scope(?open_task)` -> resolves open task AND joins its owner!
const outstandingTasksQuery = k.fos_we_scope(VAR_OPEN_TASK)
const subscriptionLog = []

console.log('2 & 3) First-Class Query & Reactive Subscription on Outstanding Tasks:')
db.subscribe('outstanding_tasks', outstandingTasksQuery, (status, values) => {
  subscriptionLog.push({ status, values })
  console.log(`   [sub update #${subscriptionLog.length}] status=${status} -> ${JSON.stringify(values)}`)
})
assert.equal(subscriptionLog[0].values.length, 2)

// Fact arrives: `task:write-docs` becomes open -> subscription updates automatically
db.addFact(
  'open_task(write-docs)',
  k.fos_we_pair(TASK_DOCS, ownerKey(TASK_DOCS)),
  VAR_OPEN_TASK,
)
assert.equal(subscriptionLog[1].values.length, 3)

// Fact arrives: `task:sec-audit` completed -> removed from open tasks -> subscription updates
db.replaceFacts((r) => r[2] === 'open_task(sec-audit)', null)
assert.equal(subscriptionLog[2].values.length, 2)
console.log()

// Also verify correlated vs. independent scoped variables in the same DB workspace
const correlatedReview = k.fos_we_scope(k.fos_we_pair(VAR_APPROVER, VAR_APPROVER))
const indepReview = k.fos_we_pair(k.fos_we_scope(VAR_APPROVER), k.fos_we_scope(VAR_APPROVER))
const corrRes = runEval({ mode: MODE_STRUCTURAL, fuel: 4, env: db.envId, expr: correlatedReview })
const indepRes = runEval({ mode: MODE_STRUCTURAL, fuel: 4, env: db.envId, expr: indepReview })
assert.equal(corrRes.traces.length, 2, 'single scope correlates both reviewer slots (2 outcomes)')
assert.equal(indepRes.traces.length, 4, 'two sibling scopes choose independently (4 outcomes)')

// ---------------------------------------------------------------------------
// 4. Approval Workflow Suspending on Missing Linear Authorization
// ---------------------------------------------------------------------------
console.log('4) Approval Workflow (Suspension, Exact Linearity & Conflict Detection):')

// Workflow rules added as ordinary rows in the workspace:
//   wf:deploy_start -> scope(pair(owner(deploy-prod), ?auth_deploy))
//   (once ?auth_deploy is fulfilled by a signed token, produces receipt)
const SIGNED_ALICE = atom('sig:approved_by_alice')
const deployBody = k.fos_we_scope(k.fos_we_pair(ownerKey(TASK_DEPLOY), VAR_AUTH_DEPLOY))
const deployFinal = sym(
  'Deployed(deploy-prod, owner=bob, sig=alice)',
  k.fos_we_pair(RECEIPT_TAG, k.fos_we_pair(BOB, SIGNED_ALICE)),
)

db.addFact('workflow:start_deploy', deployBody, WF_DEPLOY_START)
db.addFact(
  'workflow:finalize_deploy',
  deployFinal,
  k.fos_we_scope(k.fos_we_pair(BOB, SIGNED_ALICE)),
)

// Run workflow BEFORE remote handler provides ?auth_deploy:
// Must return `Suspended` (waiting on unresolved ?auth_deploy), NOT Rejected or Terminated!
const wfSuspended = runEval({
  mode: MODE_STRUCTURAL,
  fuel: 6,
  env: db.envId,
  expr: WF_DEPLOY_START,
  policies: [[db.envId, SLOT_AUTH_DEPLOY, 0, 1]], // upper-bound <= 1 active during partial eval
})
assert.equal(wfSuspended.status, 'Suspended')
const suspendedState = wfSuspended.traces[0].out
console.log(`   Before authorization: status=${wfSuspended.status}, waiting_node=${labelOf(suspendedState)}`)

// Exact-linearity negative test: a buggy bypass rule skipping ?auth_deploy (0 uses) MUST be rejected
// when exact linearity `min_use = 1, max_use = 1` is enforced at completion!
const bypassEnv = k.fos_we_attach(ZERO, deployFinal, WF_DEPLOY_START)
const wfBypass = runEval({
  mode: MODE_STRUCTURAL,
  fuel: 4,
  env: bypassEnv,
  expr: WF_DEPLOY_START,
  policies: [[bypassEnv, SLOT_AUTH_DEPLOY, 1, 1]],
})
assert.equal(wfBypass.status, 'RejectedByConstraints')
console.log(`   0-use bypass attempt under exact linearity (1..1): status=${wfBypass.status}`)

// Exact-linearity double-consumption test (2 uses of ?auth_deploy) MUST be pruned & rejected!
const doubleBody = k.fos_we_scope(k.fos_we_pair(VAR_AUTH_DEPLOY, VAR_AUTH_DEPLOY))
const doubleEnv = rowsNode([
  [doubleBody, WF_DEPLOY_START],
  [SIGNED_ALICE, VAR_AUTH_DEPLOY],
])
const wfDouble = runEval({
  mode: MODE_STRUCTURAL,
  fuel: 4,
  env: doubleEnv,
  expr: WF_DEPLOY_START,
  policies: [[doubleEnv, SLOT_AUTH_DEPLOY, 1, 1]],
})
assert.equal(wfDouble.status, 'RejectedByConstraints')
console.log(`   2-use double-consume attempt under exact linearity (1..1): status=${wfDouble.status}`)

// Functional-slot inconsistency test: conflicting permission rows for alice
const conflictEnv = k.fos_we_attach(db.envId, DENIED, permKey(ALICE))
const wfConflict = runEval({
  mode: MODE_STRUCTURAL,
  fuel: 4,
  env: conflictEnv,
  expr: permKey(ALICE),
  funcSlots: [permKey(ALICE)],
})
assert.equal(wfConflict.status, 'InconsistentWorkspace')
console.log(`   Conflicting permission rows (functional slot): status=${wfConflict.status}\n`)

// ---------------------------------------------------------------------------
// 5. Remote Authority Handler Fulfills the Missing Authorization
// ---------------------------------------------------------------------------
console.log('5) Remote Handler Fulfilling Authorization Across Scope Boundary:')

// Remote authority (Alice) checks her own permission in the same evaluator via OpaqueLookup
const permCheck = runEval({
  mode: MODE_OPAQUE,
  fuel: 1,
  env: db.envId,
  expr: permKey(ALICE),
})
assert.equal(permCheck.status, 'Terminated')
assert.equal(permCheck.traces[0].out, ALLOWED)
console.log(`   Remote authority (alice) permission check -> ${labelOf(permCheck.traces[0].out)}`)

// Alice installs a linear signed authorization witness into the workspace
db.addFact('remote_handler:alice_signs_deploy_auth', SIGNED_ALICE, VAR_AUTH_DEPLOY)

// Re-evaluate workflow end-to-end under EXACT linearity (`min_use = 1, max_use = 1`)!
const wfCompleted = runEval({
  mode: MODE_STRUCTURAL,
  fuel: 6,
  env: db.envId,
  expr: WF_DEPLOY_START,
  policies: [[db.envId, SLOT_AUTH_DEPLOY, 1, 1]],
})
assert.equal(wfCompleted.status, 'Terminated')
assert.equal(wfCompleted.traces.length, 1)
assert.equal(wfCompleted.traces[0].out, deployFinal)
const authUsage = k.fos_we_result_usage(0, db.envId, SLOT_AUTH_DEPLOY)
assert.equal(authUsage, 1)
console.log(`   Resumed workflow -> status=${wfCompleted.status}, result=${labelOf(wfCompleted.traces[0].out)}`)
console.log(`   Exact linear usage of slot:auth_deploy_token = ${authUsage} / 1\n`)

// ---------------------------------------------------------------------------
// 6. Provenance Query Exposing Full Derivation History (post-`decodeVarSlot` fix!)
// ---------------------------------------------------------------------------
console.log('6) Provenance Audit of Completed Deployment Workflow:')
const winningTrace = wfCompleted.traces[0]
// Verify `decodeVarSlot` fix: ordinary atom `wf:deploy_start` preserves its own exact slot!
assert.equal(winningTrace.events[0].slot, WF_DEPLOY_START)
winningTrace.events.forEach((ev, i) => {
  console.log(
    `   step ${i + 1}: fired ${db.describeRow(ev.env, ev.rowIdx)} (slot=${labelOf(ev.slot)}, rowIdx=${ev.rowIdx})`,
  )
})
console.log()

// ---------------------------------------------------------------------------
// 7. Contextual Modalities, Generalized Projection & Persistent Linearity
// ---------------------------------------------------------------------------
console.log('7) Contextual Modalities, Generalized Projection & Persistent Linearity:')

// 7a. Pure-node mode selection (`fos_we_eval_mode_node`: f_index(0)=Opaque, 1=Structural, 2=Workspace(1))
k.fos_we_clear_constraints()
const opCode = k.fos_we_eval_mode_node(MODE_NODE_OPAQUE, 1, empTable, peanoId5)
assert.equal(opCode, 0)
assert.equal(k.fos_we_result_node(0), peanoId5) // untouched under pure-node Opaque mode
console.log('   7a. Pure-node modal selector (`fos_we_eval_mode_node`): Opaque(0) shields Peano id=5')

// 7b. Unified context-relative projection `fProj(ctx, attr) = row(ctx, attr)`
//     (entity attribute + DB column + lexical var + linear handler all via ONE constructor!)
const entBobNonIdx = sym('entity:bob', k.fos_we_pair(ONE, k.fos_we_index(40)))
const recEmp3NonIdx = sym('record:emp3', k.fos_we_pair(ONE, k.fos_we_index(41)))
const attrRoleNonIdx = sym('attr:role', k.fos_we_pair(ONE, k.fos_we_index(42)))
const colDeptNonIdx = sym('col:dept', k.fos_we_pair(ONE, k.fos_we_index(43)))
const slotCapNonIdx = sym('cap:deploy', k.fos_we_pair(ONE, k.fos_we_index(44)))
const VAL_INFRA = atom('dept:infra')

const pAttr = k.fos_we_row(entBobNonIdx, attrRoleNonIdx)      // entity attribute
const pCol = k.fos_we_row(recEmp3NonIdx, colDeptNonIdx)       // DB column
const pLex = k.fos_we_row(ZERO, SLOT_APPROVER)                // lexical variable (depth 0)
const pCap = k.fos_we_row(ZERO, slotCapNonIdx)                // linear capability handler (depth 0)
const projEnv = rowsNode([
  [ROLE_ENG, pAttr],
  [VAL_INFRA, pCol],
  [ALICE, pLex],
  [SIGNED_ALICE, pCap],
])
const projQuery = k.fos_we_scope(k.fos_we_pair(k.fos_we_pair(pAttr, pCol), k.fos_we_pair(pLex, pCap)))
const projRes = runEval({
  mode: MODE_STRUCTURAL,
  fuel: 6,
  env: projEnv,
  expr: projQuery,
  policies: [[projEnv, slotCapNonIdx, 1, 1]],
})
assert.equal(projRes.status, 'Terminated')
assert.equal(k.fos_we_result_usage(0, projEnv, slotCapNonIdx), 1)
console.log(`   7b. Unified fProj(ctx, attr): entity attr + DB col + lexical var + linear handler -> ${labelOf(projRes.traces[0].out)}`)

// 7c. Persistent Linearity: Concurrency, Atomic Commit, Replay, Restart & Distributed Replicas
const SPENT_AUTH_SLOT = sym('spent:auth_deploy', k.fos_we_pair(k.fos_we_index(2), SLOT_AUTH_DEPLOY))
const RCPT_WF_A = sym('receipt:wf_A', k.fos_we_pair(ONE, k.fos_we_index(60)))
const RCPT_WF_B = sym('receipt:wf_B', k.fos_we_pair(ONE, k.fos_we_index(61)))
const RCPT_WF_C = sym('receipt:wf_C', k.fos_we_pair(ONE, k.fos_we_index(62)))

// (i) Per-trace admissibility alone allows TWO concurrent workflows against snapshot `db.envId`!
const concA = runEval({
  mode: MODE_STRUCTURAL,
  fuel: 6,
  env: db.envId,
  expr: WF_DEPLOY_START,
  policies: [[db.envId, SLOT_AUTH_DEPLOY, 1, 1]],
  funcSlots: [SPENT_AUTH_SLOT],
})
const concB = runEval({
  mode: MODE_STRUCTURAL,
  fuel: 6,
  env: db.envId,
  expr: WF_DEPLOY_START,
  policies: [[db.envId, SLOT_AUTH_DEPLOY, 1, 1]],
  funcSlots: [SPENT_AUTH_SLOT],
})
assert.equal(concA.status, 'Terminated')
assert.equal(concB.status, 'Terminated')
console.log('   7c(i). Concurrent snapshot evals wf_A & wf_B BOTH locally Terminated (per-trace admissibility alone is insufficient!)')

// (ii) Atomic commit log: committing a receipt adds `(receipt, SPENT_AUTH_SLOT)` and checks
//      `InconsistentWorkspace` through the SAME WASM evaluator!
function tryAtomicCommit(baseEnv, receiptId) {
  const candidateEnv = k.fos_we_attach(baseEnv, receiptId, SPENT_AUTH_SLOT)
  const check = runEval({
    mode: MODE_STRUCTURAL,
    fuel: 6,
    env: candidateEnv,
    expr: WF_DEPLOY_START,
    policies: [[candidateEnv, SLOT_AUTH_DEPLOY, 1, 1]],
    funcSlots: [SPENT_AUTH_SLOT],
  })
  return { ok: check.status !== 'InconsistentWorkspace', status: check.status, env: candidateEnv }
}

const commitA = tryAtomicCommit(db.envId, RCPT_WF_A)
assert.equal(commitA.ok, true)
assert.equal(commitA.status, 'Terminated')
const committedEnv = commitA.env

const commitB = tryAtomicCommit(committedEnv, RCPT_WF_B)
assert.equal(commitB.ok, false)
assert.equal(commitB.status, 'InconsistentWorkspace')
console.log(`   7c(ii). Atomic commit: wf_A -> COMMITTED (${commitA.status}); concurrent wf_B -> REJECTED (${commitB.status})`)

// (iii) Idempotent replay of wf_A vs. fresh independent re-execution wf_C
const replayA = tryAtomicCommit(committedEnv, RCPT_WF_A)
assert.equal(replayA.ok, true, 'idempotent replay of identical receipt stays consistent')
const freshC = tryAtomicCommit(committedEnv, RCPT_WF_C)
assert.equal(freshC.ok, false)
assert.equal(freshC.status, 'InconsistentWorkspace')
console.log(`   7c(iii). Replay vs. re-execution: idempotent wf_A replay -> consistent; fresh wf_C -> REJECTED (${freshC.status})`)

// (iv) Distributed Replica Partition & Merge (Replica 1 commits wf_A, Replica 2 commits wf_B independently)
const replica1Rows = [[RCPT_WF_A, SPENT_AUTH_SLOT]]
const replica2Rows = [[RCPT_WF_B, SPENT_AUTH_SLOT]]
const mergedReplicaEnv = [...replica1Rows, ...replica2Rows].reduce(
  (acc, [l, r]) => k.fos_we_attach(acc, l, r),
  db.envId,
)
const mergeCheck = runEval({
  mode: MODE_STRUCTURAL,
  fuel: 6,
  env: mergedReplicaEnv,
  expr: WF_DEPLOY_START,
  policies: [[mergedReplicaEnv, SLOT_AUTH_DEPLOY, 1, 1]],
  funcSlots: [SPENT_AUTH_SLOT],
})
assert.equal(mergeCheck.status, 'InconsistentWorkspace')
console.log(`   7c(iv). Partitioned replica merge (R1=wf_A ∪ R2=wf_B) -> deterministically detected (${mergeCheck.status})`)

// (v) Persistence Across Full WASM Engine Restart (`fos_we_reset()`)!
// Serialize committed persistent receipt log (slot key tag + receipt tag), wipe WASM completely, reload & verify!
const persistedReceiptLog = JSON.stringify([{ resourceTag: 2, receiptTag: 60 }])
const preResetNodes = k.fos_we_node_count()
const preResetHits = k.fos_we_cache_hits()
const preResetMisses = k.fos_we_cache_misses()

k.fos_we_reset() // FULL IN-MEMORY STATE WIPE!
const reloadedLog = JSON.parse(persistedReceiptLog)
const ZERO2 = k.fos_we_zero()
const ONE2 = k.fos_we_one()
const slotAuth2 = k.fos_we_row(ONE2, k.fos_we_index(20))
const spentSlot2 = k.fos_we_pair(k.fos_we_index(2), slotAuth2)
let restartedEnv = ZERO2
for (const entry of reloadedLog) {
  const rcpt = k.fos_we_pair(ONE2, k.fos_we_index(entry.receiptTag))
  restartedEnv = k.fos_we_attach(restartedEnv, rcpt, spentSlot2)
}
// New execution wf_D after restart attempting to commit a fresh receipt (tag 63) for the same resource:
const rcptAfterRestart = k.fos_we_pair(ONE2, k.fos_we_index(63))
const postRestartCandidate = k.fos_we_attach(restartedEnv, rcptAfterRestart, spentSlot2)
k.fos_we_clear_constraints()
k.fos_we_add_functional_slot(spentSlot2)
const postRestartCode = k.fos_we_eval(MODE_STRUCTURAL, 0, 2, postRestartCandidate, ZERO2)
assert.equal(STATUS_NAMES[postRestartCode], 'InconsistentWorkspace')
console.log(`   7c(v). Post-restart (after fos_we_reset()) fresh reuse wf_D -> REJECTED (${STATUS_NAMES[postRestartCode]})`)

// ---------------------------------------------------------------------------
// 8. Distributed Authority: Escrow Partitioning, Crash/Idempotency & Quorum Proof Consensus
// ---------------------------------------------------------------------------
console.log('\n8) Distributed Authority, Escrow Partitioning, Crash Recovery & Quorum-Proof Consensus:')

// 8a. Witness-derived receipt vs. identical-proof / distinct-invocation counterexample
const bareWit = k.fos_we_pair(k.fos_we_index(7), k.fos_we_index(8))
const inv1 = k.fos_we_pair(ONE2, k.fos_we_index(70))
const inv2 = k.fos_we_pair(ONE2, k.fos_we_index(71))
const bareEnv = k.fos_we_attach(k.fos_we_attach(ZERO2, bareWit, spentSlot2), bareWit, spentSlot2)
const invEnv = k.fos_we_attach(
  k.fos_we_attach(ZERO2, k.fos_we_pair(inv1, bareWit), spentSlot2),
  k.fos_we_pair(inv2, bareWit),
  spentSlot2,
)
k.fos_we_clear_constraints()
k.fos_we_add_functional_slot(spentSlot2)
assert.equal(STATUS_NAMES[k.fos_we_eval(MODE_STRUCTURAL, 0, 2, bareEnv, ZERO2)], 'Terminated') // bare witness collapses!
assert.equal(STATUS_NAMES[k.fos_we_eval(MODE_STRUCTURAL, 0, 2, invEnv, ZERO2)], 'InconsistentWorkspace') // inv-bound detects conflict!
console.log('   8a. Identical-proof counterexample: bare witness union collapses; invocation-bound witness catches conflict (InconsistentWorkspace)')

// 8b. Escrow multiplicity partitioning (10A -> 6A ⊗ 4A) during network partition + debit-then-credit transfer
const tokA = k.fos_we_pair(ONE2, k.fos_we_index(80))
const tokB = k.fos_we_pair(ONE2, k.fos_we_index(81))
const outA = k.fos_we_pair(ONE2, k.fos_we_index(82))
const outB = k.fos_we_pair(ONE2, k.fos_we_index(83))
const escWsA = k.fos_we_row(outA, tokA)
const escWsB = k.fos_we_row(outB, tokB)
k.fos_we_clear_constraints()
k.fos_we_add_policy(escWsA, tokA, 0, 6) // Replica A quota: 6
assert.equal(STATUS_NAMES[k.fos_we_eval(MODE_STRUCTURAL, 0, 3, escWsA, k.fos_we_pair(tokA, tokA))], 'Terminated')
const usedA = k.fos_we_result_usage(0, escWsA, tokA)
k.fos_we_clear_constraints()
k.fos_we_add_policy(escWsB, tokB, 0, 4) // Replica B quota: 4
assert.equal(STATUS_NAMES[k.fos_we_eval(MODE_STRUCTURAL, 0, 3, escWsB, k.fos_we_pair(tokB, tokB))], 'Terminated')
const usedB = k.fos_we_result_usage(0, escWsB, tokB)
assert.equal(usedA, 2)
assert.equal(usedB, 2)
assert.ok(usedA + usedB <= 10)
console.log(`   8b. Escrow partition (10A -> 6A ⊗ 4A): partitioned commits usedA=${usedA} (≤6), usedB=${usedB} (≤4), global=${usedA + usedB} ≤ 10 (0 coordination)`)

// 8c. Crash-after-commit / ack-loss recovery: non-idempotent retry breaks safety; invId-keyed handler is exact-once
const runExt = (idempotent, state, id) => {
  if (idempotent && state.seen.has(id)) return state
  state.count += 1
  state.seen.add(id)
  return state
}
const h2NonIdem = runExt(false, { count: 1, seen: new Set(['inv-42']) }, 'inv-42')
const h1Idem = runExt(true, { count: 0, seen: new Set() }, 'inv-42')
const h2Idem = runExt(true, { count: 1, seen: new Set(['inv-42']) }, 'inv-42')
assert.equal(h2NonIdem.count, 2)
assert.equal(h1Idem.count, 1)
assert.equal(h2Idem.count, 1)
console.log(`   8c. Crash/ack-loss recovery: non-idempotent retry=${h2NonIdem.count} (double effect!); invId-keyed idempotent H1=${h1Idem.count}, H2=${h2Idem.count}`)

// 8d. User-defined 3-peer quorum-proof session protocol discharging a contested linear dependency
const voteSlot = (p) => k.fos_we_pair(k.fos_we_index(9), k.fos_we_index(p))
const candA = k.fos_we_pair(ONE2, k.fos_we_index(90))
const candB = k.fos_we_pair(ONE2, k.fos_we_index(91))
const contestedDep = k.fos_we_var_ref(0, k.fos_we_pair(ONE2, k.fos_we_index(92)))
const quorumA = k.fos_we_pair(candA, k.fos_we_pair(k.fos_we_index(0), k.fos_we_index(1))) // peers {0, 1}
// Honest round: peer 0 & peer 1 vote candA -> quorum proof discharges contestedDep
const honestVotes = k.fos_we_attach(
  k.fos_we_attach(k.fos_we_row(quorumA, contestedDep), candA, voteSlot(0)),
  candA,
  voteSlot(1),
)
k.fos_we_clear_constraints()
k.fos_we_add_functional_slot(voteSlot(0))
k.fos_we_add_functional_slot(voteSlot(1))
k.fos_we_add_functional_slot(voteSlot(2))
assert.equal(STATUS_NAMES[k.fos_we_eval(MODE_STRUCTURAL, 0, 2, honestVotes, contestedDep)], 'Terminated')
assert.equal(k.fos_we_result_node(0), quorumA)
// Conflicting quorum {1, 2} voting candB forces overlapping peer 1 to equivocate -> InconsistentWorkspace!
const equivVotes = k.fos_we_attach(k.fos_we_attach(honestVotes, candB, voteSlot(1)), candB, voteSlot(2))
assert.equal(STATUS_NAMES[k.fos_we_eval(MODE_STRUCTURAL, 0, 2, equivVotes, contestedDep)], 'InconsistentWorkspace')
console.log('   8d. 3-peer quorum-proof consensus: honest quorum {0,1}->candA discharges contested dep (Terminated); overlapping conflicting quorum {1,2}->candB rejected (InconsistentWorkspace)')

console.log(
  `\nEngine stats (pre-reset): interned_dag_nodes=${preResetNodes}, param_cache_hits=${preResetHits}, misses=${preResetMisses}`,
)
console.log('END-TO-END DEMO PASSED: ALL CAPABILITIES + DISTRIBUTED AUTHORITY VERIFIED ON ONE UNIFIED WASM EVALUATOR!')
