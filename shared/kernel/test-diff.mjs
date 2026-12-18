import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const sharedDir = join(here, '..')
const leanBin = '/Users/dmn/.elan/toolchains/leanprover--lean4---v4.36.0/bin/lean'
const cargoBin = '/Users/dmn/.cargo/bin/cargo'
const leanPath = join(sharedDir, '.lake/build/lib/lean')

// Pure-node S-expression constructors matching `FosFinite.lean` & `witness_eval.rs`
const ZERO = '[]'
const row = (l, r) => `[(${l},${r})]`
const rows = (ps) => `[${ps.map(([l, r]) => `(${l},${r})`).join(';')}]`
const ONE = row(ZERO, ZERO)
const SCOPE_KEY = row(ONE, ZERO)
const idx = (n) => {
  let c = ZERO
  for (let i = 0; i < n; i++) c = row(ZERO, c)
  return c
}
const pair = (a, b) => rows([[a, idx(0)], [b, idx(1)]])
const varRef = (d, slot) => row(idx(d), slot)
const scope = (body) => row(body, SCOPE_KEY)

// Curated shared constants
const runTok = row(ONE, ONE)
const valA = idx(3)
const valB = idx(4)
const valC = idx(5)
const slotX = row(ONE, idx(2))
const slotY = row(ONE, idx(3))
const varX0 = varRef(0, slotX)
const varX1 = varRef(1, slotX)
const varY0 = varRef(0, slotY)

const prog1 = scope(pair(pair(varX0, varX0), pair(varX0, varX0)))
const prog2 = pair(scope(pair(varX0, varX0)), scope(pair(varX0, varX0)))
const prog3 = pair(pair(scope(varX0), scope(varX0)), pair(scope(varX0), scope(varX0)))

const ws1 = rows([[prog1, runTok], [valA, varX0], [valB, varX0]])
const ws2 = rows([[prog2, runTok], [valA, varX0], [valB, varX0]])
const ws3 = rows([[prog3, runTok], [valA, varX0], [valB, varX0]])
const ws2Rev = rows([[valB, varX0], [valA, varX0], [prog2, runTok]])

const authReq = pair(ONE, idx(3))
const authApproved = pair(ONE, idx(4))
const authToken = pair(ONE, idx(5))
const authMid1 = pair(ONE, idx(6))
const exactLinEnv = rows([
  [authApproved, authReq],
  [pair(authToken, ZERO), authReq],
  [pair(authToken, authToken), authReq],
  [authMid1, authToken],
  [authApproved, pair(authMid1, ZERO)],
  [authApproved, pair(authMid1, authMid1)],
])
const env0Only = rows([[authApproved, authReq]])
const env2Only = rows([
  [pair(authToken, authToken), authReq],
  [authMid1, authToken],
  [authApproved, pair(authMid1, authMid1)],
])
const authEnv = rows([
  [pair(authToken, ZERO), authReq],
  [pair(authToken, authToken), authReq],
  [authMid1, authToken],
  [authApproved, pair(authMid1, ZERO)],
  [authApproved, pair(authMid1, authMid1)],
])

// Bitstring equality workspace (`envBitsEq`)
const tag0L = row(ONE, idx(2))
const tag1L = row(ONE, idx(3))
const tag0R = row(ONE, idx(4))
const tag1R = row(ONE, idx(5))
const tagLL = row(ONE, idx(6))
const tagLR = row(ONE, idx(7))
const encL = (bs) => bs.reduceRight((acc, b) => row(acc, b ? tag1L : tag0L), ZERO)
const encR = (bs) => bs.reduceRight((acc, b) => row(acc, b ? tag1R : tag0R), ZERO)
const lockPair = (a, b) => rows([[a, tagLL], [b, tagLR]])
const envBitsEq = rows([
  [row(ZERO, row(ZERO, tag0R)), row(ZERO, row(ZERO, tag0L))],
  [row(ZERO, row(ZERO, tag1R)), row(ZERO, row(ZERO, tag1L))],
  [ZERO, lockPair(ZERO, ZERO)],
])

const cases = []
const addCase = (name, depth, fuel, env, expr, policy = '-', funcSlots = '-') => {
  cases.push([name, depth, fuel, env, expr, policy, funcSlots].join('\t'))
}

// --- 14 Curated Edge Cases ---
addCase('ws1_2', 0, 5, ws1, runTok)
addCase('ws2_4', 0, 5, ws2, runTok)
addCase('ws3_16', 0, 5, ws3, runTok)
addCase('ws2_rev_4', 0, 5, ws2Rev, runTok)
addCase('exact_linear_1_of_3', 0, 4, exactLinEnv, authReq, `${authToken}:1:1`)
addCase('exact_linear_0_rejected', 0, 4, env0Only, authReq, `${authToken}:1:1`)
addCase('exact_linear_2_rejected', 0, 4, env2Only, authReq, `${authToken}:1:1`)
addCase('suspended_unresolved_var', 0, 4, ZERO, varX0)
addCase('budget_exhausted_fuel1', 0, 1, authEnv, authReq)
addCase('inconsistent_workspace', 0, 4, ws1, runTok, '-', varX0)
addCase(
  'duplicate_witnesses_provenance',
  0,
  3,
  rows([[valA, varX0], [valA, varX0]]),
  scope(pair(varX0, varX0)),
)
addCase(
  'nested_shadowing_d0_d1',
  0,
  3,
  rows([[valA, varX0], [valB, varX0], [valA, varX1], [valB, varX1]]),
  scope(scope(pair(varX0, varX1))),
)
addCase('bits_eq_match', 1, 4, envBitsEq, lockPair(encL([false, true, true]), encR([false, true, true])))
addCase('bits_eq_mismatch', 1, 4, envBitsEq, lockPair(encL([false, true, true]), encR([false, false, true])))

// --- 6 Adversarial Structural-Collision & Parameterized-Memoization Edge Cases ---
const encBin3 = (n) =>
  rows([
    [(n & 1) ? ONE : ZERO, ZERO],
    [(n & 2) ? ONE : ZERO, ONE],
    [(n & 4) ? ONE : ZERO, idx(2)],
  ])
// Peano subterm leak (`fIndex 3` matches inside `fIndex 5` under unmodified structural descent)
addCase('adv_peano_subterm_leak', 0, 2, row(valA, idx(3)), idx(5))
// Fixed-width binary antichain (zero cross-key collision under structural descent)
addCase('adv_bin3_antichain_no_leak', 0, 2, row(valA, encBin3(3)), encBin3(5))
addCase('adv_bin3_antichain_hit', 0, 2, row(valA, encBin3(3)), encBin3(3))
// Passive tuple rule: inert on pair(0, 1) at depth=0, amplifies at depth=1 (fuel=1)
const ampEnv = row(pair(varX0, valA), runTok)
addCase('adv_chain_passive_inert_d0', 0, 2, ampEnv, pair(ZERO, ONE))
addCase('adv_chain_passive_amp_d1', 1, 1, ampEnv, pair(ZERO, ONE))
// Deep sibling-scope parameterized memoization with shadowing & exact linearity
addCase(
  'adv_memo_sibling_shadow_linear',
  0,
  4,
  rows([[valA, varX0], [valB, varX0], [valC, varX1]]),
  scope(pair(scope(pair(varX0, varX1)), scope(pair(varX0, varX1)))),
  `${slotX}:4:4`,
)

// --- 4 Atom-Isolation, Generalized-Projection & Persistent-Linearity Edge Cases ---
const atomA1 = row(ONE, idx(10))
const atomA2 = row(idx(2), idx(10))
addCase(
  'atom_slot_isolation_distinct_budgets',
  0,
  4,
  rows([[valA, atomA1], [valB, atomA2]]),
  scope(pair(atomA1, atomA2)),
  `${atomA1}:1:1`,
)
const projBob = pair(ONE, idx(11))
const projAttr = pair(ONE, idx(12))
const projAuthSlot = pair(ONE, idx(13))
addCase(
  'gen_proj_all_four_unified',
  0,
  5,
  rows([
    [valA, row(projBob, projAttr)],
    [valB, row(ZERO, slotX)],
    [valC, row(ZERO, projAuthSlot)],
  ]),
  scope(pair(row(projBob, projAttr), pair(row(ZERO, slotX), row(ZERO, projAuthSlot)))),
  `${projAuthSlot}:1:1`,
)
const spentAuth = pair(idx(2), authToken)
const rcptA = pair(ONE, idx(20))
const rcptB = pair(ONE, idx(21))
addCase(
  'persist_lin_single_receipt_ok',
  0,
  4,
  rows([[rcptA, spentAuth], [authApproved, authReq]]),
  authReq,
  '-',
  spentAuth,
)
addCase(
  'persist_lin_double_receipt_conflict',
  0,
  4,
  rows([[rcptA, spentAuth], [rcptB, spentAuth], [authApproved, authReq]]),
  authReq,
  '-',
  spentAuth,
)

// --- 80 Deterministic Randomized Finite Workspaces & Inputs ---
let seed = 0x5f3759df
const rand = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed
}
const pick = (arr) => arr[rand() % arr.length]

const vals = [valA, valB, valC]
const vars = [varX0, varX1, varY0]

for (let i = 0; i < 80; i++) {
  const useChain = i % 3 === 0 // ~17 chain-enabled (depth=1) cases + ~33 depth=0 cases
  const depth = useChain ? 1 : 0
  const nRows = 2 + (rand() % 4) // 2..5 rows
  const envRows = []
  if (useChain) {
    // Chain-safe tagged workspaces: avoids 0/1-keyed tuple heads that self-amplify under `chain`
    const chainTok = row(ONE, idx(8))
    const midTag = row(ONE, idx(9))
    for (let r = 0; r < nRows; r++) {
      const k = rand() % 4
      if (k === 0) {
        envRows.push([pick(vals), pick(vars)])
      } else if (k === 1) {
        envRows.push([row(pick(vals), midTag), row(midTag, chainTok)])
      } else if (k === 2) {
        envRows.push([row(pick(vals), varY0), row(varY0, chainTok)])
      } else {
        envRows.push([pick(vals), varX0])
      }
    }
    const env = rows(envRows)
    const exprKind = rand() % 3
    const expr =
      exprKind === 0
        ? chainTok
        : exprKind === 1
          ? scope(pair(pick(vars), chainTok))
          : pair(scope(varX0), chainTok)
    const fuel = 1 + (rand() % 2) // 1..2 steps (chain performs 2-stage composition per step)
    const polMode = rand() % 4
    const policy =
      polMode === 0
        ? '-'
        : polMode === 1
          ? `${slotX}:0:1`
          : polMode === 2
            ? `${slotX}:1:1`
            : `${slotX}:0:2|${slotY}:0:1`
    const funcSlots = rand() % 6 === 0 ? varX0 : '-'
    addCase(`rand_${String(i).padStart(2, '0')}`, depth, fuel, env, expr, policy, funcSlots)
  } else {
    for (let r = 0; r < nRows; r++) {
      const k = rand() % 4
      if (k === 0) {
        envRows.push([pick(vals), pick(vars)])
      } else if (k === 1) {
        // Duplicate value or conflicting commitment
        envRows.push([pick(vals), varX0])
      } else if (k === 2) {
        // Multi-step intermediate rewrite
        envRows.push([pair(pick(vars), pick(vals)), runTok])
      } else {
        // Scope-wrapped rewrite
        envRows.push([scope(pair(pick(vars), pick(vars))), runTok])
      }
    }
    const env = rows(envRows)
    const exprKind = rand() % 5
    const expr =
      exprKind === 0
        ? runTok
        : exprKind === 1
          ? scope(pair(pick(vars), pick(vars)))
          : exprKind === 2
            ? pair(scope(pick(vars)), scope(pick(vars)))
            : exprKind === 3
              ? scope(scope(pair(varX0, varX1)))
              : pair(pick(vars), runTok)

    const fuel = 1 + (rand() % 4) // 1..4 (exercises budgetExhausted too!)
    const polMode = rand() % 4
    const policy =
      polMode === 0
        ? '-'
        : polMode === 1
          ? `${slotX}:0:1`
          : polMode === 2
            ? `${slotX}:1:1`
            : `${slotX}:0:2|${slotY}:0:1`
    const funcSlots = rand() % 6 === 0 ? varX0 : '-'
    addCase(`rand_${String(i).padStart(2, '0')}`, depth, fuel, env, expr, policy, funcSlots)
  }
}

const payload = cases.join('\n') + '\n'

// Build Rust diff_cli once in release mode
execFileSync(cargoBin, ['build', '--release', '--example', 'diff_cli'], {
  cwd: sharedDir,
  stdio: 'inherit',
})
const rustBin = join(sharedDir, 'target/release/examples/diff_cli')

const leanOut = execFileSync(leanBin, ['--run', join(here, 'diff-oracle.lean')], {
  env: { ...process.env, LEAN_PATH: leanPath },
  input: payload,
  encoding: 'utf8',
  maxBuffer: 32 * 1024 * 1024,
}).trim()

const rustOut = execFileSync(rustBin, [], {
  input: payload,
  encoding: 'utf8',
  maxBuffer: 32 * 1024 * 1024,
}).trim()

const leanLines = leanOut.split('\n')
const rustLines = rustOut.split('\n')
assert.equal(leanLines.length, cases.length, `Lean line count mismatch`)
assert.equal(rustLines.length, cases.length, `Rust line count mismatch`)

const statusCounts = {}
for (let i = 0; i < cases.length; i++) {
  const [lName, lStatus, lSigs] = leanLines[i].split('\t')
  const [rName, rStatus, rSigs] = rustLines[i].split('\t')
  assert.equal(lName, rName, `case name mismatch at #${i}`)
  assert.equal(lStatus, rStatus, `EvalStatus mismatch on ${lName}: lean=${lStatus}, rust=${rStatus}`)
  assert.equal(lSigs, rSigs, `Witness provenance/usage/output mismatch on ${lName}`)
  statusCounts[lStatus] = (statusCounts[lStatus] || 0) + 1
}

console.log(`ALL ${cases.length} DIFFERENTIAL CASES PASSED WITH 100% STATUS + WITNESS PROVENANCE PARITY!`)
console.log('Status distribution across suite:', statusCounts)
