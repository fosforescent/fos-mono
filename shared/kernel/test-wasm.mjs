import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const wasmPath = join(here, '../target/wasm32-unknown-unknown/release/fos_kernel_wasm.wasm')
const bytes = await readFile(wasmPath)
const { instance } = await WebAssembly.instantiate(bytes, {})
const k = instance.exports

k.fos_init()

// 1. Built-in parity self-test (matches FosKernel.selfTest in shared/kernel.lean)
assert.equal(k.fos_kernel_self_test(), 1, 'fos_kernel_self_test should return 1')

// 2. Constants & Set deduplication / order independence
const ZERO = k.fos_zero()
const ONE = k.fos_one()
assert.equal(ZERO, 0)
assert.equal(ONE, 1)
assert.notEqual(ZERO, ONE)

const n1 = k.fos_nat(1)
const n2 = k.fos_nat(2)
const n3 = k.fos_nat(3)
const s1 = k.fos_attach(k.fos_attach(ZERO, n1, n2), n2, n1)
const s2 = k.fos_attach(k.fos_attach(ZERO, n2, n1), n1, n2)
assert.equal(s1, s2, 'stored nodes must be order-independent sets')
assert.equal(k.fos_attach(s1, n1, n2), s1, 'identical rows must deduplicate')
assert.equal(k.fos_row_count(s1), 2, 'show modality inspects stored row count')

// 3. Composition pairs (no diagonal collapse) & sums
const diag = k.fos_single(n3, n3)
assert.equal(k.fos_proj_fst(diag), n3)
assert.equal(k.fos_proj_snd(diag), n3)
assert.notEqual(k.fos_inl(n3), k.fos_inr(n3))

// 4. Modality coercions (μ ⇒ ν)
const scope = k.fos_root_scope()
const modPure = k.fos_native(1)
const modEval = k.fos_native(3)
const modLinear = k.fos_native(4)
assert.ok(k.fos_can_coerce(scope, modPure, modEval) >= 0, 'pure ⇒ eval')
assert.equal(k.fos_can_coerce(scope, modEval, modPure), -1, 'eval ⇏ pure')
assert.ok(k.fos_can_coerce(scope, modLinear, modEval) >= 0, 'linear ⇒ eval')
assert.equal(k.fos_can_coerce(scope, modEval, modLinear), -1, 'eval ⇏ linear')

// 5. Interval dimension refuses case split; Cubical path & coe work
const capI = k.fos_native(5)
const dim0 = k.fos_intro(0, 1, capI)
const term0 = k.fos_intro(0, 0, capI)
assert.equal(k.fos_can_case_split(dim0), 0, 'dim refuses case split')
assert.equal(k.fos_can_case_split(term0), 1, 'term allows case split')

const natTy = k.fos_native(100)
const ctx = k.fos_attach(ZERO, natTy, n3)
assert.ok(k.fos_check_path(scope, ctx, modPure, 0, natTy, n3, n3, n3) >= 0, 'refl path checks')
assert.equal(k.fos_coe(0, natTy, ZERO, ONE, n3), n3, 'coe on constant type is identity')

// 6. Parallel Yoneda bits, naturality, dependent elimination (indBit), and seq↔par translation
const bit0 = k.fos_bit0()
const bit1 = k.fos_bit1()
const branches = k.fos_par_branches(n3, n2)
assert.equal(k.fos_norm_pure(k.fos_single(bit0, branches), 16), n3)
assert.equal(k.fos_norm_pure(k.fos_single(bit1, branches), 16), n2)
assert.ok(k.fos_check_bit_naturality(scope, modPure, bit0) >= 0, 'bit0 naturality witnessed')
assert.ok(k.fos_check_bit_naturality(scope, modPure, bit1) >= 0, 'bit1 naturality witnessed')
assert.equal(k.fos_ind_bit(scope, modPure, natTy, n3, n2, bit0), n3, 'indBit on bit0')
assert.equal(k.fos_ind_bit(scope, modPure, natTy, n3, n2, bit1), n2, 'indBit on bit1')
assert.equal(k.fos_norm_pure(k.fos_single(k.fos_seq_to_par(k.fos_bit0_seq()), branches), 32), n3)
assert.equal(k.fos_norm_pure(k.fos_single(k.fos_single(k.fos_par_to_seq(bit1), n3), n2), 32), n2)

// 7. Superposition pattern-matching resolver tree (all matches returned as a canonical Node)
const capCid = k.fos_native(9)
const hWild = k.fos_native(500)
const hCid = k.fos_native(501)
const hPin = k.fos_native(502)
const patWild = k.fos_intro(700, 0, ZERO)
const patCid = k.fos_single(capCid, k.fos_intro(701, 0, ZERO))
const patPin = k.fos_single(capCid, n3)

const treeA = k.fos_attach(k.fos_attach(k.fos_attach(ZERO, hWild, patWild), hCid, patCid), hPin, patPin)
const treeB = k.fos_attach(k.fos_attach(k.fos_attach(ZERO, hPin, patPin), hWild, patWild), hCid, patCid)
assert.equal(treeA, treeB, 'resolver tree node must be registration-order independent')

// `(capCid, n3)` matches all 3 -> superposition of 3 `(handler, bindings)` rows
assert.equal(k.fos_row_count(k.fos_resolve_all(treeA, k.fos_single(capCid, n3))), 3)
// `(capCid, n2)` matches 2 (`hWild`, `hCid`) -> superposition of 2 rows
assert.equal(k.fos_row_count(k.fos_resolve_all(treeA, k.fos_single(capCid, n2))), 2)
// `n1` matches only `hWild` -> singleton
const wildOnly = k.fos_resolve_all(treeA, n1)
assert.equal(k.fos_row_count(wildOnly), 1)
assert.equal(k.fos_row_left(wildOnly, 0), hWild)

// Overlapping patterns `(n3, x)` and `(y, n2)` on `(n3, n2)` form a 2-alternative superposition
const ovTree = k.fos_attach(
  k.fos_attach(ZERO, hCid, k.fos_single(n3, k.fos_intro(702, 0, ZERO))),
  hPin,
  k.fos_single(k.fos_intro(703, 0, ZERO), n2),
)
assert.equal(k.fos_row_count(k.fos_resolve_all(ovTree, k.fos_single(n3, n2))), 2)

console.log(`WASM kernel verified (${bytes.byteLength} bytes, all assertions passed)`)
