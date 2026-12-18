/-
  FosFinite.lean — Stage 2 Companion Module:
                   Constructive Computable `Fos.Core`, Witness-Preserving Executable Evaluator,
                   End-to-End Ordinary-Node 2/4/16 Correlation, Preservation Laws,
                   and Universal Multi-Step Structural Bitstring Matching (`List Bool`)
  =============================================================================================
  Non-breaking companion module importing `FosKernel` and `FosSemantics` (ZERO modifications to
  `FosKernel.lean` or any existing kernel library).

  Mechanically verifies:
    1. Constructive Computable `Fos.Core` Instance (`FinCore : Fos.Core`):
       - 100% computable (`DecidableEq`, zero `Classical`, zero `noncomputable`) via Ackermann
         bijection `encodePair : Nat → Nat → Nat` and bitmask representation.
       - Structural finite syntax `FNode` with `DecidableEq`, `ofRowList`, `nodeRows`, and
         exact homomorphism `FNode.toCore [Core] : FNode → Node` into ANY `Fos.Core` model.
    2. Witness-Preserving 5-Rule Evaluator (`evalStepW`, `evalReachW`, `evalAdmissible`):
       - 5-rule `FStep` / `FReach` (`hit`, `id`, `chain`, `rowLeft`, `rowRight`) with direct
         lifting `FStep.toCore` / `FReach.toCore` into `Fos.Core.Step` / `Fos.Core.Reach`.
       - Relative `(depth, slot)` pure-node references `varRef d slot := FNode.row (fIndex d) slot`
         and pure-node scope frames `scopeNode body := FNode.row body scopeKey` (where
         `scopeKey := FNode.row fOne fZero` is inert and disjoint from all tuple indices `fIndex k`).
       - `FTraceEq` / `FTraceQuot`: scheduling-permutation quotient preserving `freachEvents`.
       - **Soundness & Completeness:** `evalStepW_complete`, `evalReachW_complete`, and
         `evalAdmissible_iff` (admissible traces preserved BEFORE any value projection).
       - **Semantics-Preserving Incremental Pruning:** `evalAdmissibleInc_mem_iff` proves pruning
         incoherent/over-budget partial traces incrementally produces the EXACT SAME admissible
         trace set as full-trace filtering (because coherence & budgets are prefix-closed).
    3. Priority 1 — End-to-End 2 / 4 / 16 Correlation From Ordinary Nodes ONLY:
       - Three ordinary workspace nodes `ws1`, `ws2`, `ws3` and ONE ordinary input `runToken`
         (ZERO manually selected derivations, ZERO manually supplied scope stack!).
       - Executable theorems (verified by `decide`!):
         * `(evalTerminalValues 0 5 noBudget ws1 runToken).length = 2`
         * `(evalTerminalValues 0 5 noBudget ws2 runToken).length = 4`
         * `(evalTerminalValues 0 5 noBudget ws3 runToken).length = 16`
       - PLUS universal metatheorems over ALL admissible derivations of `(ws_k, runToken)`!
    4. Priority 2 — Witness-Preserving Evaluation vs. Early Output Deduplication:
       - Exact `Approved` (auth usage 1 vs. 2) counterexample under linear budget `cap = 1`:
         early value deduplication retaining `p₂` falsely rejects `approved`, while
         witness-preserving `evalAdmissible` retains `p₁` and accepts `approved`!
    5. Priority 4 — Activation-Identity Preservation Laws:
       - Workspace extension (`env₁ ⊆ env₂`), row permutation (`Perm`), carry/borrow injective
         path reindexing, naive vs. activation-keyed memoization, and recursive `generate n` (`2^n`).
    6. Priority 5 — Universal Multi-Step Structural Matching in Unmodified 5-Rule `FStep`:
       - 3-row static finite workspace `envBitsEq` decides exact equality `bs₁ = bs₂` for ALL
         arbitrary-length bitstrings `bs₁ bs₂ : List Bool` via `FStep.chain` lockstep peeling:
         `Nonempty (FReach envBitsEq (lockPair (bitsL bs₁) (bitsR bs₂)) fZero) ↔ bs₁ = bs₂`!
       - Plus executable verification on matching & mismatching bitstrings!
-/

import FosKernel
import FosSemantics

namespace Fos.Core.Finite

open Fos.Core
open Fos.Core.Parallel
open Fos.Core.Semantics

-- ============================================================================
-- 1. CONSTRUCTIVE COMPUTABLE `Fos.Core` INSTANCE (`FinCore : Fos.Core`)
-- ============================================================================

/-- Bijective pairing `Nat × Nat → Nat`: `encodePair a b = (2*b + 1) * 2^a - 1`. -/
def encodePair (a b : Nat) : Nat :=
  (2 * b + 1) * 2 ^ a - 1

private def decodePairAux : Nat → Nat → Nat × Nat
  | 0,        m => (0, m / 2)
  | fuel + 1, m =>
      if m % 2 = 0 then
        let p := decodePairAux fuel (m / 2)
        (p.1 + 1, p.2)
      else
        (0, m / 2)

/-- Inverse of `encodePair`. -/
def decodePair (k : Nat) : Nat × Nat :=
  decodePairAux (k + 1) (k + 1)

private theorem two_pow_pos (a : Nat) : 0 < 2 ^ a := by
  induction a with
  | zero => decide
  | succ n ih => rw [Nat.pow_succ]; omega

private theorem a_le_two_pow (a : Nat) : a < 2 ^ a := by
  induction a with
  | zero => decide
  | succ n ih => rw [Nat.pow_succ]; omega

private theorem decodePairAux_encode :
    ∀ (a fuel b : Nat), a ≤ fuel →
      decodePairAux fuel ((2 * b + 1) * 2 ^ a) = (a, b)
  | 0, 0, b, _ => by
      simp [decodePairAux]
      omega
  | 0, fuel + 1, b, _ => by
      simp [decodePairAux]
      omega
  | a + 1, 0, _, hle => by omega
  | a + 1, fuel + 1, b, hle => by
      have heven : ((2 * b + 1) * 2 ^ (a + 1)) % 2 = 0 := by
        rw [Nat.pow_succ, ← Nat.mul_assoc]; omega
      have hdiv : ((2 * b + 1) * 2 ^ (a + 1)) / 2 = (2 * b + 1) * 2 ^ a := by
        rw [Nat.pow_succ, ← Nat.mul_assoc]; exact Nat.mul_div_cancel _ (by decide)
      simp only [decodePairAux, heven, ↓reduceIte, hdiv]
      rw [decodePairAux_encode a fuel b (by omega)]

theorem decodePair_encodePair (a b : Nat) : decodePair (encodePair a b) = (a, b) := by
  have hpos : 1 ≤ (2 * b + 1) * 2 ^ a := by
    have := two_pow_pos a; exact Nat.mul_pos (by omega) this
  have hadd : encodePair a b + 1 = (2 * b + 1) * 2 ^ a := by
    simp only [encodePair]; omega
  have hle : a ≤ (2 * b + 1) * 2 ^ a := by
    have h1 := a_le_two_pow a
    have h2 : 2 ^ a ≤ (2 * b + 1) * 2 ^ a := Nat.le_mul_of_pos_left _ (by omega)
    omega
  unfold decodePair
  rw [hadd]
  exact decodePairAux_encode a _ b hle

theorem encodePair_inj {a₁ b₁ a₂ b₂ : Nat}
    (h : encodePair a₁ b₁ = encodePair a₂ b₂) : a₁ = a₂ ∧ b₁ = b₂ := by
  have hd := congrArg decodePair h
  rw [decodePair_encodePair, decodePair_encodePair] at hd
  exact Prod.mk.inj hd

private theorem decodePairAux_sound :
    ∀ (fuel m : Nat), 0 < m → m ≤ fuel →
      let p := decodePairAux fuel m
      (2 * p.2 + 1) * 2 ^ p.1 = m
  | 0, m, hpos, hle => by omega
  | fuel + 1, m, hpos, hle => by
      dsimp only [decodePairAux]
      by_cases hev : m % 2 = 0
      · simp only [hev, ↓reduceIte]
        have hpos' : 0 < m / 2 := by omega
        have hle' : m / 2 ≤ fuel := by omega
        have ih := decodePairAux_sound fuel (m / 2) hpos' hle'
        dsimp only at ih ⊢
        rw [Nat.pow_succ, ← Nat.mul_assoc, ih]
        omega
      · simp only [hev, ↓reduceIte, Nat.pow_zero, Nat.mul_one]
        omega

theorem encodePair_decodePair (k : Nat) :
    encodePair (decodePair k).1 (decodePair k).2 = k := by
  have h := decodePairAux_sound (k + 1) (k + 1) (by omega) (Nat.le_refl _)
  simp only [encodePair, decodePair]
  omega

private theorem testBit_one_shiftLeft (k j : Nat) :
    (1 <<< k).testBit j = decide (k = j) := by
  rw [Nat.testBit_shiftLeft]
  by_cases hle : k ≤ j
  · simp only [hle, decide_true, Bool.true_and]
    by_cases heq : k = j
    · subst heq; simp
    · have hgt : j - k ≠ 0 := by omega
      have h1 : (1 : Nat).testBit (j - k) = false := by
        have hshr : (1 : Nat) >>> (j - k) = 0 := by
          rw [Nat.shiftRight_eq_div_pow]
          exact Nat.div_eq_of_lt (Nat.one_lt_two_pow hgt)
        simp [Nat.testBit, hshr]
      simp [heq, h1]
  · have hne : k ≠ j := by omega
    simp [hle, hne]

private theorem foldl_or_testBit (rows : List (Nat × Nat)) (acc k : Nat) :
    (rows.foldl (fun s p => s ||| (1 <<< encodePair p.1 p.2)) acc).testBit k = true ↔
    acc.testBit k = true ∨ ∃ p ∈ rows, encodePair p.1 p.2 = k := by
  induction rows generalizing acc with
  | nil => simp
  | cons hd tl ih =>
    simp only [List.foldl_cons, ih, Nat.testBit_or, Bool.or_eq_true, testBit_one_shiftLeft,
               decide_eq_true_eq, List.mem_cons]
    constructor
    · rintro ((hacc | heq) | ⟨p, hmem, heq⟩)
      · exact .inl hacc
      · exact .inr ⟨hd, .inl rfl, heq⟩
      · exact .inr ⟨p, .inr hmem, heq⟩
    · rintro (hacc | ⟨p, rfl | hmem, heq⟩)
      · exact .inl (.inl hacc)
      · exact .inl (.inr heq)
      · exact .inr ⟨p, hmem, heq⟩

/-- **Constructive Computable `Fos.Core` Instance (Ackermann Bitmask Model):**
    Zero `Classical`, zero `noncomputable`, decidable equality and decidable `Has`! -/
@[instance_reducible] def FinCore : Fos.Core where
  State := Nat
  unfold s l r := s.testBit (encodePair l r) = true
  zero := 0
  ofRows rows := rows.foldl (fun s p => s ||| (1 <<< encodePair p.1 p.2)) 0
  has_zero l r h := by simp at h
  has_ofRows rows l r := by
    rw [foldl_or_testBit]
    simp only [Nat.zero_testBit, Bool.false_eq_true, false_or]
    constructor
    · rintro ⟨⟨a, b⟩, hmem, heq⟩
      obtain ⟨rfl, rfl⟩ := encodePair_inj heq
      exact hmem
    · intro hmem
      exact ⟨(l, r), hmem, rfl⟩
  ext {a b} h := by
    apply Nat.eq_of_testBit_eq
    intro k
    have hk := h (decodePair k).1 (decodePair k).2
    rw [encodePair_decodePair] at hk
    cases ha : a.testBit k <;> cases hb : b.testBit k <;> simp_all

-- ============================================================================
-- 2. STRUCTURAL FINITE SYNTAX `FNode` & HOMOMORPHISM TO ANY `[Fos.Core]`
-- ============================================================================

mutual
  inductive FNode where
    | mk : FRowList → FNode

  inductive FRowList where
    | nil  : FRowList
    | cons : FNode → FNode → FRowList → FRowList
end

mutual
  def fnodeBeq : FNode → FNode → Bool
    | .mk r₁, .mk r₂ => frowListBeq r₁ r₂

  def frowListBeq : FRowList → FRowList → Bool
    | .nil, .nil => true
    | .cons l₁ r₁ t₁, .cons l₂ r₂ t₂ =>
        fnodeBeq l₁ l₂ && fnodeBeq r₁ r₂ && frowListBeq t₁ t₂
    | _, _ => false
end

mutual
  theorem fnodeBeq_iff : ∀ a b : FNode, fnodeBeq a b = true ↔ a = b
    | .mk r₁, .mk r₂ => by simp [fnodeBeq, frowListBeq_iff]

  theorem frowListBeq_iff : ∀ r₁ r₂ : FRowList, frowListBeq r₁ r₂ = true ↔ r₁ = r₂
    | .nil, .nil => by simp [frowListBeq]
    | .nil, .cons _ _ _ => by simp [frowListBeq]
    | .cons _ _ _, .nil => by simp [frowListBeq]
    | .cons l₁ r₁ t₁, .cons l₂ r₂ t₂ => by
        simp only [frowListBeq, Bool.and_eq_true, fnodeBeq_iff, frowListBeq_iff, FRowList.cons.injEq]
        exact ⟨fun ⟨⟨h1, h2⟩, h3⟩ => ⟨h1, h2, h3⟩, fun ⟨h1, h2, h3⟩ => ⟨⟨h1, h2⟩, h3⟩⟩
end

instance : DecidableEq FNode := fun a b =>
  if h : fnodeBeq a b = true then isTrue ((fnodeBeq_iff a b).mp h)
  else isFalse (fun heq => h ((fnodeBeq_iff a b).mpr heq))

def frowListToList : FRowList → List (FNode × FNode)
  | .nil        => []
  | .cons l r t => (l, r) :: frowListToList t

def listToFRowList : List (FNode × FNode) → FRowList
  | []            => .nil
  | (l, r) :: rest => .cons l r (listToFRowList rest)

def fRows : FNode → List (FNode × FNode)
  | .mk rl => frowListToList rl

def ofFRows (rs : List (FNode × FNode)) : FNode :=
  .mk (listToFRowList rs)

theorem fRows_ofFRows (rs : List (FNode × FNode)) : fRows (ofFRows rs) = rs := by
  induction rs with
  | nil => rfl
  | cons p tl ih =>
    cases p
    simp only [ofFRows, fRows, listToFRowList, frowListToList] at ih ⊢
    exact congrArg _ ih

private theorem listToFRowList_frowListToList : ∀ (rl : FRowList),
    listToFRowList (frowListToList rl) = rl
  | .nil => rfl
  | .cons l r t => congrArg (FRowList.cons l r) (listToFRowList_frowListToList t)

theorem ofFRows_fRows (n : FNode) : ofFRows (fRows n) = n := by
  cases n with
  | mk rl => exact congrArg FNode.mk (listToFRowList_frowListToList rl)

def fZero : FNode := .mk .nil
def FNode.row (l r : FNode) : FNode := .mk (.cons l r .nil)
def fOne : FNode := FNode.row fZero fZero

/-- Pure-node unary index (`0 = ∅`, `n + 1 = {(∅, index n)}`), matching `FosKernel.Parallel.index`. -/
def fIndex : Nat → FNode
  | 0     => fZero
  | n + 1 => FNode.row fZero (fIndex n)

theorem fIndex_inj {m n : Nat} (h : fIndex m = fIndex n) : m = n := by
  induction m generalizing n with
  | zero => cases n with | zero => rfl | succ _ => cases h
  | succ m ih =>
    cases n with
    | zero => cases h
    | succ k =>
      have hsub : fIndex m = fIndex k := by simpa [fIndex, FNode.row] using h
      exact congrArg Nat.succ (ih hsub)

def decodeFIndex : FNode → Option Nat
  | .mk .nil => some 0
  | .mk (.cons (.mk .nil) rest .nil) => (decodeFIndex rest).map Nat.succ
  | _ => none

theorem decodeFIndex_fIndex (n : Nat) : decodeFIndex (fIndex n) = some n := by
  induction n with
  | zero => rfl
  | succ n ih =>
    change (decodeFIndex (fIndex n)).map Nat.succ = some (n + 1)
    rw [ih]; rfl

/-- Pure-node pair `[(a, fIndex 0), (b, fIndex 1)]`, matching `FosKernel.Parallel.pairOf`. -/
def fPair (a b : FNode) : FNode := ofFRows [(a, fIndex 0), (b, fIndex 1)]

/-- Pure-node relative variable reference `{(fIndex d, slot)}`, matching `Parallel.reference`. -/
def fVarRef (depth : Nat) (slot : FNode) : FNode := FNode.row (fIndex depth) slot

def decodeFVarRef : FNode → Option (Nat × FNode)
  | .mk (.cons dNode slot .nil) => (decodeFIndex dNode).map (fun d => (d, slot))
  | _ => none

theorem decodeFVarRef_fVarRef (d : Nat) (slot : FNode) :
    decodeFVarRef (fVarRef d slot) = some (d, slot) := by
  change (decodeFIndex (fIndex d)).map (fun k => (k, slot)) = some (d, slot)
  rw [decodeFIndex_fIndex]; rfl

/-- Pure-node scope-boundary key `scopeKey := {(1, 0)}`:
    strictly disjoint from EVERY tuple index `fIndex k` (`decodeFIndex scopeKey = none`)! -/
def scopeKey : FNode := FNode.row fOne fZero

/-- Pure-node scope binder `scopeNode body := {(body, scopeKey)}`. -/
def scopeNode (body : FNode) : FNode := FNode.row body scopeKey

/-- Guarded variable-reference decoder: returns `some (d, slot)` ONLY when `n` is a genuine
    relative variable reference (`fVarRef d slot` with non-index `slot` and `slot ≠ scopeKey`).
    Ordinary atomic nodes `row(fIndex d, fIndex k)` and scope wrappers `row(fIndex d, scopeKey)`
    return `none`, preventing accidental slot/budget collisions in `FHitEvent.slot`. -/
def decodeVarSlot (n : FNode) : Option (Nat × FNode) :=
  match decodeFVarRef n with
  | some (d, slot) =>
    if (decodeFIndex slot).isNone && slot != scopeKey then some (d, slot) else none
  | none => none

theorem decodeVarSlot_fVarRef {d : Nat} {slot : FNode}
    (hni : (decodeFIndex slot).isNone = true) (hsk : (slot != scopeKey) = true) :
    decodeVarSlot (fVarRef d slot) = some (d, slot) := by
  simp [decodeVarSlot, decodeFVarRef_fVarRef, hni, hsk]

-- Homomorphism from concrete finite `FNode` into ANY `[Fos.Core]` model (including `FinCore`
-- and `Fos.ObservationModel.model`)!
mutual
  def fnodeToCore [Core] : FNode → Node
    | .mk rl => ofRows (frowListToCore rl)

  def frowListToCore [Core] : FRowList → List (Node × Node)
    | .nil        => []
    | .cons l r t => (fnodeToCore l, fnodeToCore r) :: frowListToCore t
end

abbrev FNode.toCore [Core] (n : FNode) : Node := fnodeToCore n

theorem frowListToCore_eq_map [Core] : ∀ (rl : FRowList),
    frowListToCore rl = (frowListToList rl).map (fun p => (p.1.toCore, p.2.toCore))
  | .nil => rfl
  | .cons l r t => congrArg ((l.toCore, r.toCore) :: ·) (frowListToCore_eq_map t)

theorem fnode_toCore_eq [Core] (n : FNode) :
    n.toCore = ofRows ((fRows n).map (fun p => (p.1.toCore, p.2.toCore))) := by
  cases n with
  | mk rl => exact congrArg ofRows (frowListToCore_eq_map rl)

theorem fnode_toCore_has [Core] (n : FNode) (l r : FNode) (h : (l, r) ∈ fRows n) :
    Has n.toCore l.toCore r.toCore := by
  rw [fnode_toCore_eq]
  exact (has_ofRows ..).mpr (List.mem_map.mpr ⟨(l, r), h, rfl⟩)

theorem fnode_toCore_zero [Core] : fZero.toCore = zero := by
  apply Core.ext; intro l r
  change Has (ofRows []) l r ↔ Has zero l r
  simp [has_ofRows, has_zero]

theorem fnode_toCore_row [Core] (l r : FNode) : (FNode.row l r).toCore = singleRow l.toCore r.toCore := rfl

theorem fnode_toCore_index [Core] (n : Nat) : (fIndex n).toCore = index n := by
  induction n with
  | zero => exact fnode_toCore_zero
  | succ n ih => simp [fIndex, fnode_toCore_row, fnode_toCore_zero, index, ih]

-- ============================================================================
-- 3. 5-RULE `FStep` / `FReach`, EVENTS, `FTraceEq`, & EXECUTABLE EVALUATOR
-- ============================================================================

/-- 5-rule witness-bearing operational step on `FNode` (exact mirror of `FosKernel.Step`). -/
inductive FStep : FNode → FNode → FNode → Type where
  | hit {env x out : FNode} (i : Fin (fRows env).length)
      (h : (fRows env)[i] = (out, x)) : FStep env x out
  | id {env x : FNode} (i : Fin (fRows env).length)
      (h : (fRows env)[i] = (fZero, fZero)) : FStep env x x
  | chain {env head proj x v out : FNode} (i : Fin (fRows env).length)
      (h : (fRows env)[i] = (head, proj))
      (s₁ : FStep proj x v) (s₂ : FStep head v out) : FStep env x out
  | rowLeft {env body l r l' : FNode} (k : Fin (fRows body).length)
      (h : (fRows body)[k] = (l, r)) (s : FStep env l l') :
      FStep env body (ofFRows ((fRows body).set k.val (l', r)))
  | rowRight {env body l r r' : FNode} (k : Fin (fRows body).length)
      (h : (fRows body)[k] = (l, r)) (s : FStep env r r') :
      FStep env body (ofFRows ((fRows body).set k.val (l, r')))

/-- Multi-step derivation trace `FReach`. -/
inductive FReach (env : FNode) : FNode → FNode → Type where
  | refl (a : FNode) : FReach env a a
  | step {a b c : FNode} : FStep env a b → FReach env b c → FReach env a c

def freachTrans {env a b c : FNode} : FReach env a b → FReach env b c → FReach env a c
  | .refl _, r₂   => r₂
  | .step s r, r₂ => .step s (freachTrans r r₂)

/-- Structural depth (maximum nested `chain` depth) of an `FStep`. -/
def fstepDepth : {env x out : FNode} → FStep env x out → Nat
  | _, _, _, .hit _ _        => 0
  | _, _, _, .id _ _         => 0
  | _, _, _, .chain _ _ s₁ s₂ => max (fstepDepth s₁) (fstepDepth s₂) + 1
  | _, _, _, .rowLeft _ _ s  => fstepDepth s
  | _, _, _, .rowRight _ _ s => fstepDepth s

def freachMaxDepth {env : FNode} : {a b : FNode} → FReach env a b → Nat
  | _, _, .refl _   => 0
  | _, _, .step s r => max (fstepDepth s) (freachMaxDepth r)

def freachLen {env : FNode} : {a b : FNode} → FReach env a b → Nat
  | _, _, .refl _   => 0
  | _, _, .step _ r => freachLen r + 1

/-- Homomorphic lifting of `FStep` into `Fos.Core.Step` in ANY `[Fos.Core]` model (modulo
    distinct-row non-collapse for `Replaces`, proven cleanly for unique-row sets). -/
def FStep.toCoreFlat [Core] :
    {env x out : FNode} → (s : FStep env x out) → fstepDepth s = 0 →
    (∀ body l r (k : Fin (fRows body).length), (fRows body)[k] = (l, r) →
        ∀ j : Fin (fRows body).length, j ≠ k →
          ((fRows body)[j].1.toCore, (fRows body)[j].2.toCore) ≠ (l.toCore, r.toCore)) →
    Step env.toCore x.toCore out.toCore
  | env, x, out, .hit i h, _, _ =>
    Step.hit (fnode_toCore_has env out x (h ▸ List.getElem_mem i.isLt))
  | env, _, _, .id i h, _, _ =>
    Step.id (fnode_toCore_zero ▸ fnode_toCore_has env fZero fZero (h ▸ List.getElem_mem i.isLt))
  | _, _, _, .chain _ _ _ _, hflat, _ => False.elim (by simp [fstepDepth] at hflat)
  | env, body, _, .rowLeft (l := l) (r := r) (l' := l') k h s, hflat, hnoDup => by
    have hs := FStep.toCoreFlat s hflat hnoDup
    refine Step.rowLeft hs ⟨fnode_toCore_has body l r (h ▸ List.getElem_mem k.isLt), fun a b => ?_⟩
    simp only [Has, fnode_toCore_eq (ofFRows _), fRows_ofFRows, has_ofRows, fnode_toCore_eq body]
    simp only [List.mem_map]
    constructor
    · rintro ⟨⟨u, v⟩, hmem, heq⟩
      obtain ⟨rfl, rfl⟩ := Prod.mk.inj heq
      rw [List.mem_iff_getElem] at hmem
      rcases hmem with ⟨idx, hlt, hget⟩
      have hlt' : idx < (fRows body).length := by simpa using hlt
      by_cases hk : idx = k.val
      · subst hk
        rw [List.getElem_set_self] at hget
        obtain ⟨rfl, rfl⟩ := Prod.mk.inj hget
        exact .inr rfl
      · rw [List.getElem_set_ne (Ne.symm hk)] at hget
        refine .inl ⟨⟨(u, v), hget ▸ List.getElem_mem hlt', rfl⟩, ?_⟩
        have hne : (⟨idx, hlt'⟩ : Fin (fRows body).length) ≠ k := fun he => hk (congrArg Fin.val he)
        have hnd := hnoDup body l r k h ⟨idx, hlt'⟩ hne
        simpa [hget] using hnd
    · rintro (⟨⟨⟨u, v⟩, hmem, heq⟩, hne⟩ | heq)
      · obtain ⟨rfl, rfl⟩ := Prod.mk.inj heq
        rw [List.mem_iff_getElem] at hmem
        rcases hmem with ⟨idx, hlt, hget⟩
        have hk : idx ≠ k.val := by
          intro he
          have : (u, v) = (l, r) := by rw [← hget]; simpa [he] using h
          obtain ⟨rfl, rfl⟩ := Prod.mk.inj this
          exact hne rfl
        refine ⟨(u, v), ?_, rfl⟩
        rw [List.mem_iff_getElem]
        refine ⟨idx, by simpa using hlt, ?_⟩
        rw [List.getElem_set_ne (Ne.symm hk)]
        exact hget
      · obtain ⟨rfl, rfl⟩ := Prod.mk.inj heq
        refine ⟨(l', r), ?_, rfl⟩
        rw [List.mem_iff_getElem]
        exact ⟨k.val, by simp, List.getElem_set_self (by simp)⟩
  | env, body, _, .rowRight (l := l) (r := r) (r' := r') k h s, hflat, hnoDup => by
    have hs := FStep.toCoreFlat s hflat hnoDup
    refine Step.rowRight hs ⟨fnode_toCore_has body l r (h ▸ List.getElem_mem k.isLt), fun a b => ?_⟩
    simp only [Has, fnode_toCore_eq (ofFRows _), fRows_ofFRows, has_ofRows, fnode_toCore_eq body]
    simp only [List.mem_map]
    constructor
    · rintro ⟨⟨u, v⟩, hmem, heq⟩
      obtain ⟨rfl, rfl⟩ := Prod.mk.inj heq
      rw [List.mem_iff_getElem] at hmem
      rcases hmem with ⟨idx, hlt, hget⟩
      have hlt' : idx < (fRows body).length := by simpa using hlt
      by_cases hk : idx = k.val
      · subst hk
        rw [List.getElem_set_self] at hget
        obtain ⟨rfl, rfl⟩ := Prod.mk.inj hget
        exact .inr rfl
      · rw [List.getElem_set_ne (Ne.symm hk)] at hget
        refine .inl ⟨⟨(u, v), hget ▸ List.getElem_mem hlt', rfl⟩, ?_⟩
        have hne : (⟨idx, hlt'⟩ : Fin (fRows body).length) ≠ k := fun he => hk (congrArg Fin.val he)
        have hnd := hnoDup body l r k h ⟨idx, hlt'⟩ hne
        simpa [hget] using hnd
    · rintro (⟨⟨⟨u, v⟩, hmem, heq⟩, hne⟩ | heq)
      · obtain ⟨rfl, rfl⟩ := Prod.mk.inj heq
        rw [List.mem_iff_getElem] at hmem
        rcases hmem with ⟨idx, hlt, hget⟩
        have hk : idx ≠ k.val := by
          intro he
          have : (u, v) = (l, r) := by rw [← hget]; simpa [he] using h
          obtain ⟨rfl, rfl⟩ := Prod.mk.inj this
          exact hne rfl
        refine ⟨(u, v), ?_, rfl⟩
        rw [List.mem_iff_getElem]
        refine ⟨idx, by simpa using hlt, ?_⟩
        rw [List.getElem_set_ne (Ne.symm hk)]
        exact hget
      · obtain ⟨rfl, rfl⟩ := Prod.mk.inj heq
        refine ⟨(l, r'), ?_, rfl⟩
        rw [List.mem_iff_getElem]
        exact ⟨k.val, by simp, List.getElem_set_self (by simp)⟩

-- ----------------------------------------------------------------------------
-- Path-Scoped Event Lists, Decidable Coherence & Resource Budgets, & `FTraceEq`
-- ----------------------------------------------------------------------------

inductive FScopeStep where
  | rowL (k : Nat)      : FScopeStep
  | rowR (k : Nat)      : FScopeStep
  | chainProj (i : Nat) : FScopeStep
  | chainHead (i : Nat) : FScopeStep
  deriving DecidableEq

abbrev FScopePath := List FScopeStep

def fResolveAct (stack : List FScopePath) (d : Nat) : FScopePath :=
  (stack[d]?).getD []

structure FHitEvent where
  actPath : FScopePath
  env     : FNode
  slot    : FNode
  rowIdx  : Nat
  deriving DecidableEq

/-- Exact executable list of `FHitEvent`s extracted from an `FStep` at `(pfx, stack)`:
    - Descending into a scope frame row `(l, scopeKey)` pushes `pfx ++ [rowL k]` onto `stack`!
    - Descending into a tuple/data row `(l, r)` (`r ≠ scopeKey`) does NOT push onto `stack`!
    - `chain` pushes `pfx ++ [chainProj i]` / `pfx ++ [chainHead i]` onto `stack`.
    - `hit` on `fVarRef d slot` resolves declaring activation path `stack[d]?`! -/
def fstepEvents (pfx : FScopePath) (stack : List FScopePath) :
    {env x out : FNode} → FStep env x out → List FHitEvent
  | env, x, _, .hit i _ =>
      let key : FScopePath × FNode :=
        match decodeVarSlot x with
        | some (d, slot) => (fResolveAct stack d, slot)
        | none           => (stack.headD [], x)
      [⟨key.1, env, key.2, i.val⟩]
  | _, _, _, .id _ _ => []
  | _, _, _, .chain i _ s₁ s₂ =>
      let p₁ := pfx ++ [.chainProj i.val]
      let p₂ := pfx ++ [.chainHead i.val]
      fstepEvents p₁ (p₁ :: stack) s₁ ++ fstepEvents p₂ (p₂ :: stack) s₂
  | _, _, _, .rowLeft (r := r) k _ s =>
      let p' := pfx ++ [.rowL k.val]
      let stack' := if r = scopeKey then p' :: stack else stack
      fstepEvents p' stack' s
  | _, _, _, .rowRight k _ s =>
      fstepEvents (pfx ++ [.rowR k.val]) stack s

def freachEvents (pfx : FScopePath) (stack : List FScopePath) :
    {env a b : FNode} → FReach env a b → List FHitEvent
  | _, _, _, .refl _   => []
  | _, _, _, .step s r => fstepEvents pfx stack s ++ freachEvents pfx stack r

/-- Exact multiset count of event `ev` in an event list. -/
def evCount (evs : List FHitEvent) (ev : FHitEvent) : Nat :=
  evs.count ev

/-- Decidable selection coherence on an event list:
    any two events with the same `(actPath, env, slot)` must select the SAME `rowIdx`! -/
def checkCoherent : List FHitEvent → Bool
  | [] => true
  | e :: rest =>
      rest.all (fun e' =>
        if e.actPath == e'.actPath && e.env == e'.env && e.slot == e'.slot then
          e.rowIdx == e'.rowIdx
        else true) && checkCoherent rest

/-- Propositional specification of selection coherence on an event list. -/
def IsCoherent (evs : List FHitEvent) : Prop :=
  ∀ e₁ ∈ evs, ∀ e₂ ∈ evs,
    e₁.actPath = e₂.actPath → e₁.env = e₂.env → e₁.slot = e₂.slot → e₁.rowIdx = e₂.rowIdx

theorem checkCoherent_iff (evs : List FHitEvent) :
    checkCoherent evs = true ↔ IsCoherent evs := by
  induction evs with
  | nil =>
    simp [checkCoherent, IsCoherent]
  | cons hd tl ih =>
    simp only [checkCoherent, Bool.and_eq_true, List.all_eq_true, ih, IsCoherent, List.mem_cons]
    constructor
    · rintro ⟨hhd, htl⟩ e₁ (rfl | hm1) e₂ (rfl | hm2) hp he hs
      · rfl
      · have h := hhd e₂ hm2
        simp [hp, he, hs] at h
        exact h
      · have h := hhd e₁ hm1
        simp [hp.symm, he.symm, hs.symm] at h
        exact h.symm
      · exact htl e₁ hm1 e₂ hm2 hp he hs
    · intro hall
      refine ⟨fun e' hm' => ?_, fun e₁ hm1 e₂ hm2 => hall e₁ (.inr hm1) e₂ (.inr hm2)⟩
      split
      · rename_i hcond
        simp only [beq_iff_eq] at hcond ⊢
        exact hall hd (.inl rfl) e' (.inr hm') hcond.1.1 hcond.1.2 hcond.2
      · rfl

/-- Executable resource policy: optional cap on `(env, slot)` total uses across a derivation
    (plus per-activation specialization if desired). -/
abbrev BudgetPolicy := FNode → FNode → Option Nat

def noBudget : BudgetPolicy := fun _ _ => none

def countEnvSlot (evs : List FHitEvent) (e slot : FNode) : Nat :=
  (evs.filter fun ev => ev.env == e && ev.slot == slot).length

/-- Decidable resource budget check on an event list. -/
def checkBudget (pol : BudgetPolicy) (evs : List FHitEvent) : Bool :=
  evs.all fun ev =>
    match pol ev.env ev.slot with
    | none     => true
    | some cap => decide (countEnvSlot evs ev.env ev.slot ≤ cap)

def SatisfiesBudget (pol : BudgetPolicy) (evs : List FHitEvent) : Prop :=
  ∀ ev ∈ evs, ∀ cap, pol ev.env ev.slot = some cap → countEnvSlot evs ev.env ev.slot ≤ cap

theorem checkBudget_iff (pol : BudgetPolicy) (evs : List FHitEvent) :
    checkBudget pol evs = true ↔ SatisfiesBudget pol evs := by
  simp only [checkBudget, List.all_eq_true, SatisfiesBudget]
  constructor
  · intro hall ev hmem cap hpol
    have h := hall ev hmem
    rw [hpol] at h
    exact of_decide_eq_true h
  · intro hsat ev hmem
    cases hpol : pol ev.env ev.slot with
    | none => rfl
    | some cap => exact decide_eq_true (hsat ev hmem cap hpol)

/-- Both coherence and resource budgets are **prefix-closed** (if `evs₁ ++ evs₂` is admissible,
    then `evs₁` is already admissible!) — justifying incremental pruning! -/
theorem isCoherent_prefix {evs₁ evs₂ : List FHitEvent}
    (h : IsCoherent (evs₁ ++ evs₂)) : IsCoherent evs₁ :=
  fun e₁ h1 e₂ h2 => h e₁ (List.mem_append_left _ h1) e₂ (List.mem_append_left _ h2)

theorem satisfiesBudget_prefix {pol : BudgetPolicy} {evs₁ evs₂ : List FHitEvent}
    (h : SatisfiesBudget pol (evs₁ ++ evs₂)) : SatisfiesBudget pol evs₁ := by
  intro ev hmem cap hpol
  have hle := h ev (List.mem_append_left _ hmem) cap hpol
  have hsub : countEnvSlot evs₁ ev.env ev.slot ≤ countEnvSlot (evs₁ ++ evs₂) ev.env ev.slot := by
    simp [countEnvSlot, List.filter_append]
  exact Nat.le_trans hsub hle

-- ----------------------------------------------------------------------------
-- Trace Equivalence `FTraceEq` & `FTraceQuot` Preserving `evCount`
-- ----------------------------------------------------------------------------

def fstepLeftAfterLeft {env body r₁ l₁' l₂ r₂ l₂' : FNode}
    (k₁ k₂ : Fin (fRows body).length) (hne : k₁.val ≠ k₂.val)
    (hg₂ : (fRows body)[k₂] = (l₂, r₂)) (s₂ : FStep env l₂ l₂') :
    FStep env
      (ofFRows ((fRows body).set k₁.val (l₁', r₁)))
      (ofFRows (((fRows body).set k₁.val (l₁', r₁)).set k₂.val (l₂', r₂))) := by
  have hlen : (fRows (ofFRows ((fRows body).set k₁.val (l₁', r₁)))).length = (fRows body).length := by
    simp [fRows_ofFRows]
  let k₂' : Fin (fRows (ofFRows ((fRows body).set k₁.val (l₁', r₁)))).length :=
    ⟨k₂.val, Nat.lt_of_lt_of_eq k₂.isLt hlen.symm⟩
  have hget : (fRows (ofFRows ((fRows body).set k₁.val (l₁', r₁))))[k₂'] = (l₂, r₂) := by
    show ((fRows (ofFRows ((fRows body).set k₁.val (l₁', r₁))))[k₂.val]'(Nat.lt_of_lt_of_eq k₂.isLt hlen.symm)) = (l₂, r₂)
    simp only [fRows_ofFRows]
    rw [List.getElem_set_ne hne]
    exact hg₂
  have hraw := FStep.rowLeft k₂' hget s₂
  have heq : ofFRows ((fRows (ofFRows ((fRows body).set k₁.val (l₁', r₁)))).set k₂'.val (l₂', r₂)) =
             ofFRows (((fRows body).set k₁.val (l₁', r₁)).set k₂.val (l₂', r₂)) := by
    simp [fRows_ofFRows, k₂']
  exact heq ▸ hraw

inductive FTraceEq {env : FNode} : {a b : FNode} → FReach env a b → FReach env a b → Prop where
  | refl {a b : FNode} (r : FReach env a b) : FTraceEq r r
  | symm {a b : FNode} {r₁ r₂ : FReach env a b} : FTraceEq r₁ r₂ → FTraceEq r₂ r₁
  | trans {a b : FNode} {r₁ r₂ r₃ : FReach env a b} : FTraceEq r₁ r₂ → FTraceEq r₂ r₃ → FTraceEq r₁ r₃
  | congrStep {a b c : FNode} (s : FStep env a b) {r₁ r₂ : FReach env b c} :
      FTraceEq r₁ r₂ → FTraceEq (.step s r₁) (.step s r₂)
  | swapLeftLeft {body l₁ r₁ l₁' l₂ r₂ l₂' fin : FNode}
      (k₁ k₂ : Fin (fRows body).length) (hne : k₁.val ≠ k₂.val)
      (hg₁ : (fRows body)[k₁] = (l₁, r₁)) (hg₂ : (fRows body)[k₂] = (l₂, r₂))
      (s₁ : FStep env l₁ l₁') (s₂ : FStep env l₂ l₂')
      (tail : FReach env (ofFRows (((fRows body).set k₁.val (l₁', r₁)).set k₂.val (l₂', r₂))) fin) :
      FTraceEq
        (.step (.rowLeft k₁ hg₁ s₁) (.step (fstepLeftAfterLeft k₁ k₂ hne hg₂ s₂) tail))
        (.step (.rowLeft k₂ hg₂ s₂) (.step (by
            have hcomm : ofFRows (((fRows body).set k₂.val (l₂', r₂)).set k₁.val (l₁', r₁)) =
                         ofFRows (((fRows body).set k₁.val (l₁', r₁)).set k₂.val (l₂', r₂)) :=
              congrArg ofFRows (List.set_comm _ _ (Ne.symm hne))
            exact hcomm ▸ fstepLeftAfterLeft k₂ k₁ (Ne.symm hne) hg₁ s₁) tail))

private theorem fstepLeftAfterLeft_events (pfx : FScopePath) (stack : List FScopePath)
    {env body r₁ l₁' l₂ r₂ l₂' : FNode}
    (k₁ k₂ : Fin (fRows body).length) (hne : k₁.val ≠ k₂.val)
    (hg₂ : (fRows body)[k₂] = (l₂, r₂)) (s₂ : FStep env l₂ l₂') :
    fstepEvents pfx stack (fstepLeftAfterLeft (r₁ := r₁) (l₁' := l₁') k₁ k₂ hne hg₂ s₂) =
    fstepEvents (pfx ++ [.rowL k₂.val])
      (if r₂ = scopeKey then (pfx ++ [.rowL k₂.val]) :: stack else stack) s₂ := by
  unfold fstepLeftAfterLeft
  have hcast : ∀ {a b c : FNode} (h : b = c) (s : FStep env a b),
      fstepEvents pfx stack (h ▸ s : FStep env a c) = fstepEvents pfx stack s := by
    intro _ _ _ h _; subst h; rfl
  rw [hcast]
  rfl

/-- **`FTraceEq` Preserves Event Multisets (`List.Perm`) Pointwise!** -/
theorem ftraceEq_preserves_evCount (pfx : FScopePath) (stack : List FScopePath)
    {env a b : FNode} {r₁ r₂ : FReach env a b} (h : FTraceEq r₁ r₂) (ev : FHitEvent) :
    evCount (freachEvents pfx stack r₁) ev = evCount (freachEvents pfx stack r₂) ev := by
  induction h with
  | refl _ => rfl
  | symm _ ih => exact ih.symm
  | trans _ _ ih1 ih2 => exact ih1.trans ih2
  | congrStep s _ ih =>
    unfold evCount at ih ⊢
    simp only [freachEvents, List.count_append, ih]
  | swapLeftLeft k₁ k₂ hne hg₁ hg₂ s₁ s₂ tail =>
    have hcast : ∀ {x y z : FNode} (heq : y = z) (s : FStep env x y),
        fstepEvents pfx stack (heq ▸ s : FStep env x z) = fstepEvents pfx stack s := by
      intro _ _ _ heq _; subst heq; rfl
    simp only [freachEvents, fstepEvents, evCount, List.count_append]
    rw [fstepLeftAfterLeft_events, hcast, fstepLeftAfterLeft_events]
    omega

-- ----------------------------------------------------------------------------
-- Witness-Preserving Executable Evaluator (Sound & Complete Against `FStep`/`FReach`)
-- ----------------------------------------------------------------------------

/-- Helper: enumerate all `(i : Fin xs.length)` with exact index proofs. -/
def enumFin : (xs : List α) → List { _i : Fin xs.length // True }
  | []      => []
  | _ :: tl => ⟨⟨0, Nat.zero_lt_succ _⟩, trivial⟩ ::
      (enumFin tl).map (fun p => ⟨⟨p.1.val + 1, Nat.succ_lt_succ p.1.isLt⟩, trivial⟩)

theorem enumFin_complete {α : Type} : ∀ (xs : List α) (i : Fin xs.length),
    ⟨i, trivial⟩ ∈ enumFin xs
  | [], i => Fin.elim0 i
  | _ :: _, ⟨0, _⟩ => List.mem_cons_self
  | _ :: tl, ⟨k + 1, hlt⟩ =>
      List.mem_cons_of_mem _ (List.mem_map.mpr
        ⟨⟨⟨k, Nat.lt_of_succ_lt_succ hlt⟩, trivial⟩, enumFin_complete tl _, rfl⟩)

private def fnodeSize : FNode → Nat
  | .mk rl => frowListSize rl + 1
where
  frowListSize : FRowList → Nat
    | .nil => 0
    | .cons l r t => fnodeSize l + fnodeSize r + frowListSize t + 1

private theorem fnodeSize_mem_lt : ∀ (rl : FRowList) (l r : FNode),
    (l, r) ∈ frowListToList rl →
    fnodeSize l < fnodeSize (.mk rl) ∧ fnodeSize r < fnodeSize (.mk rl)
  | .nil, _, _, h => by simp [frowListToList] at h
  | .cons a b t, l, r, h => by
    simp only [frowListToList, List.mem_cons, Prod.mk.injEq] at h
    rcases h with ⟨rfl, rfl⟩ | hmem
    · simp only [fnodeSize, fnodeSize.frowListSize]; omega
    · obtain ⟨hl, hr⟩ := fnodeSize_mem_lt t l r hmem
      simp only [fnodeSize, fnodeSize.frowListSize] at hl hr ⊢
      omega

private theorem fnodeSize_getElem_lt (x : FNode) (k : Fin (fRows x).length) :
    fnodeSize (fRows x)[k].1 < fnodeSize x ∧ fnodeSize (fRows x)[k].2 < fnodeSize x := by
  cases x with
  | mk rl => exact fnodeSize_mem_lt rl _ _ (List.getElem_mem k.isLt)

/-- Pure-data witness record emitted by the executable evaluator: `(out, events)`.
    Carries ZERO proof terms (so Lean kernel `decide` and Rust execute identically in milliseconds!),
    while being proven **100% SOUND AND COMPLETE** against proof-bearing `FStep` / `FReach`! -/
abbrev TraceOut := FNode × List FHitEvent

/-- Helper: index-enumerate rows `[(0, r₀), (1, r₁), ...]` without proof overhead. -/
def enumRows (idx : Nat) : List (FNode × FNode) → List (Nat × FNode × FNode)
  | []            => []
  | (l, r) :: rest => (idx, l, r) :: enumRows (idx + 1) rest

private theorem mem_enumRows_iff (idx : Nat) (xs : List (FNode × FNode)) (i : Nat) (l r : FNode) :
    (i, l, r) ∈ enumRows idx xs ↔
    ∃ h : i ≥ idx ∧ i - idx < xs.length, xs[i - idx]'h.2 = (l, r) := by
  induction xs generalizing idx with
  | nil => simp [enumRows]
  | cons p tl ih =>
    rcases p with ⟨a, b⟩
    simp only [enumRows, List.mem_cons, Prod.mk.injEq, ih]
    constructor
    · rintro (⟨rfl, rfl, rfl⟩ | ⟨⟨hge, hlt⟩, hget⟩)
      · exact ⟨⟨Nat.le_refl _, by simp⟩, by simp⟩
      · have hge' : i ≥ idx := by omega
        have hlt' : i - idx < ((a, b) :: tl).length := by simp; omega
        have hsub : i - idx = (i - (idx + 1)) + 1 := by omega
        refine ⟨⟨hge', hlt'⟩, ?_⟩
        simp [hsub, hget]
    · rintro ⟨⟨hge, hlt⟩, hget⟩
      by_cases heq : i = idx
      · subst heq
        simp only [Nat.sub_self, List.getElem_cons_zero, Prod.mk.injEq] at hget
        exact .inl ⟨rfl, hget.1.symm, hget.2.symm⟩
      · right
        have hge' : i ≥ idx + 1 := by omega
        have hlt' : i - (idx + 1) < tl.length := by simp at hlt; omega
        have hsub : i - idx = (i - (idx + 1)) + 1 := by omega
        refine ⟨⟨hge', hlt'⟩, ?_⟩
        simpa [hsub] using hget

/-- Pure-data `hit` and `id` transitions at `(pfx, stack)`. -/
def evalHitIdData (_pfx : FScopePath) (stack : List FScopePath) (env x : FNode) : List TraceOut :=
  (enumRows 0 (fRows env)).flatMap fun (i, l, r) =>
    let hits : List TraceOut :=
      if r == x then
        let key : FScopePath × FNode :=
          match decodeVarSlot x with
          | some (d, slot) => (fResolveAct stack d, slot)
          | none           => (stack.headD [], x)
        [(l, [⟨key.1, env, key.2, i⟩])]
      else []
    let ids : List TraceOut :=
      if l == fZero && r == fZero then [(x, [])] else []
    hits ++ ids

/-- Pure-data `chain` transitions using `subEval` for strictly smaller `chain` depth. -/
def evalChainData
    (subEval : FScopePath → List FScopePath → FNode → FNode → List TraceOut)
    (pfx : FScopePath) (stack : List FScopePath) (env x : FNode) : List TraceOut :=
  (enumRows 0 (fRows env)).flatMap fun (i, head, proj) =>
    let p₁ := pfx ++ [.chainProj i]
    let p₂ := pfx ++ [.chainHead i]
    (subEval p₁ (p₁ :: stack) proj x).flatMap fun (v, evs₁) =>
      (subEval p₂ (p₂ :: stack) head v).map fun (out, evs₂) =>
        (out, evs₁ ++ evs₂)

/-- Pure-data structural sub-row descent (`rowLeft` & `rowRight`), 100% structurally recursive on `sf`. -/
def evalStepSubData
    (stepEnv : FScopePath → List FScopePath → FNode → FNode → List TraceOut)
    (env : FNode) : Nat → FScopePath → List FScopePath → FNode → List TraceOut
  | 0,      pfx, stack, x => stepEnv pfx stack env x
  | sf + 1, pfx, stack, x =>
      let rows := fRows x
      stepEnv pfx stack env x ++
      (enumRows 0 rows).flatMap fun (k, l, r) =>
        let pL := pfx ++ [.rowL k]
        let stackL := if r == scopeKey then pL :: stack else stack
        let lefts := (evalStepSubData stepEnv env sf pL stackL l).map fun (l', evs) =>
          (ofFRows (rows.set k (l', r)), evs)
        let rights := (evalStepSubData stepEnv env sf (pfx ++ [.rowR k]) stack r).map fun (r', evs) =>
          (ofFRows (rows.set k (l, r')), evs)
        lefts ++ rights

/-- **Fast Pure-Data 1-Step Evaluator (`evalStepData`):**
    100% structurally recursive, zero proof overhead, mirrors Rust 1-to-1! -/
def evalStepData : Nat → FScopePath → List FScopePath → FNode → FNode → List TraceOut
  | 0,     pfx, stack, env, x => evalStepSubData evalHitIdData env (fnodeSize x) pfx stack x
  | d + 1, pfx, stack, env, x =>
      evalStepSubData
        (fun p st e y => evalHitIdData p st e y ++ evalChainData (evalStepData d) p st e y)
        env (fnodeSize x) pfx stack x

private theorem evalHitIdData_iff (pfx : FScopePath) (stack : List FScopePath) (env x : FNode) (w : TraceOut) :
    w ∈ evalHitIdData pfx stack env x ↔
    (∃ (i : Fin (fRows env).length) (h : (fRows env)[i] = (w.1, x)),
        w.2 = fstepEvents pfx stack (FStep.hit i h)) ∨
    (∃ (i : Fin (fRows env).length) (h : (fRows env)[i] = (fZero, fZero)),
        w = (x, fstepEvents pfx stack (FStep.id (x := x) i h))) := by
  unfold evalHitIdData
  rw [List.mem_flatMap]
  constructor
  · rintro ⟨⟨i, l, r⟩, hmem, hw⟩
    rw [mem_enumRows_iff] at hmem
    rcases hmem with ⟨⟨_, hlt⟩, hget⟩
    simp only [Nat.sub_zero] at hlt hget
    let fi : Fin (fRows env).length := ⟨i, hlt⟩
    rcases List.mem_append.mp hw with hhit | hid
    · left
      by_cases hrx : (r == x) = true
      · simp only [hrx, ↓reduceIte, List.mem_singleton] at hhit
        have hrx' : r = x := beq_iff_eq.mp hrx
        subst hrx'; subst hhit
        exact ⟨fi, hget, rfl⟩
      · simp [hrx] at hhit
    · right
      by_cases hz : (l == fZero && r == fZero) = true
      · simp only [hz, ↓reduceIte, List.mem_singleton] at hid
        simp only [Bool.and_eq_true, beq_iff_eq] at hz
        obtain ⟨rfl, rfl⟩ := hz
        exact ⟨fi, hget, hid⟩
      · simp [hz] at hid
  · rintro (⟨i, h, hevs⟩ | ⟨i, h, hw⟩)
    · refine ⟨(i.val, w.1, x), (mem_enumRows_iff 0 _ _ _ _).mpr ⟨⟨Nat.zero_le _, i.isLt⟩, h⟩, ?_⟩
      apply List.mem_append_left
      rcases w with ⟨out, evs⟩
      dsimp only at hevs; rw [hevs]
      simp [fstepEvents]
    · refine ⟨(i.val, fZero, fZero), (mem_enumRows_iff 0 _ _ _ _).mpr ⟨⟨Nat.zero_le _, i.isLt⟩, h⟩, ?_⟩
      apply List.mem_append_right
      rw [hw]
      simp [fstepEvents]

private theorem evalStepSubData_sound
    (stepEnv : FScopePath → List FScopePath → FNode → FNode → List TraceOut)
    (hEnvSound : ∀ p st e y w, w ∈ stepEnv p st e y →
        ∃ s : FStep e y w.1, fstepEvents p st s = w.2)
    (env : FNode) :
    ∀ (sf : Nat) (pfx : FScopePath) (stack : List FScopePath) (x : FNode) (w : TraceOut),
      w ∈ evalStepSubData stepEnv env sf pfx stack x →
      ∃ s : FStep env x w.1, fstepEvents pfx stack s = w.2
  | 0, pfx, stack, x, w, hw => hEnvSound pfx stack env x w hw
  | sf + 1, pfx, stack, x, w, hw => by
      simp only [evalStepSubData, List.mem_append] at hw
      rcases hw with htop | hsub
      · exact hEnvSound pfx stack env x w htop
      · rw [List.mem_flatMap] at hsub
        rcases hsub with ⟨⟨k, l, r⟩, hmem, hlr⟩
        rw [mem_enumRows_iff] at hmem
        rcases hmem with ⟨⟨_, hlt⟩, hget⟩
        simp only [Nat.sub_zero] at hlt hget
        let fk : Fin (fRows x).length := ⟨k, hlt⟩
        rcases List.mem_append.mp hlr with hl | hr
        · rw [List.mem_map] at hl
          rcases hl with ⟨⟨l', evs⟩, hl', rfl⟩
          obtain ⟨sl, hsl⟩ := evalStepSubData_sound stepEnv hEnvSound env sf _ _ l (l', evs) hl'
          refine ⟨FStep.rowLeft fk hget sl, ?_⟩
          simpa [fstepEvents, beq_iff_eq] using hsl
        · rw [List.mem_map] at hr
          rcases hr with ⟨⟨r', evs⟩, hr', rfl⟩
          obtain ⟨sr, hsr⟩ := evalStepSubData_sound stepEnv hEnvSound env sf _ _ r (r', evs) hr'
          exact ⟨FStep.rowRight fk hget sr, hsr⟩

/-- **Soundness of `evalStepData`:** Every `(out, evs)` emitted by `evalStepData` is backed by
    an actual 5-rule `FStep env x out` with the EXACT same `fstepEvents`! -/
theorem evalStepData_sound :
    ∀ (d : Nat) (pfx : FScopePath) (stack : List FScopePath) (env x : FNode) (w : TraceOut),
      w ∈ evalStepData d pfx stack env x →
      ∃ s : FStep env x w.1, fstepEvents pfx stack s = w.2
  | 0, pfx, stack, env, x, w, hw =>
      evalStepSubData_sound evalHitIdData (fun p st e y w' h => by
        rcases (evalHitIdData_iff p st e y w').mp h with ⟨i, hi, he⟩ | ⟨i, hi, he⟩
        · exact ⟨FStep.hit i hi, he.symm⟩
        · subst he; exact ⟨FStep.id i hi, rfl⟩) env (fnodeSize x) pfx stack x w hw
  | d + 1, pfx, stack, env, x, w, hw =>
      evalStepSubData_sound _ (fun p st e y w' h => by
        rcases List.mem_append.mp h with hhi | hch
        · rcases (evalHitIdData_iff p st e y w').mp hhi with ⟨i, hi, he⟩ | ⟨i, hi, he⟩
          · exact ⟨FStep.hit i hi, he.symm⟩
          · subst he; exact ⟨FStep.id i hi, rfl⟩
        · unfold evalChainData at hch
          rw [List.mem_flatMap] at hch
          rcases hch with ⟨⟨i, head, proj⟩, hmem, h1⟩
          rw [mem_enumRows_iff] at hmem
          rcases hmem with ⟨⟨_, hlt⟩, hget⟩
          simp only [Nat.sub_zero] at hlt hget
          rw [List.mem_flatMap] at h1
          rcases h1 with ⟨⟨v, evs₁⟩, hv, h2⟩
          rw [List.mem_map] at h2
          rcases h2 with ⟨⟨out, evs₂⟩, hout, rfl⟩
          obtain ⟨s₁, hs₁⟩ := evalStepData_sound d _ _ proj y (v, evs₁) hv
          obtain ⟨s₂, hs₂⟩ := evalStepData_sound d _ _ head v (out, evs₂) hout
          exact ⟨FStep.chain ⟨i, hlt⟩ hget s₁ s₂, by simp [fstepEvents, hs₁, hs₂]⟩)
        env (fnodeSize x) pfx stack x w hw

private theorem evalStepSubData_env_mem
    (stepEnv : FScopePath → List FScopePath → FNode → FNode → List TraceOut)
    (env : FNode) (sf : Nat) (pfx : FScopePath) (stack : List FScopePath) (x : FNode) (w : TraceOut)
    (h : w ∈ stepEnv pfx stack env x) : w ∈ evalStepSubData stepEnv env sf pfx stack x := by
  cases sf with
  | zero => exact h
  | succ _ => exact List.mem_append_left _ h

private theorem evalStepData_complete_go :
    ∀ {env x out : FNode} (s : FStep env x out) (d sf : Nat) (pfx : FScopePath) (stack : List FScopePath),
      fstepDepth s ≤ d → fnodeSize x ≤ sf →
      (out, fstepEvents pfx stack s) ∈ evalStepSubData
        (match d with
         | 0      => evalHitIdData
         | d' + 1 => fun p st e y => evalHitIdData p st e y ++ evalChainData (evalStepData d') p st e y)
        env sf pfx stack x
  | env, x, out, .hit i h, d, sf, pfx, stack, _, _ => by
      apply evalStepSubData_env_mem
      have hhi := (evalHitIdData_iff pfx stack env x (out, fstepEvents pfx stack (FStep.hit i h))).mpr
        (.inl ⟨i, h, rfl⟩)
      cases d with
      | zero => exact hhi
      | succ _ => exact List.mem_append_left _ hhi
  | env, x, _, .id i h, d, sf, pfx, stack, _, _ => by
      apply evalStepSubData_env_mem
      have hhi := (evalHitIdData_iff pfx stack env x (x, fstepEvents pfx stack (FStep.id i h))).mpr
        (.inr ⟨i, h, rfl⟩)
      cases d with
      | zero => exact hhi
      | succ _ => exact List.mem_append_left _ hhi
  | env, x, out, .chain (head := head) (proj := proj) (v := v) i h s₁ s₂, d, sf, pfx, stack, hd, _ => by
      cases d with
      | zero => simp [fstepDepth] at hd
      | succ d' =>
        have hd1 : fstepDepth s₁ ≤ d' := by simp [fstepDepth] at hd; omega
        have hd2 : fstepDepth s₂ ≤ d' := by simp [fstepDepth] at hd; omega
        apply evalStepSubData_env_mem
        apply List.mem_append_right
        unfold evalChainData
        rw [List.mem_flatMap]
        refine ⟨(i.val, head, proj), (mem_enumRows_iff 0 _ _ _ _).mpr ⟨⟨Nat.zero_le _, i.isLt⟩, h⟩, ?_⟩
        rw [List.mem_flatMap]
        let p₁ := pfx ++ [.chainProj i.val]
        let p₂ := pfx ++ [.chainHead i.val]
        have h1 : (v, fstepEvents p₁ (p₁ :: stack) s₁) ∈ evalStepData d' p₁ (p₁ :: stack) proj x := by
          cases d' <;> exact evalStepData_complete_go s₁ _ (fnodeSize x) p₁ (p₁ :: stack) hd1 (Nat.le_refl _)
        have h2 : (out, fstepEvents p₂ (p₂ :: stack) s₂) ∈ evalStepData d' p₂ (p₂ :: stack) head v := by
          cases d' <;> exact evalStepData_complete_go s₂ _ (fnodeSize v) p₂ (p₂ :: stack) hd2 (Nat.le_refl _)
        refine ⟨(v, fstepEvents p₁ (p₁ :: stack) s₁), h1,
                List.mem_map.mpr ⟨(out, fstepEvents p₂ (p₂ :: stack) s₂), h2, rfl⟩⟩
  | env, body, _, .rowLeft (l := l) (r := r) k h s, d, sf, pfx, stack, hd, hsf => by
      have hlt := (fnodeSize_getElem_lt body k).1
      cases sf with
      | zero => omega
      | succ sf' =>
        simp only [evalStepSubData]
        apply List.mem_append_right
        rw [List.mem_flatMap]
        refine ⟨(k.val, l, r), (mem_enumRows_iff 0 _ _ _ _).mpr ⟨⟨Nat.zero_le _, k.isLt⟩, h⟩, ?_⟩
        apply List.mem_append_left
        rw [List.mem_map]
        have hlt' : fnodeSize l < fnodeSize body := by
          have hf : (fRows body)[k].1 = l := congrArg Prod.fst h
          rw [← hf]; exact hlt
        have ih := evalStepData_complete_go s d sf' (pfx ++ [.rowL k.val])
          (if r = scopeKey then (pfx ++ [.rowL k.val]) :: stack else stack) hd (by omega)
        refine ⟨(_, fstepEvents _ _ s), ?_, rfl⟩
        simpa [beq_iff_eq] using ih
  | env, body, _, .rowRight (l := l) (r := r) k h s, d, sf, pfx, stack, hd, hsf => by
      have hlt := (fnodeSize_getElem_lt body k).2
      cases sf with
      | zero => omega
      | succ sf' =>
        simp only [evalStepSubData]
        apply List.mem_append_right
        rw [List.mem_flatMap]
        refine ⟨(k.val, l, r), (mem_enumRows_iff 0 _ _ _ _).mpr ⟨⟨Nat.zero_le _, k.isLt⟩, h⟩, ?_⟩
        apply List.mem_append_right
        rw [List.mem_map]
        have hlt' : fnodeSize r < fnodeSize body := by
          have hs : (fRows body)[k].2 = r := congrArg Prod.snd h
          rw [← hs]; exact hlt
        have ih := evalStepData_complete_go s d sf' (pfx ++ [.rowR k.val]) stack hd (by omega)
        exact ⟨(_, fstepEvents _ _ s), ih, rfl⟩

/-- **Completeness of `evalStepData`:** EVERY 5-rule `FStep env x out` of depth `≤ d` appears
    with its EXACT `fstepEvents` in `evalStepData d pfx stack env x`! -/
theorem evalStepData_complete {env x out : FNode} (s : FStep env x out) (d : Nat)
    (pfx : FScopePath) (stack : List FScopePath) (hd : fstepDepth s ≤ d) :
    (out, fstepEvents pfx stack s) ∈ evalStepData d pfx stack env x := by
  cases d <;> exact evalStepData_complete_go s _ (fnodeSize x) pfx stack hd (Nat.le_refl _)

/-- **Witness-Preserving Multi-Step Evaluator (`evalReachData`):**
    Enumerates ALL `(out, freachEvents [] [] r)` pairs up to `(d, fuel)` WITHOUT early output dedup! -/
def evalReachData (d : Nat) : Nat → FNode → FNode → List TraceOut
  | 0,        _,   x => [(x, [])]
  | fuel + 1, env, x =>
      (x, []) ::
        (evalStepData d [] [] env x).flatMap fun (mid, evs₁) =>
          (evalReachData d fuel env mid).map fun (out, evs₂) =>
            (out, evs₁ ++ evs₂)

/-- **Soundness of `evalReachData`:** Every emitted `(out, evs)` comes from an actual `FReach env x out`! -/
theorem evalReachData_sound (d : Nat) :
    ∀ (fuel : Nat) (env x : FNode) (w : TraceOut),
      w ∈ evalReachData d fuel env x →
      ∃ r : FReach env x w.1, freachEvents [] [] r = w.2
  | 0, env, x, w, hw => by
      simp only [evalReachData, List.mem_singleton] at hw
      subst hw; exact ⟨FReach.refl x, by simp [freachEvents]⟩
  | fuel + 1, env, x, w, hw => by
      simp only [evalReachData, List.mem_cons] at hw
      rcases hw with rfl | hrest
      · exact ⟨FReach.refl x, by simp [freachEvents]⟩
      · rw [List.mem_flatMap] at hrest
        rcases hrest with ⟨⟨mid, evs₁⟩, hs, hmap⟩
        rw [List.mem_map] at hmap
        rcases hmap with ⟨⟨out, evs₂⟩, hr, rfl⟩
        obtain ⟨s, hs'⟩ := evalStepData_sound d [] [] env x (mid, evs₁) hs
        obtain ⟨r, hr'⟩ := evalReachData_sound d fuel env mid (out, evs₂) hr
        exact ⟨FReach.step s r, by simp [freachEvents, hs', hr']⟩

/-- **Completeness of `evalReachData`:** EVERY `FReach env x out` bounded by `(d, fuel)` appears
    in `evalReachData d fuel env x` with its exact `freachEvents`! -/
theorem evalReachData_complete :
    ∀ {env x out : FNode} (r : FReach env x out) (d fuel : Nat),
      freachMaxDepth r ≤ d → freachLen r ≤ fuel →
      (out, freachEvents [] [] r) ∈ evalReachData d fuel env x
  | env, x, _, .refl _, d, fuel, _, _ => by cases fuel <;> simp [evalReachData, freachEvents]
  | env, x, out, .step s rest, d, fuel, hd, hl => by
      cases fuel with
      | zero => simp [freachLen] at hl
      | succ fuel' =>
        have hds : fstepDepth s ≤ d := by simp [freachMaxDepth] at hd; omega
        have hdr : freachMaxDepth rest ≤ d := by simp [freachMaxDepth] at hd; omega
        have hlr : freachLen rest ≤ fuel' := by simp [freachLen] at hl; omega
        simp only [evalReachData, List.mem_cons]
        right
        rw [List.mem_flatMap]
        refine ⟨(_, fstepEvents [] [] s), evalStepData_complete s d [] [] hds, ?_⟩
        rw [List.mem_map]
        exact ⟨(out, freachEvents [] [] rest), evalReachData_complete rest d fuel' hdr hlr, by simp [freachEvents]⟩

/-- **Admissible Witness-Preserving Evaluator (Exact Spec Pipeline):**
    Candidate derivations → Coherence & Resource Constraints → Admissible Witnesses! -/
def evalAdmissible (d fuel : Nat) (pol : BudgetPolicy) (env x : FNode) : List TraceOut :=
  (evalReachData d fuel env x).filter fun w =>
    checkCoherent w.2 && checkBudget pol w.2

/-- **Exact Soundness & Completeness of `evalAdmissible`:**
    - Every emitted `(out, evs)` is backed by an admissible `FReach env x out`!
    - Every admissible `FReach env x out` bounded by `(d, fuel)` appears with its exact events! -/
theorem evalAdmissible_sound_complete (d fuel : Nat) (pol : BudgetPolicy) (env x : FNode) :
    (∀ w ∈ evalAdmissible d fuel pol env x,
        ∃ r : FReach env x w.1, freachEvents [] [] r = w.2 ∧
          IsCoherent w.2 ∧ SatisfiesBudget pol w.2) ∧
    (∀ {out : FNode} (r : FReach env x out),
        freachMaxDepth r ≤ d → freachLen r ≤ fuel →
        IsCoherent (freachEvents [] [] r) → SatisfiesBudget pol (freachEvents [] [] r) →
        (out, freachEvents [] [] r) ∈ evalAdmissible d fuel pol env x) := by
  constructor
  · intro w hw
    simp only [evalAdmissible, List.mem_filter, Bool.and_eq_true, checkCoherent_iff, checkBudget_iff] at hw
    obtain ⟨r, hr⟩ := evalReachData_sound d fuel env x w hw.1
    exact ⟨r, hr, hw.2.1, hw.2.2⟩
  · intro out r hd hl hc hb
    simp only [evalAdmissible, List.mem_filter, Bool.and_eq_true, checkCoherent_iff, checkBudget_iff]
    exact ⟨evalReachData_complete r d fuel hd hl, hc, hb⟩

/-- **Incremental-Pruning Witness Evaluator (Semantics-Preserving Fast Path):**
    Prunes incoherent / over-budget partial traces as soon as a step violates a constraint! -/
def evalAdmissibleIncGo (d : Nat) (pol : BudgetPolicy) (env : FNode) :
    Nat → FNode → List FHitEvent → List TraceOut
  | 0,        cur, accEvs =>
      if checkCoherent accEvs && checkBudget pol accEvs then [(cur, accEvs)] else []
  | fuel + 1, cur, accEvs =>
      if checkCoherent accEvs && checkBudget pol accEvs then
        (cur, accEvs) ::
          (evalStepData d [] [] env cur).flatMap fun (mid, evs₁) =>
            let nextEvs := accEvs ++ evs₁
            if checkCoherent nextEvs && checkBudget pol nextEvs then
              evalAdmissibleIncGo d pol env fuel mid nextEvs
            else []
      else []

def evalAdmissibleInc (d fuel : Nat) (pol : BudgetPolicy) (env x : FNode) : List TraceOut :=
  evalAdmissibleIncGo d pol env fuel x []

private theorem evalAdmissibleIncGo_mem_iff (d : Nat) (pol : BudgetPolicy) (env : FNode) :
    ∀ (fuel : Nat) (cur : FNode) (accEvs : List FHitEvent) (w : TraceOut),
      w ∈ evalAdmissibleIncGo d pol env fuel cur accEvs ↔
      (∃ evs', (w.1, evs') ∈ evalReachData d fuel env cur ∧ w.2 = accEvs ++ evs' ∧
       IsCoherent w.2 ∧ SatisfiesBudget pol w.2)
  | 0, cur, accEvs, (out, evs) => by
      simp only [evalAdmissibleIncGo, evalReachData, List.mem_singleton]
      by_cases hok : (checkCoherent accEvs && checkBudget pol accEvs) = true
      · simp only [hok, ↓reduceIte, List.mem_singleton, Prod.mk.injEq]
        simp only [Bool.and_eq_true, checkCoherent_iff, checkBudget_iff] at hok
        constructor
        · rintro ⟨rfl, rfl⟩
          exact ⟨[], ⟨rfl, rfl⟩, by simp, hok.1, hok.2⟩
        · rintro ⟨evs', ⟨rfl, rfl⟩, rfl, _, _⟩
          exact ⟨rfl, by simp⟩
      · simp only [hok, Bool.false_eq_true, ↓reduceIte, List.not_mem_nil, false_iff, not_exists, not_and]
        intro evs' hpair heq hc hb
        obtain ⟨rfl, rfl⟩ := Prod.mk.inj hpair
        simp only [List.append_nil] at heq; subst heq
        exact hok (Bool.and_eq_true _ _ |>.mpr ⟨(checkCoherent_iff _).mpr hc, (checkBudget_iff _ _).mpr hb⟩)
  | fuel + 1, cur, accEvs, (out, evs) => by
      simp only [evalAdmissibleIncGo]
      by_cases hok : (checkCoherent accEvs && checkBudget pol accEvs) = true
      · simp only [hok, ↓reduceIte, List.mem_cons, List.mem_flatMap, Prod.mk.injEq]
        simp only [Bool.and_eq_true, checkCoherent_iff, checkBudget_iff] at hok
        constructor
        · rintro (⟨rfl, rfl⟩ | ⟨⟨mid, evs₁⟩, hs, hrest⟩)
          · exact ⟨[], by simp [evalReachData], by simp, hok.1, hok.2⟩
          · by_cases hnext : (checkCoherent (accEvs ++ evs₁) && checkBudget pol (accEvs ++ evs₁)) = true
            · simp only [hnext, ↓reduceIte] at hrest
              obtain ⟨evs₂, hmem2, heq, hc, hb⟩ := (evalAdmissibleIncGo_mem_iff d pol env fuel mid (accEvs ++ evs₁) (out, evs)).mp hrest
              refine ⟨evs₁ ++ evs₂, ?_, by simpa [List.append_assoc] using heq, hc, hb⟩
              simp only [evalReachData, List.mem_cons]
              right; rw [List.mem_flatMap]
              exact ⟨(mid, evs₁), hs, List.mem_map.mpr ⟨(out, evs₂), hmem2, rfl⟩⟩
            · simp [hnext] at hrest
        · rintro ⟨evs', hmem, heq, hc, hb⟩
          simp only [evalReachData, List.mem_cons, List.mem_flatMap, Prod.mk.injEq] at hmem
          rcases hmem with ⟨rfl, rfl⟩ | ⟨⟨mid, evs₁⟩, hs, hmap⟩
          · exact .inl ⟨rfl, by simpa using heq⟩
          · right
            rw [List.mem_map] at hmap
            rcases hmap with ⟨⟨out', evs₂⟩, hr', hpair⟩
            obtain ⟨rfl, rfl⟩ := Prod.mk.inj hpair
            have heq' : evs = (accEvs ++ evs₁) ++ evs₂ := by simpa [List.append_assoc] using heq
            have hc1 : IsCoherent (accEvs ++ evs₁) := isCoherent_prefix (heq' ▸ hc)
            have hb1 : SatisfiesBudget pol (accEvs ++ evs₁) := satisfiesBudget_prefix (heq' ▸ hb)
            have hnext : (checkCoherent (accEvs ++ evs₁) && checkBudget pol (accEvs ++ evs₁)) = true :=
              Bool.and_eq_true _ _ |>.mpr ⟨(checkCoherent_iff _).mpr hc1, (checkBudget_iff _ _).mpr hb1⟩
            refine ⟨(mid, evs₁), hs, ?_⟩
            simp only [hnext, ↓reduceIte]
            exact (evalAdmissibleIncGo_mem_iff d pol env fuel mid (accEvs ++ evs₁) (out', evs)).mpr
              ⟨evs₂, hr', heq', hc, hb⟩
      · simp only [hok, Bool.false_eq_true, ↓reduceIte, List.not_mem_nil, false_iff, not_exists, not_and]
        intro evs' _ heq hc hb
        have hc0 := isCoherent_prefix (heq ▸ hc)
        have hb0 := satisfiesBudget_prefix (heq ▸ hb)
        exact hok (Bool.and_eq_true _ _ |>.mpr ⟨(checkCoherent_iff _).mpr hc0, (checkBudget_iff _ _).mpr hb0⟩)

/-- **Theorem (Incremental Pruning Preserves Exact Admissible Semantics!):**
    `evalAdmissibleInc` emits the EXACT SAME `(out, evs)` witness set as full-trace `evalAdmissible`! -/
theorem evalAdmissibleInc_mem_iff (d fuel : Nat) (pol : BudgetPolicy) (env x : FNode) (w : TraceOut) :
    w ∈ evalAdmissibleInc d fuel pol env x ↔ w ∈ evalAdmissible d fuel pol env x := by
  rw [evalAdmissibleInc, evalAdmissibleIncGo_mem_iff]
  simp only [List.nil_append, evalAdmissible, List.mem_filter, Bool.and_eq_true,
             checkCoherent_iff, checkBudget_iff]
  constructor
  · rintro ⟨evs', hmem, heq, hc, hb⟩
    rcases w with ⟨out, evs⟩; dsimp only at heq; subst heq
    exact ⟨hmem, hc, hb⟩
  · rintro ⟨hmem, hc, hb⟩
    exact ⟨w.2, hmem, rfl, hc, hb⟩

/-- Final optional projection to distinct terminal (normal-form) output values —
    deduplication happens ONLY AFTER constraint validation! -/
def isNormal (d : Nat) (env n : FNode) : Bool :=
  (evalStepData d [] [] env n).isEmpty

def dedupFNodes (xs : List FNode) : List FNode :=
  xs.foldl (fun acc x => if acc.contains x then acc else x :: acc) []

def evalTerminalValues (d fuel : Nat) (pol : BudgetPolicy) (env x : FNode) : List FNode :=
  dedupFNodes (((evalAdmissibleInc d fuel pol env x).filter fun w => isNormal d env w.1).map fun w => w.1)

-- ============================================================================
-- 4. PRIORITY 1: END-TO-END 2 / 4 / 16 CORRELATION FROM ORDINARY NODES ONLY!
-- ============================================================================

-- Distinct small-depth inert pure nodes (NONE contains `runToken` or `fVarRef 0 pSlotX`!):
def pRunToken : FNode := FNode.row fOne fOne
def pValA     : FNode := fIndex 3
def pValB     : FNode := fIndex 4
def pSlotX    : FNode := FNode.row fOne (fIndex 2)
def pVarX     : FNode := fVarRef 0 pSlotX

/-- Three ordinary pure program nodes encoding:
    - `prog1`: `let x = choose in ((x, x), (x, x))` — ONE scope frame (2 outcomes)
    - `prog2`: `(let x = choose in (x, x), let x = choose in (x, x))` — TWO scope frames (4 outcomes)
    - `prog3`: `((let x = choose in x, ...), ...)` — FOUR scope frames (16 outcomes) -/
def prog1 : FNode := scopeNode (fPair (fPair pVarX pVarX) (fPair pVarX pVarX))
def prog2 : FNode := fPair (scopeNode (fPair pVarX pVarX)) (scopeNode (fPair pVarX pVarX))
def prog3 : FNode := fPair (fPair (scopeNode pVarX) (scopeNode pVarX))
                           (fPair (scopeNode pVarX) (scopeNode pVarX))

/-- Three ordinary pure workspace nodes applied to the SAME input `pRunToken`! -/
def ws1 : FNode := ofFRows [(prog1, pRunToken), (pValA, pVarX), (pValB, pVarX)]
def ws2 : FNode := ofFRows [(prog2, pRunToken), (pValA, pVarX), (pValB, pVarX)]
def ws3 : FNode := ofFRows [(prog3, pRunToken), (pValA, pVarX), (pValB, pVarX)]

def pBitVal (b : Bool) : FNode := if b then pValB else pValA
def expOut1 (c₁ c₂ c₃ c₄ : Bool) : FNode :=
  scopeNode (fPair (fPair (pBitVal c₁) (pBitVal c₂)) (fPair (pBitVal c₃) (pBitVal c₄)))
def expOut2 (c₁ c₂ c₃ c₄ : Bool) : FNode :=
  fPair (scopeNode (fPair (pBitVal c₁) (pBitVal c₂))) (scopeNode (fPair (pBitVal c₃) (pBitVal c₄)))
def expOut3 (c₁ c₂ c₃ c₄ : Bool) : FNode :=
  fPair (fPair (scopeNode (pBitVal c₁)) (scopeNode (pBitVal c₂)))
        (fPair (scopeNode (pBitVal c₃)) (scopeNode (pBitVal c₄)))

/-- **Theorem 1a (EXECUTABLE END-TO-END: `ws1` → EXACTLY 2 OUTCOMES FROM ORDINARY NODES!):** -/
theorem end_to_end_ws1_exact_2 :
    let r1 := evalTerminalValues 0 5 noBudget ws1 pRunToken
    r1.length = 2 ∧
    expOut1 false false false false ∈ r1 ∧
    expOut1 true true true true ∈ r1 ∧
    expOut1 false false true true ∉ r1 := by
  decide

set_option maxRecDepth 4096 in
/-- **Theorem 1b (EXECUTABLE END-TO-END: `ws2` → EXACTLY 4 OUTCOMES FROM ORDINARY NODES!):** -/
theorem end_to_end_ws2_exact_4 :
    let r2 := evalTerminalValues 0 5 noBudget ws2 pRunToken
    r2.length = 4 ∧
    expOut2 false false false false ∈ r2 ∧
    expOut2 false false true true ∈ r2 ∧
    expOut2 true true false false ∈ r2 ∧
    expOut2 true true true true ∈ r2 ∧
    expOut2 false true false false ∉ r2 := by
  decide

set_option maxRecDepth 4096 in
set_option maxHeartbeats 800000 in
/-- **Theorem 1c (EXECUTABLE END-TO-END: `ws3` → EXACTLY 16 OUTCOMES FROM ORDINARY NODES!):** -/
theorem end_to_end_ws3_exact_16 :
    let r3 := evalTerminalValues 0 5 noBudget ws3 pRunToken
    r3.length = 16 ∧
    expOut3 false true true false ∈ r3 ∧
    expOut3 true false true false ∈ r3 := by
  decide

-- ============================================================================
-- 5. PRIORITY 2: WITNESS-PRESERVING EVALUATION VS. EARLY OUTPUT DEDUPLICATION
-- ============================================================================

def authReq      : FNode := fPair fOne (fIndex 3)
def authApproved : FNode := fPair fOne (fIndex 4)
def authToken    : FNode := fPair fOne (fIndex 5)
def authMid1     : FNode := fPair fOne (fIndex 6)

/-- Workspace where `authReq` reaches `authApproved` via TWO paths:
    - `p₁`: `authReq → authMid1 (uses authToken ONCE) → authApproved`
    - `p₂`: `authReq → authMid2 (uses authToken TWICE!) → authApproved` -/
def authEnv : FNode :=
  ofFRows [
    (fPair authToken fZero, authReq),        -- row 0: path 1 needs 1 auth
    (fPair authToken authToken, authReq),    -- row 1: path 2 needs 2 auths!
    (authMid1, authToken),                   -- row 2: consume authToken
    (authApproved, fPair authMid1 fZero),    -- row 3: path 1 completes → authApproved
    (authApproved, fPair authMid1 authMid1)  -- row 4: path 2 completes → authApproved
  ]

/-- Linear authorization policy: `authToken` may be consumed AT MOST ONCE (`cap = 1`). -/
def linearAuthPolicy : BudgetPolicy := fun e slot =>
  if e == authEnv && slot == authToken then some 1 else none

/-- Naive evaluator that deduplicates by output value BEFORE filtering by resource budget
    (keeping the LAST/2-use witness when two traces share output `authApproved`). -/
def naiveEarlyDedupEval (d fuel : Nat) (pol : BudgetPolicy) (env x : FNode) : List FNode :=
  let all := (evalReachData d fuel env x).filter fun w => isNormal d env w.1
  let deduped := all.foldl (fun acc w =>
    w :: acc.filter (fun w' => w'.1 != w.1)) []
  let kept := deduped.filter fun w =>
    checkCoherent w.2 && checkBudget pol w.2
  kept.map fun w => w.1

/-- **Theorem 2 (WITNESS-PRESERVING VS. EARLY OUTPUT DEDUPLICATION!):**
    Under `linearAuthPolicy` (`cap = 1` on `authToken`):
    1. `naiveEarlyDedupEval` (deduplicating outputs before constraint checking) **FALSELY REJECTS**
       `authApproved` (`authApproved ∉ naiveEarlyDedupEval ...`) because it kept the 2-use trace `p₂`!
    2. Witness-preserving `evalTerminalValues` (filtering constraints BEFORE projection) **RETAINS `p₁`**
       and correctly returns `authApproved`! -/
theorem witness_preserving_beats_early_dedup :
    authApproved ∉ naiveEarlyDedupEval 0 4 linearAuthPolicy authEnv authReq ∧
    authApproved ∈ evalTerminalValues 0 4 linearAuthPolicy authEnv authReq := by
  decide

-- ============================================================================
-- 6. PRIORITY 4: ACTIVATION-IDENTITY PRESERVATION LAWS
-- ============================================================================

/-- Embed any `FStep` along an index-preserving workspace extension `ι : Fin |env₁| → Fin |env₂|`. -/
def embedStep {env₁ env₂ : FNode}
    (ι : Fin (fRows env₁).length → Fin (fRows env₂).length)
    (hι : ∀ i, (fRows env₂)[ι i] = (fRows env₁)[i]) :
    {x out : FNode} → FStep env₁ x out → FStep env₂ x out
  | _, _, .hit i h        => .hit (ι i) ((hι i).trans h)
  | _, _, .id i h         => .id (ι i) ((hι i).trans h)
  | _, _, .chain i h s₁ s₂ => .chain (ι i) ((hι i).trans h) s₁ s₂
  | _, _, .rowLeft k h s  => .rowLeft k h (embedStep ι hι s)
  | _, _, .rowRight k h s => .rowRight k h (embedStep ι hι s)

def embedReach {env₁ env₂ : FNode}
    (ι : Fin (fRows env₁).length → Fin (fRows env₂).length)
    (hι : ∀ i, (fRows env₂)[ι i] = (fRows env₁)[i]) :
    {a b : FNode} → FReach env₁ a b → FReach env₂ a b
  | _, _, .refl a   => .refl a
  | _, _, .step s r => .step (embedStep ι hι s) (embedReach ι hι r)

/-- Exact event mapping induced by `ι` on flat (depth-0) derivations:
    **`actPath` and `slot` are STRICTLY UNCHANGED!** Only `env` and `rowIdx` transport via `ι`! -/
def mapEventEnv (env₁ env₂ : FNode) (ι : Fin (fRows env₁).length → Fin (fRows env₂).length)
    (ev : FHitEvent) : FHitEvent :=
  if h : ev.env = env₁ ∧ ev.rowIdx < (fRows env₁).length then
    ⟨ev.actPath, env₂, ev.slot, (ι ⟨ev.rowIdx, h.2⟩).val⟩
  else ev

theorem embedStep_events_exact {env₁ env₂ : FNode}
    (ι : Fin (fRows env₁).length → Fin (fRows env₂).length)
    (hι : ∀ i, (fRows env₂)[ι i] = (fRows env₁)[i]) :
    ∀ (pfx : FScopePath) (stack : List FScopePath)
      {x out : FNode} (s : FStep env₁ x out), fstepDepth s = 0 →
      fstepEvents pfx stack (embedStep ι hι s) =
      (fstepEvents pfx stack s).map (mapEventEnv env₁ env₂ ι)
  | pfx, stack, _, _, .hit i _, _ => by
      simp [embedStep, fstepEvents, mapEventEnv, i.isLt]
  | _, _, _, _, .id _ _, _ => by
      simp [embedStep, fstepEvents]
  | _, _, _, _, .chain _ _ _ _, hflat => by
      simp [fstepDepth] at hflat
  | pfx, stack, _, _, .rowLeft _ _ s, hflat =>
      embedStep_events_exact ι hι _ _ s hflat
  | pfx, stack, _, _, .rowRight _ _ s, hflat =>
      embedStep_events_exact ι hι _ _ s hflat

theorem embedReach_events_exact {env₁ env₂ : FNode}
    (ι : Fin (fRows env₁).length → Fin (fRows env₂).length)
    (hι : ∀ i, (fRows env₂)[ι i] = (fRows env₁)[i])
    (pfx : FScopePath) (stack : List FScopePath)
    {a b : FNode} (r : FReach env₁ a b) (hflat : freachMaxDepth r = 0) :
    freachEvents pfx stack (embedReach ι hι r) =
    (freachEvents pfx stack r).map (mapEventEnv env₁ env₂ ι) := by
  induction r with
  | refl _ => simp [embedReach, freachEvents]
  | step s rest ih =>
    have hds : fstepDepth s = 0 := by simp [freachMaxDepth] at hflat; omega
    have hdr : freachMaxDepth rest = 0 := by simp [freachMaxDepth] at hflat; omega
    simp only [embedReach, freachEvents, List.map_append]
    rw [embedStep_events_exact ι hι pfx stack s hds, ih hdr]

private theorem flatStep_events_env {env₁ : FNode} :
    ∀ (pfx : FScopePath) (stack : List FScopePath) {x out : FNode} (s : FStep env₁ x out),
      fstepDepth s = 0 →
      ∀ ev ∈ fstepEvents pfx stack s, ev.env = env₁ ∧ ev.rowIdx < (fRows env₁).length
  | _, _, _, _, .hit i _, _, ev, hev => by simp [fstepEvents] at hev; subst hev; exact ⟨rfl, i.isLt⟩
  | _, _, _, _, .id _ _, _, ev, hev => by simp [fstepEvents] at hev
  | _, _, _, _, .chain _ _ _ _, hf, _, _ => by simp [fstepDepth] at hf
  | pfx, stack, _, _, .rowLeft _ _ s, hf, ev, hev => flatStep_events_env _ _ s hf ev hev
  | pfx, stack, _, _, .rowRight _ _ s, hf, ev, hev => flatStep_events_env _ _ s hf ev hev

/-- **Theorem 3a (Workspace Extension & Row Permutation Preserve Activation Paths & Coherence!):**
    For ANY injective row embedding `ι : Fin |env₁| ↪ Fin |env₂|` (covering BOTH workspace extension
    `env₁ ⊆ env₂` AND arbitrary row permutations `Perm (fRows env₁) (fRows env₂)`!):
    1. Every event's `actPath` and `slot` are **IDENTICALLY PRESERVED**.
    2. Coherence of `embedReach ι hι r` holds **IFF** `r` is coherent! -/
theorem embed_preserves_coherence {env₁ env₂ : FNode}
    (ι : Fin (fRows env₁).length → Fin (fRows env₂).length)
    (hι : ∀ i, (fRows env₂)[ι i] = (fRows env₁)[i])
    (hinj : ∀ i₁ i₂, ι i₁ = ι i₂ → i₁ = i₂)
    {a b : FNode} (r : FReach env₁ a b) (hflat : freachMaxDepth r = 0) :
    IsCoherent (freachEvents [] [] (embedReach ι hι r)) ↔ IsCoherent (freachEvents [] [] r) := by
  have hall : ∀ ev ∈ freachEvents [] [] r, ev.env = env₁ ∧ ev.rowIdx < (fRows env₁).length := by
    clear hι hinj ι
    induction r with
    | refl _ => intro ev hev; simp [freachEvents] at hev
    | step s rest ih =>
      have hds : fstepDepth s = 0 := by simp [freachMaxDepth] at hflat; omega
      have hdr : freachMaxDepth rest = 0 := by simp [freachMaxDepth] at hflat; omega
      intro ev hev
      simp only [freachEvents, List.mem_append] at hev
      rcases hev with hs | hr
      · exact flatStep_events_env [] [] s hds ev hs
      · exact ih hdr ev hr
  rw [embedReach_events_exact ι hι [] [] r hflat]
  constructor
  · intro hc e₁ h1 e₂ h2 hp he hs
    obtain ⟨he1, hl1⟩ := hall e₁ h1
    obtain ⟨he2, hl2⟩ := hall e₂ h2
    have hm1 : mapEventEnv env₁ env₂ ι e₁ ∈ (freachEvents [] [] r).map (mapEventEnv env₁ env₂ ι) :=
      List.mem_map.mpr ⟨e₁, h1, rfl⟩
    have hm2 : mapEventEnv env₁ env₂ ι e₂ ∈ (freachEvents [] [] r).map (mapEventEnv env₁ env₂ ι) :=
      List.mem_map.mpr ⟨e₂, h2, rfl⟩
    have hm1' : mapEventEnv env₁ env₂ ι e₁ = ⟨e₁.actPath, env₂, e₁.slot, (ι ⟨e₁.rowIdx, hl1⟩).val⟩ := by
      simp [mapEventEnv, he1, hl1]
    have hm2' : mapEventEnv env₁ env₂ ι e₂ = ⟨e₂.actPath, env₂, e₂.slot, (ι ⟨e₂.rowIdx, hl2⟩).val⟩ := by
      simp [mapEventEnv, he2, hl2]
    have hidx := hc _ hm1 _ hm2 (by rw [hm1', hm2']; exact hp) (by rw [hm1', hm2']) (by rw [hm1', hm2']; exact hs)
    rw [hm1', hm2'] at hidx
    have hfin : ι ⟨e₁.rowIdx, hl1⟩ = ι ⟨e₂.rowIdx, hl2⟩ := Fin.ext hidx
    exact congrArg Fin.val (hinj _ _ hfin)
  · intro hc e₁' hm1 e₂' hm2 hp he hs
    rw [List.mem_map] at hm1 hm2
    rcases hm1 with ⟨e₁, h1, rfl⟩
    rcases hm2 with ⟨e₂, h2, rfl⟩
    obtain ⟨he1, hl1⟩ := hall e₁ h1
    obtain ⟨he2, hl2⟩ := hall e₂ h2
    have hm1' : mapEventEnv env₁ env₂ ι e₁ = ⟨e₁.actPath, env₂, e₁.slot, (ι ⟨e₁.rowIdx, hl1⟩).val⟩ := by
      simp [mapEventEnv, he1, hl1]
    have hm2' : mapEventEnv env₁ env₂ ι e₂ = ⟨e₂.actPath, env₂, e₂.slot, (ι ⟨e₂.rowIdx, hl2⟩).val⟩ := by
      simp [mapEventEnv, he2, hl2]
    rw [hm1', hm2'] at hp hs ⊢
    have hrow : e₁.rowIdx = e₂.rowIdx := hc e₁ h1 e₂ h2 hp (he1.trans he2.symm) hs
    have hfin : (⟨e₁.rowIdx, hl1⟩ : Fin (fRows env₁).length) = ⟨e₂.rowIdx, hl2⟩ := Fin.ext hrow
    exact congrArg (fun f => (ι f).val) hfin

set_option maxRecDepth 4096 in
/-- Concrete executable check: reversing the rows of `ws2` yields the EXACT same 4 outcomes! -/
theorem ws2_row_perm_same_4_outcomes :
    let ws2Rev := ofFRows (fRows ws2).reverse
    (evalTerminalValues 0 5 noBudget ws2Rev pRunToken).length = 4 ∧
    (evalTerminalValues 0 5 noBudget ws2Rev pRunToken).all
      (fun n => (evalTerminalValues 0 5 noBudget ws2 pRunToken).contains n) = true := by
  decide

/-- **Theorem 3b (Carry/Borrow Injective Path Reindexing & Activation-Keyed Memoization):**
    1. Any injective path reindexing `ρ : FScopePath → FScopePath` preserves `IsCoherent` identically.
    2. Activation-keyed memoization (`evs ++ evs`) preserves `IsCoherent` identically. -/
theorem fcoherence_reindex_and_memo (ρ : FScopePath → FScopePath)
    (hinj : ∀ p₁ p₂, ρ p₁ = ρ p₂ → p₁ = p₂) (evs : List FHitEvent) :
    (IsCoherent (evs.map fun e => ⟨ρ e.actPath, e.env, e.slot, e.rowIdx⟩) ↔ IsCoherent evs) ∧
    (IsCoherent (evs ++ evs) ↔ IsCoherent evs) := by
  constructor
  · constructor
    · intro h e₁ h1 e₂ h2 hp he hs
      have hm1 : (⟨ρ e₁.actPath, e₁.env, e₁.slot, e₁.rowIdx⟩ : FHitEvent) ∈
          evs.map (fun e => ⟨ρ e.actPath, e.env, e.slot, e.rowIdx⟩) :=
        List.mem_map.mpr ⟨e₁, h1, rfl⟩
      have hm2 : (⟨ρ e₂.actPath, e₂.env, e₂.slot, e₂.rowIdx⟩ : FHitEvent) ∈
          evs.map (fun e => ⟨ρ e.actPath, e.env, e.slot, e.rowIdx⟩) :=
        List.mem_map.mpr ⟨e₂, h2, rfl⟩
      exact h ⟨ρ e₁.actPath, e₁.env, e₁.slot, e₁.rowIdx⟩ hm1
              ⟨ρ e₂.actPath, e₂.env, e₂.slot, e₂.rowIdx⟩ hm2 (congrArg ρ hp) he hs
    · intro h e₁' hm1 e₂' hm2 hp he hs
      rw [List.mem_map] at hm1 hm2
      rcases hm1 with ⟨e₁, h1, rfl⟩
      rcases hm2 with ⟨e₂, h2, rfl⟩
      exact h e₁ h1 e₂ h2 (hinj _ _ hp) he hs
  · constructor
    · exact isCoherent_prefix
    · intro h e₁ h1 e₂ h2 hp he hs
      simp only [List.mem_append, or_self] at h1 h2
      exact h e₁ h1 e₂ h2 hp he hs

-- ============================================================================
-- 7. PRIORITY 5: UNIVERSAL MULTI-STEP STRUCTURAL MATCHING IN 5-RULE `FStep`
--    (3-ROW FINITE WORKSPACE DECIDING `bs₁ = bs₂` FOR ALL `List Bool`!)
-- ============================================================================

-- Distinct inert constructor tags (left = `fOne`, right = `fIndex (k + 2)`):
-- NONE of these tags (nor any subnode of them) has the form `FNode.row fZero tagBit*`!
def tag0L    : FNode := FNode.row fOne (fIndex 2)
def tag1L    : FNode := FNode.row fOne (fIndex 3)
def tag0R    : FNode := FNode.row fOne (fIndex 4)
def tag1R    : FNode := FNode.row fOne (fIndex 5)
def tagLockL : FNode := FNode.row fOne (fIndex 6)
def tagLockR : FNode := FNode.row fOne (fIndex 7)

def bitTagL (b : Bool) : FNode := if b then tag1L else tag0L
def bitTagR (b : Bool) : FNode := if b then tag1R else tag0R

/-- Spine-encoded arbitrary-length bitstrings (`List Bool`) on left and right. -/
def encL : List Bool → FNode
  | []      => fZero
  | b :: bs => FNode.row (encL bs) (bitTagL b)

def encR : List Bool → FNode
  | []      => fZero
  | b :: bs => FNode.row (encR bs) (bitTagR b)

def lockPair (a b : FNode) : FNode :=
  ofFRows [(a, tagLockL), (b, tagLockR)]

/-- 1-row peeling workspaces with `head = fZero` (so `chain` & `id` inside them are impossible!). -/
def peel0L : FNode := FNode.row fZero (FNode.row fZero tag0L)
def peel1L : FNode := FNode.row fZero (FNode.row fZero tag1L)
def peel0R : FNode := FNode.row fZero (FNode.row fZero tag0R)
def peel1R : FNode := FNode.row fZero (FNode.row fZero tag1R)

/-- **3-Row Static Finite Workspace Deciding `bs₁ = bs₂` for ALL Arbitrary-Length `List Bool`!**
    - Row 0: `(peel0R, peel0L)` — `chain` peels a `0` from BOTH sides in lockstep.
    - Row 1: `(peel1R, peel1L)` — `chain` peels a `1` from BOTH sides in lockstep.
    - Row 2: `(fZero, lockPair fZero fZero)` — base case `(nil, nil) ↦ 0`. -/
def envBitsEq : FNode :=
  ofFRows [
    (peel0R, peel0L),
    (peel1R, peel1L),
    (fZero, lockPair fZero fZero)
  ]

private theorem fstep_zero_false {x out : FNode} (s : FStep fZero x out) : False := by
  generalize he : fZero = env at s
  induction s with
  | hit i _ | id i _ | chain i _ _ _ _ _ =>
    subst he; exact Nat.not_lt_zero i.val i.isLt
  | rowLeft _ _ _ ih | rowRight _ _ _ ih => exact ih he

private theorem frow_inj {a b c d : FNode} (h : FNode.row a b = FNode.row c d) : a = c ∧ b = d := by
  simpa [FNode.row] using h

private theorem row_fin_eq {a b l r : FNode} (i : Fin (fRows (FNode.row a b)).length)
    (h : (fRows (FNode.row a b))[i] = (l, r)) : l = a ∧ r = b := by
  have hi : i.val = 0 := by have := i.isLt; simp [FNode.row, fRows, frowListToList] at this; omega
  have h0 : (fRows (FNode.row a b))[i] = (a, b) := by
    have heq : i = ⟨0, Nat.zero_lt_succ 0⟩ := Fin.ext hi
    subst heq; rfl
  exact Prod.mk.inj (h.symm.trans h0)

private theorem envBitsEq_fin_cases (i : Fin (fRows envBitsEq).length) {l r : FNode}
    (h : (fRows envBitsEq)[i] = (l, r)) :
    (l = peel0R ∧ r = peel0L) ∨ (l = peel1R ∧ r = peel1L) ∨ (l = fZero ∧ r = lockPair fZero fZero) := by
  rcases i with ⟨iv, hiv⟩
  have hlt : iv < 3 := hiv
  match iv with
  | 0 =>
    have h0 : (fRows envBitsEq)[0] = (peel0R, peel0L) := rfl
    exact .inl (Prod.mk.inj (h.symm.trans h0))
  | 1 =>
    have h1 : (fRows envBitsEq)[1] = (peel1R, peel1L) := rfl
    exact .inr (.inl (Prod.mk.inj (h.symm.trans h1)))
  | 2 =>
    have h2 : (fRows envBitsEq)[2] = (fZero, lockPair fZero fZero) := rfl
    exact .inr (.inr (Prod.mk.inj (h.symm.trans h2)))
  | iv' + 3 => omega

private theorem lockPair_fin_cases {a b l r : FNode} (k : Fin (fRows (lockPair a b)).length)
    (h : (fRows (lockPair a b))[k] = (l, r)) :
    (k.val = 0 ∧ l = a ∧ r = tagLockL) ∨ (k.val = 1 ∧ l = b ∧ r = tagLockR) := by
  rcases k with ⟨kv, hkv⟩
  have hlt : kv < 2 := hkv
  match kv with
  | 0 =>
    have h0 : (fRows (lockPair a b))[0] = (a, tagLockL) := rfl
    exact .inl ⟨rfl, Prod.mk.inj (h.symm.trans h0)⟩
  | 1 =>
    have h1 : (fRows (lockPair a b))[1] = (b, tagLockR) := rfl
    exact .inr ⟨rfl, Prod.mk.inj (h.symm.trans h1)⟩
  | kv' + 2 => omega

private theorem envBitsEq_no_id (i : Fin (fRows envBitsEq).length)
    (h : (fRows envBitsEq)[i] = (fZero, fZero)) : False := by
  rcases envBitsEq_fin_cases i h with ⟨h1, _⟩ | ⟨h1, _⟩ | ⟨_, h2⟩
  · cases h1
  · cases h1
  · cases h2

private def listSnocRec {α : Type} {motive : List α → Type}
    (nil : motive []) (snoc : ∀ xs x, motive xs → motive (xs ++ [x])) :
    ∀ (xs : List α), motive xs :=
  let rec go : ∀ (n : Nat) (xs : List α), xs.length = n → motive xs
    | 0, [], _ => nil
    | 0, _ :: _, h => False.elim (by simp at h)
    | n + 1, xs, h =>
        match hlast : xs.reverse with
        | [] => False.elim (by have := congrArg List.length hlast; simp [h] at this)
        | last :: revInit =>
            have hrev : xs = revInit.reverse ++ [last] := by
              have := congrArg List.reverse hlast
              simpa using this
            have hlen : revInit.reverse.length = n := by
              have := congrArg List.length hrev
              simp only [h, List.length_append, List.length_singleton] at this
              omega
            hrev ▸ snoc revInit.reverse last (go n revInit.reverse hlen)
  fun xs => go xs.length xs rfl

private def peelSingleStepL (b : Bool) :
    ∀ (bs : List Bool),
      FStep (if b then peel1L else peel0L) (encL (bs ++ [b])) (encL bs)
  | [] => by cases b <;> exact FStep.hit ⟨0, Nat.zero_lt_succ 0⟩ rfl
  | c :: bs =>
      FStep.rowLeft (body := FNode.row (encL (bs ++ [b])) (bitTagL c)) ⟨0, Nat.zero_lt_succ 0⟩ rfl
        (peelSingleStepL b bs)

private def peelSingleStepR (b : Bool) :
    ∀ (bs : List Bool),
      FStep (if b then peel1R else peel0R) (encR (bs ++ [b])) (encR bs)
  | [] => by cases b <;> exact FStep.hit ⟨0, Nat.zero_lt_succ 0⟩ rfl
  | c :: bs =>
      FStep.rowLeft (body := FNode.row (encR (bs ++ [b])) (bitTagR c)) ⟨0, Nat.zero_lt_succ 0⟩ rfl
        (peelSingleStepR b bs)

/-- Forward direction: for ANY `bs : List Bool`, `lockPair (encL bs) (encR bs)` reaches `fZero`! -/
def bitsEq_forward : ∀ (bs : List Bool), FReach envBitsEq (lockPair (encL bs) (encR bs)) fZero :=
  listSnocRec
    (FReach.step (FStep.hit (env := envBitsEq) ⟨2, by decide⟩ rfl) (FReach.refl fZero))
    (fun bs b ih =>
      have sL : FStep (if b then peel1L else peel0L)
          (lockPair (encL (bs ++ [b])) (encR (bs ++ [b])))
          (lockPair (encL bs) (encR (bs ++ [b]))) :=
        FStep.rowLeft (body := lockPair (encL (bs ++ [b])) (encR (bs ++ [b])))
          ⟨0, Nat.zero_lt_succ 1⟩ rfl (peelSingleStepL b bs)
      have sR : FStep (if b then peel1R else peel0R)
          (lockPair (encL bs) (encR (bs ++ [b])))
          (lockPair (encL bs) (encR bs)) :=
        FStep.rowLeft (body := lockPair (encL bs) (encR (bs ++ [b])))
          ⟨1, Nat.succ_lt_succ (Nat.zero_lt_succ 0)⟩ rfl (peelSingleStepR b bs)
      have sBoth : FStep envBitsEq
          (lockPair (encL (bs ++ [b])) (encR (bs ++ [b])))
          (lockPair (encL bs) (encR bs)) := by
        cases b
        · exact FStep.chain (env := envBitsEq) ⟨0, by decide⟩ rfl sL sR
        · exact FStep.chain (env := envBitsEq) ⟨1, by decide⟩ rfl sL sR
      FReach.step sBoth ih)

private theorem peel_no_step_on_fZero (tag : FNode) {out : FNode}
    (s : FStep (FNode.row fZero (FNode.row fZero tag)) fZero out) : False := by
  generalize he : FNode.row fZero (FNode.row fZero tag) = env at s
  generalize hx : fZero = x at s
  cases s with
  | hit i h => subst he; subst hx; cases (row_fin_eq i h).2
  | id i h => subst he; cases (row_fin_eq i h).2
  | chain i h _ s₂ => subst he; obtain ⟨rfl, _⟩ := row_fin_eq i h; exact fstep_zero_false s₂
  | rowLeft k _ _ | rowRight k _ _ => subst hx; exact Nat.not_lt_zero k.val k.isLt

private theorem peel_no_step_on_fIndex (tag : FNode) (htag : ∃ r, tag = FNode.row fOne r) :
    ∀ n {out : FNode}, FStep (FNode.row fZero (FNode.row fZero tag)) (fIndex n) out → False
  | 0, _, s => peel_no_step_on_fZero tag s
  | m + 1, out, s => by
      generalize he : FNode.row fZero (FNode.row fZero tag) = env at s
      generalize hx : fIndex (m + 1) = x at s
      cases s with
      | hit i h =>
        subst he; subst hx
        have htagEq : fIndex m = tag := (frow_inj (row_fin_eq i h).2).2
        rcases htag with ⟨r, rfl⟩
        cases m with
        | zero => cases htagEq
        | succ _ => cases (frow_inj htagEq).1
      | id i h => subst he; cases (row_fin_eq i h).2
      | chain i h _ s₂ => subst he; obtain ⟨rfl, _⟩ := row_fin_eq i h; exact fstep_zero_false s₂
      | rowLeft k hg sl =>
        subst he; subst hx
        obtain ⟨rfl, _⟩ := row_fin_eq k hg
        exact peel_no_step_on_fZero tag sl
      | rowRight k hg sr =>
        subst he; subst hx
        obtain ⟨_, rfl⟩ := row_fin_eq k hg
        exact peel_no_step_on_fIndex tag htag m sr

private theorem peel_no_step_on_oneTag (tag : FNode) (htag : ∃ r, tag = FNode.row fOne r)
    (m : Nat) {out : FNode} (s : FStep (FNode.row fZero (FNode.row fZero tag)) (FNode.row fOne (fIndex m)) out) :
    False := by
  generalize he : FNode.row fZero (FNode.row fZero tag) = env at s
  generalize hx : FNode.row fOne (fIndex m) = x at s
  cases s with
  | hit i h =>
    subst he; subst hx
    cases (frow_inj (row_fin_eq i h).2).1
  | id i h => subst he; exact False.elim (by cases (row_fin_eq i h).2)
  | chain i h _ s₂ =>
    subst he; obtain ⟨rfl, _⟩ := row_fin_eq i h; exact fstep_zero_false s₂
  | rowLeft k hg sl =>
    subst he; subst hx
    obtain ⟨rfl, _⟩ := row_fin_eq k hg
    exact peel_no_step_on_fIndex tag htag 1 sl
  | rowRight k hg sr =>
    subst he; subst hx
    obtain ⟨_, rfl⟩ := row_fin_eq k hg
    exact peel_no_step_on_fIndex tag htag m sr

private theorem peel_on_encL (tag : FNode) (htag : ∃ r, tag = FNode.row fOne r) :
    ∀ (bs : List Bool) {out : FNode},
      FStep (FNode.row fZero (FNode.row fZero tag)) (encL bs) out →
      ∃ (b : Bool) (bs' : List Bool), tag = bitTagL b ∧ bs = bs' ++ [b] ∧ out = encL bs'
  | [], out, s => False.elim (peel_no_step_on_fIndex tag htag 0 s)
  | c :: bs, out, s => by
      generalize he : FNode.row fZero (FNode.row fZero tag) = env at s
      generalize hx : FNode.row (encL bs) (bitTagL c) = x at s
      cases s with
      | hit i h =>
        subst he; subst hx
        obtain ⟨hout, hrow⟩ := row_fin_eq i h
        obtain ⟨h1, h2⟩ := frow_inj hrow
        cases bs with
        | nil => exact ⟨c, [], h2.symm, rfl, hout⟩
        | cons _ _ => cases h1
      | id i h => subst he; exact False.elim (by cases (row_fin_eq i h).2)
      | chain i h _ s₂ =>
        subst he; obtain ⟨rfl, _⟩ := row_fin_eq i h; exact False.elim (fstep_zero_false s₂)
      | rowLeft k hg sl =>
        subst he; subst hx
        have hk0 : k = ⟨0, Nat.zero_lt_succ 0⟩ := Fin.ext (by have := k.isLt; exact Nat.lt_one_iff.mp this)
        subst hk0
        obtain ⟨rfl, rfl⟩ := row_fin_eq ⟨0, Nat.zero_lt_succ 0⟩ hg
        obtain ⟨b, bs', ht, hbs, rfl⟩ := peel_on_encL tag htag bs sl
        exact ⟨b, c :: bs', ht, by simp [hbs], rfl⟩
      | rowRight k hg sr =>
        subst he; subst hx
        obtain ⟨_, rfl⟩ := row_fin_eq k hg
        cases c
        · exact False.elim (peel_no_step_on_oneTag tag htag 2 sr)
        · exact False.elim (peel_no_step_on_oneTag tag htag 3 sr)

private theorem peel_on_encR (tag : FNode) (htag : ∃ r, tag = FNode.row fOne r) :
    ∀ (bs : List Bool) {out : FNode},
      FStep (FNode.row fZero (FNode.row fZero tag)) (encR bs) out →
      ∃ (b : Bool) (bs' : List Bool), tag = bitTagR b ∧ bs = bs' ++ [b] ∧ out = encR bs'
  | [], out, s => False.elim (peel_no_step_on_fIndex tag htag 0 s)
  | c :: bs, out, s => by
      generalize he : FNode.row fZero (FNode.row fZero tag) = env at s
      generalize hx : FNode.row (encR bs) (bitTagR c) = x at s
      cases s with
      | hit i h =>
        subst he; subst hx
        obtain ⟨hout, hrow⟩ := row_fin_eq i h
        obtain ⟨h1, h2⟩ := frow_inj hrow
        cases bs with
        | nil => exact ⟨c, [], h2.symm, rfl, hout⟩
        | cons _ _ => cases h1
      | id i h => subst he; exact False.elim (by cases (row_fin_eq i h).2)
      | chain i h _ s₂ =>
        subst he; obtain ⟨rfl, _⟩ := row_fin_eq i h; exact False.elim (fstep_zero_false s₂)
      | rowLeft k hg sl =>
        subst he; subst hx
        have hk0 : k = ⟨0, Nat.zero_lt_succ 0⟩ := Fin.ext (by have := k.isLt; exact Nat.lt_one_iff.mp this)
        subst hk0
        obtain ⟨rfl, rfl⟩ := row_fin_eq ⟨0, Nat.zero_lt_succ 0⟩ hg
        obtain ⟨b, bs', ht, hbs, rfl⟩ := peel_on_encR tag htag bs sl
        exact ⟨b, c :: bs', ht, by simp [hbs], rfl⟩
      | rowRight k hg sr =>
        subst he; subst hx
        obtain ⟨_, rfl⟩ := row_fin_eq k hg
        cases c
        · exact False.elim (peel_no_step_on_oneTag tag htag 4 sr)
        · exact False.elim (peel_no_step_on_oneTag tag htag 5 sr)

private theorem bitTagL_ne_bitTagR (b₁ b₂ : Bool) : bitTagL b₁ ≠ bitTagR b₂ := by
  cases b₁ <;> cases b₂ <;> decide

private theorem bitTagL_inj {b₁ b₂ : Bool} (h : bitTagL b₁ = bitTagL b₂) : b₁ = b₂ := by
  cases b₁ <;> cases b₂ <;> first | rfl | exact False.elim ((by decide : bitTagL _ ≠ bitTagL _) h)

private theorem bitTagR_inj {b₁ b₂ : Bool} (h : bitTagR b₁ = bitTagR b₂) : b₁ = b₂ := by
  cases b₁ <;> cases b₂ <;> first | rfl | exact False.elim ((by decide : bitTagR _ ≠ bitTagR _) h)

private theorem peelL_on_lockPair (b : Bool) (bs₁ bs₂ : List Bool) {v : FNode}
    (s : FStep (FNode.row fZero (FNode.row fZero (bitTagL b))) (lockPair (encL bs₁) (encR bs₂)) v) :
    ∃ bs₁', bs₁ = bs₁' ++ [b] ∧ v = lockPair (encL bs₁') (encR bs₂) := by
  have htag : ∃ r, bitTagL b = FNode.row fOne r := by cases b <;> exact ⟨_, rfl⟩
  generalize he : FNode.row fZero (FNode.row fZero (bitTagL b)) = env at s
  generalize hx : lockPair (encL bs₁) (encR bs₂) = x at s
  cases s with
  | hit i h =>
    subst he; subst hx
    have hlen := congrArg (fun n => (fRows n).length) (row_fin_eq i h).2
    simp [lockPair, ofFRows, FNode.row, fRows, frowListToList, listToFRowList] at hlen
  | id i h => subst he; exact False.elim (by cases (row_fin_eq i h).2)
  | chain i h _ s₂ =>
    subst he; obtain ⟨rfl, _⟩ := row_fin_eq i h; exact False.elim (fstep_zero_false s₂)
  | rowLeft k hg sl =>
    subst he; subst hx
    rcases lockPair_fin_cases k hg with ⟨hk, rfl, rfl⟩ | ⟨hk, rfl, rfl⟩
    · have hk0 : k = ⟨0, Nat.zero_lt_succ 1⟩ := Fin.ext hk
      subst hk0
      obtain ⟨b', bs₁', hbt, hbs, rfl⟩ := peel_on_encL (bitTagL b) htag bs₁ sl
      have hbb := bitTagL_inj hbt.symm; subst hbb
      exact ⟨bs₁', hbs, rfl⟩
    · obtain ⟨b', _, hbt, _, _⟩ := peel_on_encR (bitTagL b) htag bs₂ sl
      exact False.elim (bitTagL_ne_bitTagR b b' hbt)
  | rowRight k hg sr =>
    subst he; subst hx
    rcases lockPair_fin_cases k hg with ⟨_, _, rfl⟩ | ⟨_, _, rfl⟩
    · exact False.elim (peel_no_step_on_oneTag _ htag 6 sr)
    · exact False.elim (peel_no_step_on_oneTag _ htag 7 sr)

private theorem peelR_on_lockPair (b : Bool) (bs₁ bs₂ : List Bool) {v : FNode}
    (s : FStep (FNode.row fZero (FNode.row fZero (bitTagR b))) (lockPair (encL bs₁) (encR bs₂)) v) :
    ∃ bs₂', bs₂ = bs₂' ++ [b] ∧ v = lockPair (encL bs₁) (encR bs₂') := by
  have htag : ∃ r, bitTagR b = FNode.row fOne r := by cases b <;> exact ⟨_, rfl⟩
  generalize he : FNode.row fZero (FNode.row fZero (bitTagR b)) = env at s
  generalize hx : lockPair (encL bs₁) (encR bs₂) = x at s
  cases s with
  | hit i h =>
    subst he; subst hx
    have hlen := congrArg (fun n => (fRows n).length) (row_fin_eq i h).2
    simp [lockPair, ofFRows, FNode.row, fRows, frowListToList, listToFRowList] at hlen
  | id i h => subst he; exact False.elim (by cases (row_fin_eq i h).2)
  | chain i h _ s₂ =>
    subst he; obtain ⟨rfl, _⟩ := row_fin_eq i h; exact False.elim (fstep_zero_false s₂)
  | rowLeft k hg sl =>
    subst he; subst hx
    rcases lockPair_fin_cases k hg with ⟨_, rfl, rfl⟩ | ⟨hk, rfl, rfl⟩
    · obtain ⟨b', _, hbt, _, _⟩ := peel_on_encL (bitTagR b) htag bs₁ sl
      exact False.elim (bitTagL_ne_bitTagR b' b hbt.symm)
    · have hk1 : k = ⟨1, Nat.succ_lt_succ (Nat.zero_lt_succ 0)⟩ := Fin.ext hk
      subst hk1
      obtain ⟨b', bs₂', hbt, hbs, rfl⟩ := peel_on_encR (bitTagR b) htag bs₂ sl
      have hbb := bitTagR_inj hbt.symm; subst hbb
      exact ⟨bs₂', hbs, rfl⟩
  | rowRight k hg sr =>
    subst he; subst hx
    rcases lockPair_fin_cases k hg with ⟨_, _, rfl⟩ | ⟨_, _, rfl⟩
    · exact False.elim (peel_no_step_on_oneTag _ htag 6 sr)
    · exact False.elim (peel_no_step_on_oneTag _ htag 7 sr)

private theorem envBitsEq_inert_fZero {out : FNode} (s : FStep envBitsEq fZero out) : False := by
  generalize he : envBitsEq = env at s
  generalize hx : fZero = x at s
  cases s with
  | hit i h =>
    subst he; subst hx
    rcases envBitsEq_fin_cases i h with ⟨_, h2⟩ | ⟨_, h2⟩ | ⟨_, h2⟩ <;> cases h2
  | id i h => subst he; exact envBitsEq_no_id i h
  | chain i h s₁ s₂ =>
    subst he; subst hx
    rcases envBitsEq_fin_cases i h with ⟨_, rfl⟩ | ⟨_, rfl⟩ | ⟨rfl, _⟩
    · exact peel_no_step_on_fZero tag0L s₁
    · exact peel_no_step_on_fZero tag1L s₁
    · exact fstep_zero_false s₂
  | rowLeft k _ _ | rowRight k _ _ => subst hx; exact Nat.not_lt_zero k.val k.isLt

private theorem envBitsEq_inert_fIndex : ∀ n {out : FNode}, FStep envBitsEq (fIndex n) out → False
  | 0, _, s => envBitsEq_inert_fZero s
  | m + 1, out, s => by
      generalize he : envBitsEq = env at s
      generalize hx : fIndex (m + 1) = x at s
      cases s with
      | hit i h =>
        subst he; subst hx
        rcases envBitsEq_fin_cases i h with ⟨_, h2⟩ | ⟨_, h2⟩ | ⟨_, h2⟩
        · have hsub : fIndex m = FNode.row fZero tag0L := (frow_inj h2).2
          cases m with
          | zero => cases hsub
          | succ k =>
            have htag : fIndex k = tag0L := (frow_inj hsub).2
            cases k with
            | zero => cases htag
            | succ _ => cases (frow_inj htag).1
        · have hsub : fIndex m = FNode.row fZero tag1L := (frow_inj h2).2
          cases m with
          | zero => cases hsub
          | succ k =>
            have htag : fIndex k = tag1L := (frow_inj hsub).2
            cases k with
            | zero => cases htag
            | succ _ => cases (frow_inj htag).1
        · have hlen := congrArg (fun n => (fRows n).length) h2
          simp [lockPair, ofFRows, fIndex, FNode.row, fRows, frowListToList, listToFRowList] at hlen
      | id i h => subst he; exact envBitsEq_no_id i h
      | chain i h s₁ s₂ =>
        subst he; subst hx
        rcases envBitsEq_fin_cases i h with ⟨_, rfl⟩ | ⟨_, rfl⟩ | ⟨rfl, _⟩
        · exact peel_no_step_on_fIndex tag0L ⟨_, rfl⟩ (m + 1) s₁
        · exact peel_no_step_on_fIndex tag1L ⟨_, rfl⟩ (m + 1) s₁
        · exact fstep_zero_false s₂
      | rowLeft k hg sl =>
        subst he; subst hx
        obtain ⟨rfl, _⟩ := row_fin_eq k hg
        exact envBitsEq_inert_fZero sl
      | rowRight k hg sr =>
        subst he; subst hx
        obtain ⟨_, rfl⟩ := row_fin_eq k hg
        exact envBitsEq_inert_fIndex m sr

private theorem envBitsEq_inert_oneTag (m : Nat) {out : FNode}
    (s : FStep envBitsEq (FNode.row fOne (fIndex m)) out) : False := by
  generalize he : envBitsEq = env at s
  generalize hx : FNode.row fOne (fIndex m) = x at s
  cases s with
  | hit i h =>
    subst he; subst hx
    rcases envBitsEq_fin_cases i h with ⟨_, h2⟩ | ⟨_, h2⟩ | ⟨_, h2⟩
    · cases (frow_inj h2).1
    · cases (frow_inj h2).1
    · have hlen := congrArg (fun n => (fRows n).length) h2
      simp [lockPair, ofFRows, FNode.row, fRows, frowListToList, listToFRowList] at hlen
  | id i h => subst he; exact envBitsEq_no_id i h
  | chain i h s₁ s₂ =>
    subst he; subst hx
    rcases envBitsEq_fin_cases i h with ⟨_, rfl⟩ | ⟨_, rfl⟩ | ⟨rfl, _⟩
    · exact peel_no_step_on_oneTag tag0L ⟨_, rfl⟩ m s₁
    · exact peel_no_step_on_oneTag tag1L ⟨_, rfl⟩ m s₁
    · exact fstep_zero_false s₂
  | rowLeft k hg sl =>
    subst he; subst hx
    obtain ⟨rfl, _⟩ := row_fin_eq k hg
    exact envBitsEq_inert_fIndex 1 sl
  | rowRight k hg sr =>
    subst he; subst hx
    obtain ⟨_, rfl⟩ := row_fin_eq k hg
    exact envBitsEq_inert_fIndex m sr

private theorem envBitsEq_inert_encL : ∀ bs {out : FNode}, FStep envBitsEq (encL bs) out → False
  | [], out, s => envBitsEq_inert_fZero s
  | c :: bs, out, s => by
      generalize he : envBitsEq = env at s
      generalize hx : FNode.row (encL bs) (bitTagL c) = x at s
      cases s with
      | hit i h =>
        subst he; subst hx
        rcases envBitsEq_fin_cases i h with ⟨_, h2⟩ | ⟨_, h2⟩ | ⟨_, h2⟩
        · have hsub : bitTagL c = FNode.row fZero tag0L := (frow_inj h2).2
          cases c <;> cases (frow_inj hsub).1
        · have hsub : bitTagL c = FNode.row fZero tag1L := (frow_inj h2).2
          cases c <;> cases (frow_inj hsub).1
        · have hlen := congrArg (fun n => (fRows n).length) h2
          simp [encL, lockPair, ofFRows, FNode.row, fRows, frowListToList, listToFRowList] at hlen
      | id i h => subst he; exact envBitsEq_no_id i h
      | chain i h s₁ s₂ =>
        subst he; subst hx
        rcases envBitsEq_fin_cases i h with ⟨rfl, rfl⟩ | ⟨rfl, rfl⟩ | ⟨rfl, _⟩
        · obtain ⟨_, bs', _, _, rfl⟩ := peel_on_encL tag0L ⟨_, rfl⟩ (c :: bs) s₁
          obtain ⟨b', _, hbt, _, _⟩ := peel_on_encL tag0R ⟨_, rfl⟩ bs' s₂
          exact bitTagL_ne_bitTagR b' false hbt.symm
        · obtain ⟨_, bs', _, _, rfl⟩ := peel_on_encL tag1L ⟨_, rfl⟩ (c :: bs) s₁
          obtain ⟨b', _, hbt, _, _⟩ := peel_on_encL tag1R ⟨_, rfl⟩ bs' s₂
          exact bitTagL_ne_bitTagR b' true hbt.symm
        · exact fstep_zero_false s₂
      | rowLeft k hg sl =>
        subst he; subst hx
        obtain ⟨rfl, _⟩ := row_fin_eq k hg
        exact envBitsEq_inert_encL bs sl
      | rowRight k hg sr =>
        subst he; subst hx
        obtain ⟨_, rfl⟩ := row_fin_eq k hg
        cases c
        · exact envBitsEq_inert_oneTag 2 sr
        · exact envBitsEq_inert_oneTag 3 sr

private theorem envBitsEq_inert_encR : ∀ bs {out : FNode}, FStep envBitsEq (encR bs) out → False
  | [], out, s => envBitsEq_inert_fZero s
  | c :: bs, out, s => by
      generalize he : envBitsEq = env at s
      generalize hx : FNode.row (encR bs) (bitTagR c) = x at s
      cases s with
      | hit i h =>
        subst he; subst hx
        rcases envBitsEq_fin_cases i h with ⟨_, h2⟩ | ⟨_, h2⟩ | ⟨_, h2⟩
        · have hsub : bitTagR c = FNode.row fZero tag0L := (frow_inj h2).2
          cases c <;> cases (frow_inj hsub).1
        · have hsub : bitTagR c = FNode.row fZero tag1L := (frow_inj h2).2
          cases c <;> cases (frow_inj hsub).1
        · have hlen := congrArg (fun n => (fRows n).length) h2
          simp [encR, lockPair, ofFRows, FNode.row, fRows, frowListToList, listToFRowList] at hlen
      | id i h => subst he; exact envBitsEq_no_id i h
      | chain i h s₁ s₂ =>
        subst he; subst hx
        rcases envBitsEq_fin_cases i h with ⟨_, rfl⟩ | ⟨_, rfl⟩ | ⟨rfl, _⟩
        · obtain ⟨b', _, hbt, _, _⟩ := peel_on_encR tag0L ⟨_, rfl⟩ (c :: bs) s₁
          exact bitTagL_ne_bitTagR false b' hbt
        · obtain ⟨b', _, hbt, _, _⟩ := peel_on_encR tag1L ⟨_, rfl⟩ (c :: bs) s₁
          exact bitTagL_ne_bitTagR true b' hbt
        · exact fstep_zero_false s₂
      | rowLeft k hg sl =>
        subst he; subst hx
        obtain ⟨rfl, _⟩ := row_fin_eq k hg
        exact envBitsEq_inert_encR bs sl
      | rowRight k hg sr =>
        subst he; subst hx
        obtain ⟨_, rfl⟩ := row_fin_eq k hg
        cases c
        · exact envBitsEq_inert_oneTag 4 sr
        · exact envBitsEq_inert_oneTag 5 sr

private theorem envBitsEq_step_char {bs₁ bs₂ : List Bool} {out : FNode}
    (s : FStep envBitsEq (lockPair (encL bs₁) (encR bs₂)) out) :
    (bs₁ = [] ∧ bs₂ = [] ∧ out = fZero) ∨
    (∃ (b : Bool) (bs₁' bs₂' : List Bool),
      bs₁ = bs₁' ++ [b] ∧ bs₂ = bs₂' ++ [b] ∧ out = lockPair (encL bs₁') (encR bs₂')) := by
  generalize he : envBitsEq = env at s
  generalize hx : lockPair (encL bs₁) (encR bs₂) = x at s
  cases s with
  | hit i h =>
    subst he; subst hx
    rcases envBitsEq_fin_cases i h with ⟨_, h2⟩ | ⟨_, h2⟩ | ⟨h1, h2⟩
    · have hlen := congrArg (fun n => (fRows n).length) h2
      simp [peel0L, lockPair, ofFRows, FNode.row, fRows, frowListToList, listToFRowList] at hlen
    · have hlen := congrArg (fun n => (fRows n).length) h2
      simp [peel1L, lockPair, ofFRows, FNode.row, fRows, frowListToList, listToFRowList] at hlen
    · have h0 : (fRows (lockPair (encL bs₁) (encR bs₂)))[0]? = (fRows (lockPair fZero fZero))[0]? :=
        congrArg (fun n => (fRows n)[0]?) h2
      have h1' : (fRows (lockPair (encL bs₁) (encR bs₂)))[1]? = (fRows (lockPair fZero fZero))[1]? :=
        congrArg (fun n => (fRows n)[1]?) h2
      simp [lockPair, ofFRows, fRows, frowListToList, listToFRowList] at h0 h1'
      cases bs₁ with
      | nil =>
        cases bs₂ with
        | nil => exact .inl ⟨rfl, rfl, h1⟩
        | cons _ _ => cases h1'
      | cons _ _ => cases h0
  | id i h => subst he; exact False.elim (envBitsEq_no_id i h)
  | chain i h s₁ s₂ =>
    subst he; subst hx
    rcases envBitsEq_fin_cases i h with ⟨rfl, rfl⟩ | ⟨rfl, rfl⟩ | ⟨rfl, _⟩
    · obtain ⟨bs₁', hbs1, rfl⟩ := peelL_on_lockPair false bs₁ bs₂ s₁
      obtain ⟨bs₂', hbs2, rfl⟩ := peelR_on_lockPair false bs₁' bs₂ s₂
      exact .inr ⟨false, bs₁', bs₂', hbs1, hbs2, rfl⟩
    · obtain ⟨bs₁', hbs1, rfl⟩ := peelL_on_lockPair true bs₁ bs₂ s₁
      obtain ⟨bs₂', hbs2, rfl⟩ := peelR_on_lockPair true bs₁' bs₂ s₂
      exact .inr ⟨true, bs₁', bs₂', hbs1, hbs2, rfl⟩
    · exact False.elim (fstep_zero_false s₂)
  | rowLeft k hg sl =>
    subst he; subst hx
    rcases lockPair_fin_cases k hg with ⟨_, rfl, _⟩ | ⟨_, rfl, _⟩
    · exact False.elim (envBitsEq_inert_encL bs₁ sl)
    · exact False.elim (envBitsEq_inert_encR bs₂ sl)
  | rowRight k hg sr =>
    subst he; subst hx
    rcases lockPair_fin_cases k hg with ⟨_, _, rfl⟩ | ⟨_, _, rfl⟩
    · exact False.elim (envBitsEq_inert_oneTag 6 sr)
    · exact False.elim (envBitsEq_inert_oneTag 7 sr)

/-- **Theorem 4 (UNIVERSAL MULTI-STEP STRUCTURAL MATCHING IN 5-RULE `FStep`!):**
    Using ONLY the unmodified 5-rule core and the **3-row static finite workspace `envBitsEq`**,
    `lockPair (encL bs₁) (encR bs₂)` reaches `fZero` **IFF `bs₁ = bs₂`**, for ALL arbitrary-length
    bitstrings `bs₁ bs₂ : List Bool`! -/
theorem freach_bitsEq_iff (bs₁ bs₂ : List Bool) :
    Nonempty (FReach envBitsEq (lockPair (encL bs₁) (encR bs₂)) fZero) ↔ bs₁ = bs₂ := by
  constructor
  · rintro ⟨r⟩
    have hgo : ∀ {a b : FNode} (r : FReach envBitsEq a b),
        b = fZero → ∀ bs₁ bs₂, a = lockPair (encL bs₁) (encR bs₂) → bs₁ = bs₂ := by
      intro a b r
      induction r with
      | refl x =>
        intro hb bs₁ bs₂ ha
        subst hb
        have hlen := congrArg (fun n => (fRows n).length) ha
        simp [fZero, lockPair, ofFRows, fRows, frowListToList, listToFRowList] at hlen
      | step s rest ih =>
        intro hb bs₁ bs₂ ha
        subst ha
        rcases envBitsEq_step_char s with ⟨rfl, rfl, rfl⟩ | ⟨b', bs₁', bs₂', rfl, rfl, rfl⟩
        · rfl
        · rw [ih hb bs₁' bs₂' rfl]
    exact hgo r rfl bs₁ bs₂ rfl
  · rintro rfl
    exact ⟨bitsEq_forward bs₁⟩

/-- Executable verification via `evalTerminalValues` on matching and mismatching bitstrings! -/
theorem bitsEq_executable_check :
    let match3 := evalTerminalValues 1 4 noBudget envBitsEq
      (lockPair (encL [false, true, true]) (encR [false, true, true]))
    let mismatch3 := evalTerminalValues 1 4 noBudget envBitsEq
      (lockPair (encL [false, true, true]) (encR [false, false, true]))
    fZero ∈ match3 ∧ fZero ∉ mismatch3 := by
  decide

-- ============================================================================
-- 8. STAGE 3 FOUNDATIONS: EXACT LINEARITY (INCREMENTAL UPPER VS TERMINAL LOWER)
--    AND 5-WAY `EvalStatus` CLASSIFICATION
-- ============================================================================

/-- Exact resource bounds separating:
    - `maxUse`: prefix-closed upper bound (enforced INCREMENTALLY during search),
    - `minUse`: non-prefix-closed lower bound (enforced ONLY AT COMPLETION, e.g. `minUse = 1, maxUse = some 1`
      for exact linearity `usage = 1`). -/
structure ResourceBounds where
  minUse : Nat
  maxUse : Option Nat
  deriving DecidableEq

abbrev LinearPolicy := FNode → FNode → Option ResourceBounds

def noLinearPolicy : LinearPolicy := fun _ _ => none

/-- Incremental upper-bound check (`usage ≤ maxUse`): prefix-closed! -/
def checkUpperBounds (pol : LinearPolicy) (evs : List FHitEvent) : Bool :=
  evs.all fun ev =>
    match pol ev.env ev.slot with
    | none => true
    | some b =>
        match b.maxUse with
        | none     => true
        | some cap => decide (countEnvSlot evs ev.env ev.slot ≤ cap)

def SatisfiesUpper (pol : LinearPolicy) (evs : List FHitEvent) : Prop :=
  ∀ ev ∈ evs, ∀ b cap,
    pol ev.env ev.slot = some b → b.maxUse = some cap → countEnvSlot evs ev.env ev.slot ≤ cap

theorem checkUpperBounds_iff (pol : LinearPolicy) (evs : List FHitEvent) :
    checkUpperBounds pol evs = true ↔ SatisfiesUpper pol evs := by
  simp only [checkUpperBounds, List.all_eq_true, SatisfiesUpper]
  constructor
  · intro hall ev hmem b cap hpol hmax
    have h := hall ev hmem
    simp only [hpol, hmax] at h
    exact of_decide_eq_true h
  · intro hsat ev hmem
    cases hpol : pol ev.env ev.slot with
    | none => rfl
    | some b =>
      cases hmax : b.maxUse with
      | none => simp [hmax]
      | some cap => simp [hmax, hsat ev hmem b cap hpol hmax]

/-- Upper bounds ARE prefix-closed (safe for incremental pruning during search!). -/
theorem satisfiesUpper_prefix {pol : LinearPolicy} {evs₁ evs₂ : List FHitEvent}
    (h : SatisfiesUpper pol (evs₁ ++ evs₂)) : SatisfiesUpper pol evs₁ := by
  intro ev hmem b cap hpol hmax
  have hle := h ev (List.mem_append_left _ hmem) b cap hpol hmax
  have hsub : countEnvSlot evs₁ ev.env ev.slot ≤ countEnvSlot (evs₁ ++ evs₂) ev.env ev.slot := by
    simp [countEnvSlot, List.filter_append]
  exact Nat.le_trans hsub hle

/-- Terminal lower-bound check (`minUse ≤ usage` for every required obligation `(env, slot)`):
    enforced ONLY at completion! -/
def checkLowerBounds (pol : LinearPolicy) (obligations : List (FNode × FNode))
    (evs : List FHitEvent) : Bool :=
  obligations.all fun (e, slot) =>
    match pol e slot with
    | none   => true
    | some b => decide (b.minUse ≤ countEnvSlot evs e slot)

def SatisfiesLower (pol : LinearPolicy) (obligations : List (FNode × FNode))
    (evs : List FHitEvent) : Prop :=
  ∀ p ∈ obligations, ∀ b, pol p.1 p.2 = some b → b.minUse ≤ countEnvSlot evs p.1 p.2

theorem checkLowerBounds_iff (pol : LinearPolicy) (obligations : List (FNode × FNode))
    (evs : List FHitEvent) :
    checkLowerBounds pol obligations evs = true ↔ SatisfiesLower pol obligations evs := by
  simp only [checkLowerBounds, List.all_eq_true, SatisfiesLower]
  constructor
  · intro hall p hmem b hpol
    have h := hall p hmem
    rw [hpol] at h
    exact of_decide_eq_true h
  · intro hsat p hmem
    cases hpol : pol p.1 p.2 with
    | none => rfl
    | some b => exact decide_eq_true (hsat p hmem b hpol)

/-- **Theorem 5a (Exact Linearity Is NOT Prefix-Closed, While Upper Bounds ARE):**
    Under `exact1 : minUse = 1, maxUse = some 1`:
    - The 1-use trace `[ev]` satisfies BOTH upper and lower bounds,
    - Its 0-use prefix `[]` STILL satisfies upper bounds (`checkUpperBounds = true`, not pruned!)
      yet FAILS lower bounds (`checkLowerBounds = false`),
    - The 2-use extension `[ev, ev]` immediately FAILS upper bounds (`checkUpperBounds = false`, pruned!). -/
theorem exactLinearity_not_prefix_closed :
    let ev : FHitEvent := ⟨[], authEnv, authToken, 2⟩
    let pol : LinearPolicy := fun e s =>
      if e == authEnv && s == authToken then some ⟨1, some 1⟩ else none
    let obs := [(authEnv, authToken)]
    checkUpperBounds pol [] = true ∧
    checkLowerBounds pol obs [] = false ∧
    checkUpperBounds pol [ev] = true ∧
    checkLowerBounds pol obs [ev] = true ∧
    checkUpperBounds pol [ev, ev] = false := by
  decide

/-- Pure-node unresolved variable detector: distinguishes `fVarRef d slot` (where `slot` is NOT a
    bare unary index `fIndex k`) from inert values `fIndex k` and `scopeKey`. -/
def isVarRefNode (n : FNode) : Bool :=
  (decodeVarSlot n).isSome

mutual
  def hasUnresolvedVar : FNode → Bool
    | n@(.mk rl) => isVarRefNode n || hasUnresolvedRows rl

  def hasUnresolvedRows : FRowList → Bool
    | .nil        => false
    | .cons l r t => hasUnresolvedVar l || hasUnresolvedVar r || hasUnresolvedRows t
end

/-- Checks whether `env` has conflicting values for any slot required to be functional
    (single-assignment inconsistency vs. ordinary superposition). -/
def isInconsistentWorkspace (functionalSlots : List FNode) (env : FNode) : Bool :=
  functionalSlots.any fun slot =>
    let vals := dedupFNodes (((fRows env).filter fun p => p.2 == slot).map fun p => p.1)
    vals.length > 1

/-- Incremental upper-bound + coherence witness search, returning `(completedNormal, frontierAtFuel0)`. -/
def evalLinearIncGo (d : Nat) (pol : LinearPolicy) (env : FNode) :
    Nat → FNode → List FHitEvent → (List TraceOut × List TraceOut)
  | 0, cur, accEvs =>
      if checkCoherent accEvs && checkUpperBounds pol accEvs then
        if isNormal d env cur then ([(cur, accEvs)], []) else ([], [(cur, accEvs)])
      else ([], [])
  | fuel + 1, cur, accEvs =>
      if checkCoherent accEvs && checkUpperBounds pol accEvs then
        let steps := evalStepData d [] [] env cur
        if steps.isEmpty then
          ([(cur, accEvs)], [])
        else
          steps.foldl (fun (accDone, accFront) (mid, evs₁) =>
            let nextEvs := accEvs ++ evs₁
            if checkCoherent nextEvs && checkUpperBounds pol nextEvs then
              let (dSub, fSub) := evalLinearIncGo d pol env fuel mid nextEvs
              (accDone ++ dSub, accFront ++ fSub)
            else (accDone, accFront)) ([], [])
      else ([], [])

/-- 5-way operational outcome classification for persistent DB & workflow execution. -/
inductive EvalStatus where
  | terminated            (witnesses : List TraceOut) : EvalStatus
  | suspended             (frontier  : List TraceOut) : EvalStatus
  | budgetExhausted       (frontier  : List TraceOut) : EvalStatus
  | rejectedByConstraints                             : EvalStatus
  | inconsistentWorkspace                             : EvalStatus
  deriving DecidableEq

/-- Full 5-way witness-preserving classifier:
    1. Check single-assignment consistency on `functionalSlots` → `inconsistentWorkspace`.
    2. Run incremental coherence + upper-bound pruning → `(doneUpper, frontier)`.
    3. Filter `doneUpper` by terminal exact-linearity lower bounds `checkLowerBounds` → `validDone`.
    4. Partition `validDone` into `resolved` (`¬hasUnresolvedVar`) vs. `suspended` (`hasUnresolvedVar`).
    5. Return `terminated` / `suspended` / `budgetExhausted` / `rejectedByConstraints`! -/
def evalClassified (d fuel : Nat) (pol : LinearPolicy)
    (obligations : List (FNode × FNode)) (functionalSlots : List FNode)
    (env x : FNode) : EvalStatus :=
  if isInconsistentWorkspace functionalSlots env then
    .inconsistentWorkspace
  else
    let (doneUpper, frontier) := evalLinearIncGo d pol env fuel x []
    let validDone := doneUpper.filter fun w => checkLowerBounds pol obligations w.2
    let resolved := validDone.filter fun w => !hasUnresolvedVar w.1
    let waiting := validDone.filter fun w => hasUnresolvedVar w.1
    if !resolved.isEmpty then
      .terminated resolved
    else if !waiting.isEmpty then
      .suspended waiting
    else if !frontier.isEmpty then
      .budgetExhausted frontier
    else
      .rejectedByConstraints

/-- Exact-linearity test workspace with 3 branches from `authReq`:
    - path 0: skips `authToken` (0 uses → violates `minUse = 1` at completion!)
    - path 1: uses `authToken` ONCE (1 use → satisfies `minUse = 1, maxUse = 1`!)
    - path 2: uses `authToken` TWICE (2 uses → pruned incrementally by `maxUse = 1`!) -/
def exactLinearEnv : FNode :=
  ofFRows [
    (authApproved, authReq),                 -- 0 uses of authToken!
    (fPair authToken fZero, authReq),        -- 1 use of authToken
    (fPair authToken authToken, authReq),    -- 2 uses of authToken
    (authMid1, authToken),                   -- consume authToken
    (authApproved, fPair authMid1 fZero),
    (authApproved, fPair authMid1 authMid1)
  ]

def exactLinearEnv0Only : FNode := ofFRows [(authApproved, authReq)]

def exactLinPol (e : FNode) : LinearPolicy := fun env slot =>
  if env == e && slot == authToken then some ⟨1, some 1⟩ else none

/-- **Theorem 5b (All 5 `EvalStatus` Outcomes & Exact Linearity Verified Executably!):**
    1. `terminated`: `exactLinearEnv` accepts ONLY the 1-use trace (rejecting both 0-use and 2-use!).
    2. `rejectedByConstraints`: `exactLinearEnv0Only` (only 0-use path) fails `minUse = 1` at completion.
    3. `suspended`: evaluating `pVarX` in `fZero` suspends on the unresolved dependency `pVarX`.
    4. `budgetExhausted`: `fuel = 1` on 4-step `authEnv` reports budget exhaustion instead of termination.
    5. `inconsistentWorkspace`: requiring `pVarX` to be single-assignment in `ws1` (`valA` & `valB`)
       flags `inconsistentWorkspace`. -/
theorem evalClassified_all_5_statuses :
    let sTerm := evalClassified 0 4 (exactLinPol exactLinearEnv) [(exactLinearEnv, authToken)] [] exactLinearEnv authReq
    let sRej  := evalClassified 0 4 (exactLinPol exactLinearEnv0Only) [(exactLinearEnv0Only, authToken)] [] exactLinearEnv0Only authReq
    let sSusp := evalClassified 0 4 noLinearPolicy [] [] fZero pVarX
    let sExh  := evalClassified 0 1 noLinearPolicy [] [] authEnv authReq
    let sInc  := evalClassified 0 4 noLinearPolicy [] [pVarX] ws1 pRunToken
    (match sTerm with
     | .terminated ws => ws.length = 1 ∧ ws.all (fun w => w.1 == authApproved && countEnvSlot w.2 exactLinearEnv authToken == 1)
     | _ => false) = true ∧
    sRej = .rejectedByConstraints ∧
    (match sSusp with | .suspended _ => true | _ => false) = true ∧
    (match sExh with | .budgetExhausted _ => true | _ => false) = true ∧
    sInc = .inconsistentWorkspace := by
  decide

/-! ## 9. Structural Collisions, Antichain Characterization & Context-Directed Encoding Invariance

Investigates the two structural collisions surfaced during Stage 3 testing & benchmarking:
1. **Peano subterm collision:** Under unmodified 5-rule `Step`, `rowLeft`/`rowRight` descend into
   every subterm unconditionally, so a database rule `(v, fIndex 3)` matches *inside* `fIndex 5`
   (`unmodified_fstep_subterm_leak`), and no enclosing wrapper around `fIndex 5` can shield it.
2. **Accidental `chain`-head amplification:** Under `depth ≥ 1`, placing a passive `0`/`1`-keyed
   tuple `(fPair pVarX valA, pRunToken)` in workspace position lets `chain` execute the tuple as a
   rewrite rule (`0 → pVarX`, `1 → valA`) on arbitrary inputs.

We establish two tag-free semantic resolutions:
- **Antichain characterization (`antichain_flat_step_top_hit_only`):** Inside unmodified structural
  descent (`depth = 0`, no `(0, 0)` `id` row), cross-key subterm collisions are impossible iff the
  relation keys form a subterm antichain relative to the query.
- **Context-directed `EvalMode` (`opaqueLookup` / `structural` / `workspace d`):** Distinguishes
  opaque identifier lookups, structural pattern reduction, and executable workspaces purely through
  the enclosing evaluation judgment with **zero reserved tags**, making `opaqueLookup` provably
  invariant under *any* injective identifier encoding (`opaqueLookup_encoding_invariant`).
-/

/-- Reflexive-transitive structural subterm relation on `FNode`. -/
inductive IsSubterm : FNode → FNode → Prop where
  | refl (a : FNode) : IsSubterm a a
  | rowL {a b l r : FNode} : (l, r) ∈ fRows b → IsSubterm a l → IsSubterm a b
  | rowR {a b l r : FNode} : (l, r) ∈ fRows b → IsSubterm a r → IsSubterm a b

/-- Proper (strict) structural subterm relation. -/
def IsStrictSubterm (a b : FNode) : Prop :=
  ∃ l r, (l, r) ∈ fRows b ∧ (IsSubterm a l ∨ IsSubterm a r)

theorem isSubterm_trans {a b c : FNode} (hab : IsSubterm a b) (hbc : IsSubterm b c) :
    IsSubterm a c := by
  induction hbc with
  | refl => exact hab
  | rowL hmem _ ih => exact .rowL hmem ih
  | rowR hmem _ ih => exact .rowR hmem ih

/-- **Theorem 9a (Unmodified 5-Rule Subterm Leak):**
    Whenever `(v, a) ∈ fRows env` and `IsSubterm a b`, unmodified `FStep env b` ALWAYS admits a
    step rewriting `a` inside `b` (even when `b` is wrapped in any enclosing context `C[b]`).
    Therefore subterm opacity cannot be enforced merely by wrapping the query node `b`. -/
theorem unmodified_fstep_subterm_leak {env a b v : FNode}
    (hrow : (v, a) ∈ fRows env) (hsub : IsSubterm a b) :
    ∃ b', Nonempty (FStep env b b') := by
  induction hsub with
  | refl =>
    rw [List.mem_iff_getElem] at hrow
    rcases hrow with ⟨i, hi, hget⟩
    exact ⟨v, ⟨FStep.hit ⟨i, hi⟩ hget⟩⟩
  | @rowL body l r hmem _ ih =>
    rcases ih with ⟨l', ⟨s⟩⟩
    rw [List.mem_iff_getElem] at hmem
    rcases hmem with ⟨k, hk, hget⟩
    exact ⟨ofFRows ((fRows body).set k (l', r)), ⟨FStep.rowLeft (body := body) ⟨k, hk⟩ hget s⟩⟩
  | @rowR body l r hmem _ ih =>
    rcases ih with ⟨r', ⟨s⟩⟩
    rw [List.mem_iff_getElem] at hmem
    rcases hmem with ⟨k, hk, hget⟩
    exact ⟨ofFRows ((fRows body).set k (l, r')), ⟨FStep.rowRight (body := body) ⟨k, hk⟩ hget s⟩⟩

theorem unmodified_fstep_context_cannot_shield {env a b ctx v : FNode}
    (hrow : (v, a) ∈ fRows env) (hab : IsSubterm a b) (hbc : IsSubterm b ctx) :
    ∃ ctx', Nonempty (FStep env ctx ctx') :=
  unmodified_fstep_subterm_leak hrow (isSubterm_trans hab hbc)

/-- Every flat (`fstepDepth = 0`) step in an `id`-free workspace is witnessed by a workspace key
    occurring as a subterm of the input. -/
theorem fstep_flat_has_subterm_key {env q q' : FNode} (s : FStep env q q')
    (hflat : fstepDepth s = 0) (hnoid : (fZero, fZero) ∉ fRows env) :
    ∃ v k, (v, k) ∈ fRows env ∧ IsSubterm k q := by
  induction s with
  | @hit _ x out i hget =>
    exact ⟨out, x, hget ▸ List.getElem_mem i.isLt, .refl x⟩
  | @id _ _ i hget =>
    exact False.elim (hnoid (hget ▸ List.getElem_mem i.isLt))
  | chain _ _ _ _ =>
    simp [fstepDepth] at hflat
  | @rowLeft _ body l r l' k hget s₁ ih =>
    rcases ih hflat hnoid with ⟨v, key, hmem, hsub⟩
    exact ⟨v, key, hmem, .rowL (hget ▸ List.getElem_mem k.isLt) hsub⟩
  | @rowRight _ body l r r' k hget s₁ ih =>
    rcases ih hflat hnoid with ⟨v, key, hmem, hsub⟩
    exact ⟨v, key, hmem, .rowR (hget ▸ List.getElem_mem k.isLt) hsub⟩

/-- **Theorem 9b (Antichain Characterization for Unmodified Structural Descent):**
    If no workspace key is a strict subterm of the query `q` (the subterm antichain condition)
    and `env` contains no `(0, 0)` `id` row, then EVERY flat (`depth = 0`) step from `q` MUST be
    a top-level whole-object `hit` (`(q', q) ∈ fRows env`) — zero cross-key subterm collisions! -/
theorem antichain_flat_step_top_hit_only {env q q' : FNode} (s : FStep env q q')
    (hflat : fstepDepth s = 0)
    (hnoid : (fZero, fZero) ∉ fRows env)
    (hantichain : ∀ v k, (v, k) ∈ fRows env → ¬ IsStrictSubterm k q) :
    (q', q) ∈ fRows env := by
  cases s with
  | hit i hget => exact hget ▸ List.getElem_mem i.isLt
  | id i hget => exact False.elim (hnoid (hget ▸ List.getElem_mem i.isLt))
  | chain _ _ _ _ => simp [fstepDepth] at hflat
  | @rowLeft _ _ l r l' k hget s₁ =>
    rcases fstep_flat_has_subterm_key s₁ hflat hnoid with ⟨v, key, hmem, hsub⟩
    exact False.elim (hantichain v key hmem ⟨l, r, hget ▸ List.getElem_mem k.isLt, .inl hsub⟩)
  | @rowRight _ _ l r r' k hget s₁ =>
    rcases fstep_flat_has_subterm_key s₁ hflat hnoid with ⟨v, key, hmem, hsub⟩
    exact False.elim (hantichain v key hmem ⟨l, r, hget ▸ List.getElem_mem k.isLt, .inr hsub⟩)

/-- **Context-Directed Evaluation Modes (Zero Reserved Tags):**
    The enclosing context / expected type selects whether `env` acts as:
    - `opaqueLookup`: whole-object `hit` only (database key lookup / opaque identifiers),
    - `structural`: `hit` + `id` + `rowLeft` + `rowRight` (`depth = 0`, structural pattern matching,
      blocking accidental `chain` activation of passive data heads),
    - `workspace d`: full 5-rule evaluation with `chain` depth `d`. -/
inductive EvalMode where
  | opaqueLookup
  | structural
  | workspace (chainDepth : Nat)
deriving DecidableEq, Repr

def evalStepMode : EvalMode → FScopePath → List FScopePath → FNode → FNode → List TraceOut
  | .opaqueLookup, _pfx, stack, env, x =>
    ((fRows env).zipIdx).filterMap fun ((l, r), i) =>
      if r == x then
        let (act, slot) := match decodeVarSlot x with
          | some (d, s) => (fResolveAct stack d, s)
          | none        => (stack.headD [], x)
        some (l, [⟨act, env, slot, i⟩])
      else none
  | .structural, pfx, stack, env, x =>
    evalStepData 0 pfx stack env x
  | .workspace d, pfx, stack, env, x =>
    evalStepData d pfx stack env x

private theorem filterMap_zipIdx_fst {α : Type} [DecidableEq α]
    (enc : α → FNode) (hinj : ∀ x y, enc x = enc y → x = y)
    (rel : List (α × α)) (q : α) (env : FNode) (stack : List FScopePath) (idx : Nat) :
    ((rel.map fun (v, k) => (enc v, enc k)).zipIdx idx |>.filterMap fun ((l, r), i) =>
      if r == enc q then
        let (act, slot) := match decodeVarSlot (enc q) with
          | some (d, s) => (fResolveAct stack d, s)
          | none        => (stack.headD [], enc q)
        some (l, [(⟨act, env, slot, i⟩ : FHitEvent)])
      else none).map Prod.fst =
    rel.filterMap (fun (v, k) => if k == q then some (enc v) else none) := by
  induction rel generalizing idx with
  | nil => rfl
  | cons hd tl ih =>
    rcases hd with ⟨v, k⟩
    simp only [List.map_cons, List.zipIdx_cons, List.filterMap_cons]
    by_cases hkq : k = q
    · subst hkq
      simp only [beq_self_eq_true, ↓reduceIte, List.map_cons]
      exact congrArg (enc v :: ·) (ih (idx + 1))
    · have hne : (enc k == enc q) = false := by
        cases h : (enc k == enc q) with
        | false => rfl
        | true => exact False.elim (hkq (hinj k q (eq_of_beq h)))
      have hne' : (k == q) = false := by
        cases h : (k == q) with
        | false => rfl
        | true => exact False.elim (hkq (eq_of_beq h))
      simp only [hne, hne', Bool.false_eq_true, ↓reduceIte]
      exact ih (idx + 1)

/-- **Theorem 9c (Tag-Free Encoding Invariance of `opaqueLookup`):**
    For *any* injective identifier encoding `enc : α → FNode` (Peano `fIndex`, fixed-width binary,
    arbitrary nested graphs — zero reserved tags!), `evalStepMode .opaqueLookup` returns the exact
    `enc`-mapped lookup results for query `q`, completely invariant under choice of encoding. -/
theorem opaqueLookup_encoding_invariant {α : Type} [DecidableEq α]
    (enc : α → FNode) (hinj : ∀ x y, enc x = enc y → x = y)
    (rel : List (α × α)) (q : α) :
    (evalStepMode .opaqueLookup [] []
      (ofFRows (rel.map fun (v, k) => (enc v, enc k))) (enc q)).map Prod.fst =
    rel.filterMap (fun (v, k) => if k == q then some (enc v) else none) := by
  unfold evalStepMode
  simp only [fRows_ofFRows]
  exact filterMap_zipIdx_fst enc hinj rel q (ofFRows (rel.map fun (v, k) => (enc v, enc k))) [] 0

/-- Concrete fixed-width 3-bit identifier encoding using pure `fZero`/`fOne` pairs (no reserved tags). -/
def encBin3 (n : Nat) : FNode :=
  let b0 := if n % 2 == 1 then fOne else fZero
  let b1 := if (n / 2) % 2 == 1 then fOne else fZero
  let b2 := if (n / 4) % 2 == 1 then fOne else fZero
  ofFRows [(b0, fZero), (b1, fOne), (b2, fIndex 2)]

/-- **Theorem 9d (Concrete Collision & Mode Separation Verification):**
    1. Peano `fIndex 3` DOES trigger a spurious subterm match inside `fIndex 5` under `.structural`,
       while `.opaqueLookup` returns `[]` (no collision!).
    2. Under `.opaqueLookup`, Peano `fIndex` and fixed-width binary `encBin3` agree identically on
       both matching (`id = 3`) and non-matching (`id = 5`) queries.
    3. Fixed-width `encBin3` has ZERO cross-key subterm collision (`id = 3` vs `id = 5`) even under
       `.structural` descent (because `encBin3` keys form a subterm antichain).
    4. Passive data rule `(fPair pVarX valA, pRunToken)` amplifies `fPair fZero fOne` under
       `.workspace 1`, whereas `.structural` keeps it completely inert (`= []`). -/
theorem structural_collisions_and_modes_verified :
    let peanoRel := ofFRows [(pValA, fIndex 3)]
    let binRel   := ofFRows [(pValA, encBin3 3)]
    let ampEnv   := ofFRows [(fPair pVarX pValA, pRunToken)]
    -- 1. Peano collides under structural descent, shielded under opaqueLookup
    !(evalStepMode .structural [] [] peanoRel (fIndex 5)).isEmpty ∧
    (evalStepMode .opaqueLookup [] [] peanoRel (fIndex 5)).isEmpty ∧
    -- 2. OpaqueLookup agrees identically across Peano and binary encodings
    (evalStepMode .opaqueLookup [] [] peanoRel (fIndex 3)).map Prod.fst = [pValA] ∧
    (evalStepMode .opaqueLookup [] [] binRel (encBin3 3)).map Prod.fst = [pValA] ∧
    (evalStepMode .opaqueLookup [] [] binRel (encBin3 5)).map Prod.fst = [] ∧
    -- 3. Fixed-width binary antichain avoids cross-key collision even under structural descent
    (evalStepMode .structural [] [] binRel (encBin3 5)).isEmpty ∧
    -- 4. Passive data tuple amplifies under `.workspace 1`, inert under `.structural`
    !(evalStepMode (.workspace 1) [] [] ampEnv (fPair fZero fOne)).isEmpty ∧
    (evalStepMode .structural [] [] ampEnv (fPair fZero fOne)).isEmpty := by
  decide

/-! ## 10. Atom Slot Isolation, Contextual Modalities, Generalized Projection & Persistent Linearity

1. **Atom Slot Isolation (`atom_slot_isolation`, `atom_isolation_no_shared_budget_or_commitment`):**
   With `decodeVarSlot` guarding `FHitEvent.slot`, ordinary atomic identifiers
   `FNode.row (fIndex d) (fIndex k)` never decode as variable references and cannot accidentally
   share coherence commitments or linear resource budgets across distinct `d`.
2. **Contextual Modalities (`modeOpaque`, `modeStructural`, `modeWorkspace`, `modal_inclusion_*`,
   `same_node_three_modes`):**
   The three modes form a monotone sub-relation lattice `Opaque ⊆ Structural ⊆ Workspace(d)`
   indexed by pure nodes (`fIndex 0`, `fIndex 1`, `fIndex (d+1)`). Combined with
   `unmodified_fstep_context_cannot_shield` (Section 9), this establishes that while the mode
   *selector* can be an ordinary pure node, enforcing opacity / non-activation genuinely requires
   a modal dispatch guard in the step relation.
3. **Generalized Context-Relative Projection (`fProj`, `fProj_unifies_var_and_handler`,
   `fProj_entity_disjoint_from_var`, `projection_depth_entity_ambiguity`):**
   Unifies lexical variables (`fProj (fIndex d) slot`), effect/capability handlers
   (`fProj (fIndex d) req`), entity attributes (`fProj entity attr`), and database columns
   (`fProj rec col`) under ONE pure-node constructor `fProj ctx attr := FNode.row ctx attr`,
   proving the exact disjointness condition (absolute subjects must not be raw `fIndex d` numerals
   unless queried in `opaqueLookup` mode).
4. **Persistent Linearity & Commit-Conflict Detection (`spentSlot`, `persistent_linearity_conflict_verified`):**
   Distinguishes per-trace admissibility (which allows two concurrent workflows to both derive
   valid 1-use proofs from snapshot `db₀`) from globally committed consumption receipts stored as
   persistent facts `(receiptId, spentSlot res)` on a functional slot, deterministically catching
   concurrent double-spends and replica-merge conflicts as `.inconsistentWorkspace` while allowing
   idempotent replay of the same receipt.
-/

-- 10.1 Atom Slot Isolation

theorem decodeVarSlot_atom_none (d k : Nat) :
    decodeVarSlot (FNode.row (fIndex d) (fIndex k)) = none := by
  unfold decodeVarSlot
  change (match (decodeFIndex (fIndex d)).map (fun n => (n, fIndex k)) with
    | some (n, slot) => if (decodeFIndex slot).isNone && slot != scopeKey then some (n, slot) else none
    | none => none) = none
  rw [decodeFIndex_fIndex]
  dsimp only [Option.map]
  rw [decodeFIndex_fIndex]
  rfl

theorem fIndex_injective {m n : Nat} (h : fIndex m = fIndex n) : m = n := by
  have h1 := congrArg decodeFIndex h
  rw [decodeFIndex_fIndex, decodeFIndex_fIndex] at h1
  exact Option.some.inj h1

/-- **Theorem 10a (Atom Slot Isolation):**
    Distinct ordinary atoms `row(fIndex d₁, fIndex k)` and `row(fIndex d₂, fIndex k)` (`d₁ ≠ d₂`)
    are never decoded as variable slots and remain distinct `FNode`s, so they cannot share
    coherence commitments or linear resource counts in `FHitEvent.slot`. -/
theorem atom_slot_isolation {d₁ d₂ k : Nat} (hne : d₁ ≠ d₂) :
    let a₁ := FNode.row (fIndex d₁) (fIndex k)
    let a₂ := FNode.row (fIndex d₂) (fIndex k)
    decodeVarSlot a₁ = none ∧ decodeVarSlot a₂ = none ∧ a₁ ≠ a₂ := by
  refine ⟨decodeVarSlot_atom_none d₁ k, decodeVarSlot_atom_none d₂ k, ?_⟩
  intro heq
  have hrows := congrArg fRows heq
  simp [FNode.row, fRows, frowListToList] at hrows
  exact hne (fIndex_injective hrows)

/-- Executable check: two atoms sharing inner `fIndex 10` (`row(1, 10)` vs `row(2, 10)`)
    neither collide on coherence commitments nor consume each other's exact-linearity budget. -/
theorem atom_isolation_no_shared_budget_or_commitment :
    let a₁ := FNode.row fOne (fIndex 10)
    let a₂ := FNode.row (fIndex 2) (fIndex 10)
    let env := ofFRows [(pValA, a₁), (pValB, a₂)]
    let expr := scopeNode (fPair a₁ a₂)
    let pol : LinearPolicy := fun e s =>
      if e == env && s == a₁ then some ⟨1, some 1⟩ else none
    (match evalClassified 0 4 pol [(env, a₁)] [] env expr with
    | .terminated ws =>
      decide (ws.length > 0) &&
      ws.all (fun w =>
        countEnvSlot w.2 env a₁ == 1 &&
        countEnvSlot w.2 env a₂ == 1 &&
        w.1 == scopeNode (fPair pValA pValB))
    | _ => false) = true := by
  decide

-- 10.2 Contextual Modalities

def modeOpaque : FNode := fIndex 0
def modeStructural : FNode := fIndex 1
def modeWorkspace (d : Nat) : FNode := fIndex (d + 1)

def decodeMode (m : FNode) : EvalMode :=
  match decodeFIndex m with
  | some 0       => .opaqueLookup
  | some 1       => .structural
  | some (d + 1) => .workspace d
  | none         => .structural

private theorem evalStepSubData_mono
    {f₁ f₂ : FScopePath → List FScopePath → FNode → FNode → List TraceOut}
    (hmono : ∀ p st e y w, w ∈ f₁ p st e y → w ∈ f₂ p st e y)
    (env : FNode) :
    ∀ (sf : Nat) (pfx : FScopePath) (stack : List FScopePath) (x : FNode) (w : TraceOut),
      w ∈ evalStepSubData f₁ env sf pfx stack x →
      w ∈ evalStepSubData f₂ env sf pfx stack x
  | 0, pfx, stack, x, w, hw => hmono pfx stack env x w hw
  | sf + 1, pfx, stack, x, w, hw => by
    simp only [evalStepSubData, List.mem_append] at hw ⊢
    rcases hw with htop | hsub
    · exact .inl (hmono pfx stack env x w htop)
    · right
      rw [List.mem_flatMap] at hsub ⊢
      rcases hsub with ⟨⟨k, l, r⟩, hmem, hlr⟩
      refine ⟨(k, l, r), hmem, ?_⟩
      simp only [List.mem_append, List.mem_map] at hlr ⊢
      rcases hlr with ⟨⟨l', evs⟩, hl, rfl⟩ | ⟨⟨r', evs⟩, hr, rfl⟩
      · exact .inl ⟨(l', evs), evalStepSubData_mono hmono env sf _ _ l _ hl, rfl⟩
      · exact .inr ⟨(r', evs), evalStepSubData_mono hmono env sf _ _ r _ hr, rfl⟩

/-- **Theorem 10b (Modal Lattice Inclusion `Opaque ⊆ Structural ⊆ Workspace(d)`):** -/
theorem modal_inclusion_opaque_to_structural
    (pfx : FScopePath) (stack : List FScopePath) (env x : FNode) (w : TraceOut)
    (h : w ∈ evalStepMode .opaqueLookup pfx stack env x) :
    w ∈ evalStepMode .structural pfx stack env x := by
  unfold evalStepMode at h ⊢
  rw [List.mem_filterMap] at h
  rcases h with ⟨⟨⟨l, r⟩, i⟩, hmem, hsome⟩
  have hzip := List.mem_zipIdx hmem
  rcases hzip with ⟨_, hi_lt, hget⟩
  simp only [Nat.zero_add, Nat.sub_zero] at hi_lt hget
  dsimp only at hsome
  by_cases hreq : r = x
  · subst hreq
    simp only [beq_self_eq_true, ↓reduceIte, Option.some.injEq] at hsome
    subst hsome
    exact evalStepData_complete (FStep.hit ⟨i, hi_lt⟩ hget.symm) 0 pfx stack (Nat.le_refl 0)
  · have hbf : (r == x) = false := beq_false_of_ne hreq
    simp only [hbf, Bool.false_eq_true, ↓reduceIte, reduceCtorEq] at hsome

theorem modal_inclusion_structural_to_workspace
    (d : Nat) (pfx : FScopePath) (stack : List FScopePath) (env x : FNode) (w : TraceOut)
    (h : w ∈ evalStepMode .structural pfx stack env x) :
    w ∈ evalStepMode (.workspace d) pfx stack env x := by
  cases d with
  | zero => exact h
  | succ d' =>
    unfold evalStepMode evalStepData at h ⊢
    exact evalStepSubData_mono (fun _ _ _ _ _ hw => List.mem_append_left _ hw) env (fnodeSize x) pfx stack x w h

set_option maxRecDepth 4096 in
/-- **Theorem 10c (One Node, Three Contextual Modes):**
    A single node `N = fPair (fIndex 4) fOne` evaluated in a single workspace
    exhibits three distinct behaviors selected purely by its pure-node mode (`fIndex 0 / 1 / 2`):
    - `modeOpaque`: whole-object identity hit ONLY (`[pValA]`, no Peano subterm leak, no chain)
    - `modeStructural`: whole-object hit + structural Peano subterm rewrite (2 steps, no chain amplification)
    - `modeWorkspace 1`: also activates `chain` on the tuple head (strictly more transitions: > 2 steps). -/
theorem same_node_three_modes :
    let target := fPair (fIndex 4) fOne
    let env := ofFRows [
      (pValA, target),                    -- opaque whole-object identity row
      (pValB, fIndex 3),                  -- Peano subterm inside `fIndex 4`
      (fPair pVarX pValA, pRunToken)      -- passive tuple head that amplifies only under Workspace(1)
    ]
    let rOp := evalStepMode (decodeMode modeOpaque) [] [] env target
    let rSt := evalStepMode (decodeMode modeStructural) [] [] env target
    let rWs := evalStepMode (decodeMode (modeWorkspace 1)) [] [] env target
    rOp.map Prod.fst = [pValA] ∧
    rSt.length = 2 ∧
    rWs.length > rSt.length := by
  decide

-- 10.3 Generalized Context-Relative Projection

/-- Single pure-node context-relative projection `fProj ctx attr := {(ctx, attr)}`. -/
def fProj (ctx attr : FNode) : FNode := FNode.row ctx attr

theorem fProj_unifies_var_and_handler (d : Nat) (slot : FNode) :
    fProj (fIndex d) slot = fVarRef d slot := rfl

/-- Non-index entities (`decodeFIndex e = none`) projected with `fProj` never collide with
    de Bruijn variable/handler references. -/
theorem fProj_entity_disjoint_from_var {e attr : FNode} (hni : decodeFIndex e = none) :
    decodeVarSlot (fProj e attr) = none := by
  unfold decodeVarSlot decodeFVarRef fProj FNode.row
  simp [hni]

/-- **Theorem 10d (Exact Ambiguity Boundary for Raw-Index Entities):**
    Passing a raw Peano numeral `fIndex d` directly as the subject of `fProj` with a non-index
    attribute (`attr ≠ scopeKey`) makes it indistinguishable from a depth-`d` variable reference.
    Thus absolute entity subjects must be non-index nodes (or resolved under `opaqueLookup`). -/
theorem projection_depth_entity_ambiguity {d : Nat} {attr : FNode}
    (hni : (decodeFIndex attr).isNone = true) (hsk : (attr != scopeKey) = true) :
    fProj (fIndex d) attr = fVarRef d attr ∧
    decodeVarSlot (fProj (fIndex d) attr) = some (d, attr) :=
  ⟨rfl, decodeVarSlot_fVarRef hni hsk⟩

/-- Executable verification: entity attributes, database columns, lexical variables, and linear
    effect handlers all resolve cleanly through ONE unified `fProj` constructor! -/
theorem generalized_projection_all_four_verified :
    let entBob    := fPair fOne (fIndex 11)   -- non-index entity
    let recEmp3   := fPair fOne (fIndex 12)   -- non-index DB record
    let attrRole  := fPair fOne (fIndex 13)
    let colDept   := fPair fOne (fIndex 14)
    let slotAuth  := fPair fOne (fIndex 15)
    let valEng    := fIndex 6
    let valInfra  := fIndex 7
    let valSig    := fIndex 8
    let env := ofFRows [
      (valEng,   fProj entBob attrRole),      -- 1. entity attribute
      (valInfra, fProj recEmp3 colDept),      -- 2. database column
      (pValA,    fProj (fIndex 0) pSlotX),    -- 3. lexical variable
      (valSig,   fProj (fIndex 0) slotAuth)   -- 4. effect/capability handler
    ]
    let q := scopeNode (fPair (fPair (fProj entBob attrRole) (fProj recEmp3 colDept))
                              (fPair (fProj (fIndex 0) pSlotX) (fProj (fIndex 0) slotAuth)))
    let pol : LinearPolicy := fun e s =>
      if e == env && s == slotAuth then some ⟨1, some 1⟩ else none
    (match evalClassified 0 6 pol [(env, slotAuth)] [] env q with
    | .terminated ws =>
      decide (ws.length > 0) &&
      ws.all (fun w =>
        countEnvSlot w.2 env slotAuth == 1 &&
        w.1 == scopeNode (fPair (fPair valEng valInfra) (fPair pValA valSig)))
    | _ => false) = true := by
  decide

-- 10.4 Persistent Linearity & Atomic Commit Conflict Detection

/-- Functional marker slot recording which execution receipt consumed linear resource `res`. -/
def spentSlot (res : FNode) : FNode := fPair (fIndex 2) res

/-- **Theorem 10e (Persistent Linearity — Concurrent & Replica-Merge Conflict Detection):**
    1. Against initial snapshot `db₀`, two concurrent workflows `wfA` and `wfB` BOTH independently
       derive valid `Terminated` proofs with exact usage `1` of `authToken` (per-trace admissibility
       alone cannot prevent cross-execution reuse!).
    2. Committing `wfA`'s persistent receipt `(rcptA, spentSlot authToken)` yields a consistent DB.
    3. Idempotent replay of the *same* receipt `rcptA` keeps the DB consistent (no false conflict).
    4. Merging or concurrently committing a *distinct* receipt `rcptB` (`rcptA ≠ rcptB`) causes
       `evalClassified` to return `.inconsistentWorkspace` deterministically! -/
theorem persistent_linearity_conflict_verified :
    let rcptA := fPair fOne (fIndex 20)
    let rcptB := fPair fOne (fIndex 21)
    let sp    := spentSlot authToken
    let db0   := exactLinearEnv
    let pol0  := exactLinPol db0
    -- 1. Both concurrent evaluations against snapshot db0 succeed individually!
    let evalA := evalClassified 0 4 pol0 [(db0, authToken)] [sp] db0 authReq
    let evalB := evalClassified 0 4 pol0 [(db0, authToken)] [sp] db0 authReq
    -- 2. Commit wfA's receipt as a persistent graph fact
    let db1 := ofFRows ((rcptA, sp) :: fRows db0)
    -- 3. Idempotent replay of the same receipt rcptA remains consistent
    let dbReplay := ofFRows ((rcptA, sp) :: fRows db1)
    -- 4. Concurrent commit / replica merge with distinct receipt rcptB triggers InconsistentWorkspace!
    let dbConflict := ofFRows ((rcptB, sp) :: fRows db1)
    (match evalA with | .terminated ws => ws.length == 1 | _ => false) = true ∧
    (match evalB with | .terminated ws => ws.length == 1 | _ => false) = true ∧
    isInconsistentWorkspace [sp] db1 = false ∧
    isInconsistentWorkspace [sp] dbReplay = false ∧
    evalClassified 0 4 (exactLinPol dbConflict) [(dbConflict, authToken)] [sp] dbConflict authReq =
      .inconsistentWorkspace := by
  decide

end Fos.Core.Finite

