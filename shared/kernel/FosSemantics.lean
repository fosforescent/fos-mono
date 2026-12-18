/-
  FosSemantics.lean — Non-Breaking Semantic Companion Module for `FosKernel`
  ==========================================================================
  Imports `FosKernel` without modifying `FosKernel.Step`, `FosKernel.Reach`, or `Core`.
  Establishes directly over any `[Fos.Core]` instance:

  1. Quotation, Data Isolation, & `pairOf` Reflection Guard:
     - `data_isolation_zero` & `data_isolation_one`: EVERY node is strictly inert under `zero` and `one`.
     - `contextual_activate`: wrapping `d` in `singleRow d one` activates `d` via `Step.chain` + `Step.id`.
     - `pairOf_workspace_activates_second`: formalizes the `index 1 = one` workspace reflection caveat.
  2. Arbitrary-Depth Relative `(depth, slot)` Activation-Path Events & `SolSpace` Lattice:
     - Uses `FosKernel.Parallel.index` and `singleRow (index depth) slot` (matching `Parallel.reference`).
     - Extracts path-scoped event multisets `stepEvents` / `reachEvents` from unmodified 5-rule `Step` / `Reach`.
     - Unifies `coherenceSolSpace`, `resourceSolSpace`, and progressive `commitSolSpace` in one
       reverse-inclusion `CompleteLattice` (`SolSpace`), proving monotone refinement and injective
       path-reindexing invariance.
  3. Trace Equivalence (`TraceEq`) & Quotient (`TraceQuot`) Directly on `Fos.Core.Reach`:
     - Commutes independent `Step.rowLeft` steps on distinct rows via `Replaces`.
     - `traceEq_preserves_events` proves `reachEvents` is strictly invariant under `TraceEq`,
       lifting event multisets, selection coherence, and resource policies to `TraceQuot`.
  4. Bidirectional Context-Partition Witness Equivalence & Commutation Laws:
     - Under explicit boundary-isolation conditions (I1)/(I2), establishes a witness bijection
       between partitioned 2-stage channel witnesses and local 2-step witnesses, proving explicit
       commutation with provenance, per-row resource usage, and selection coherence.
  5. Finite `Step` Internalization of Selection Coherence & Resource Budgets:
     - `diagCheckEnv m`: pure `Node` workspace where `Has` / `Step.hit` checks `i₁ = i₂` on `Fin m`.
     - `budgetEnv cap`: pure `Node` workspace where `Reach` tracks countdown `cap ──▸ cap - n`
       for `n ≤ cap` and deadlocks on exhausted budget `index 0`.
-/

import Init.Internal.Order.Basic
import FosKernel

namespace Fos.Core.Semantics

open Lean.Order
open Fos.Core
open Fos.Core.Parallel

-- ============================================================================
-- 1. QUOTATION, DATA ISOLATION, & `pairOf` REFLECTION GUARD
-- ============================================================================

section Isolation
variable [Core]

/-- Under `zero` (empty workspace), no `Step` can fire on any node. -/
theorem step_zero_false {a b : Node} (s : Step zero a b) : False := by
  generalize hL : (zero : Node) = L at s
  induction s with
  | hit h | id h | chain h _ _ _ _ => subst hL; exact has_zero _ _ h
  | rowLeft _ _ ih | rowRight _ _ ih => exact ih hL

/-- **General Data Isolation (`zero`):** Every node of any shape is strictly inert under `zero`. -/
theorem data_isolation_zero {a b : Node} (r : Reach zero a b) : b = a := by
  cases r with
  | refl _ => rfl
  | step s _ => exact False.elim (step_zero_false s)

private theorem replaces_same_eq {body l r result : Node}
    (hrep : Replaces body l r result l r) : result = body := by
  apply Core.ext
  intro a b
  change Has result a b ↔ Has body a b
  rw [hrep.2 a b]
  constructor
  · rintro (⟨h, _⟩ | ⟨rfl, rfl⟩)
    · exact h
    · exact hrep.1
  · intro h
    by_cases heq : (a, b) = (l, r)
    · exact .inr heq
    · exact .inl ⟨h, heq⟩

/-- Under `one = {(0, 0)}`, every `Step` of arbitrary depth is strictly the identity (`b = a`). -/
theorem step_one_eq {a b : Node} (s : Step one a b) : b = a := by
  generalize hL : (one : Node) = L at s
  induction s with
  | hit h =>
    subst hL
    obtain ⟨rfl, rfl⟩ := (has_singleRow ..).mp h
    rfl
  | id _ => rfl
  | chain h s₁ _ _ _ =>
    subst hL
    obtain ⟨rfl, rfl⟩ := (has_singleRow ..).mp h
    exact False.elim (step_zero_false s₁)
  | rowLeft _ hrep ih =>
    have heq := ih hL
    subst heq
    exact replaces_same_eq hrep
  | rowRight _ hrep ih =>
    have heq := ih hL
    subst heq
    exact replaces_same_eq hrep

/-- **General Data Isolation (`one`):** Every node of any shape is strictly inert under `one`. -/
theorem data_isolation_one {a b : Node} (r : Reach one a b) : b = a := by
  induction r with
  | refl _ => rfl
  | step s _ ih => exact ih.trans (step_one_eq s)

/-- **Contextual Activation:** Wrapping passive data `d` in `singleRow d one` activates `d`
    via `Step.chain` + `Step.id` (no activation opcode needed). -/
def contextual_activate {d x y : Node} (s : Step d x y) : Step (singleRow d one) x y :=
  cut_step (step_id x) s

/-- **`pairOf` Workspace Reflection Guard:**
    Because `Parallel.index 1 = one`, placing a passive `pairOf a b` in workspace (`L`) position
    of `Step` immediately activates its second component `b` via `Step.chain` + `Step.id`. -/
def pairOf_workspace_activates_second {a b x y : Node} (s : Step b x y) :
    Step (pairOf a b) x y :=
  Step.chain ((has_pairOf a b (index 1) b).mpr (.inr ⟨rfl, rfl⟩)) (step_id x) s

end Isolation

-- ============================================================================
-- 2. REVERSE-INCLUSION `SolSpace` COMPLETE LATTICE
-- ============================================================================

/-- Solution spaces `SolSpace W` ordered by reverse inclusion (`S ⊑ T ↔ ∀ w, T.mem w → S.mem w`):
    adding constraints monotonically shrinks the admissible solution set (`Sol(Γ₂) ⊆ Sol(Γ₁)`). -/
structure SolSpace (W : Type) where
  mem : W → Prop

namespace SolSpace

variable {W : Type}

@[ext] theorem ext {S T : SolSpace W} (h : ∀ w, S.mem w ↔ T.mem w) : S = T := by
  cases S; cases T; simp only [mk.injEq]; funext w; exact propext (h w)

instance : PartialOrder (SolSpace W) where
  rel S T := ∀ w, T.mem w → S.mem w
  rel_refl {_} _ h := h
  rel_trans h1 h2 w hw := h1 w (h2 w hw)
  rel_antisymm h1 h2 := ext fun w => ⟨h2 w, h1 w⟩

instance : CompleteLattice (SolSpace W) where
  has_sup C :=
    ⟨⟨fun w => ∀ S, C S → S.mem w⟩, fun _ =>
      ⟨fun hsup S hCS w hw => hsup w hw S hCS,
       fun hall w hw S hCS => hall S hCS w hw⟩⟩

/-- Binary join (constraint conjunction / solution-set intersection) in `SolSpace`. -/
def join (S T : SolSpace W) : SolSpace W :=
  ⟨fun w => S.mem w ∧ T.mem w⟩

theorem le_join_left (S T : SolSpace W) : S ⊑ join S T := fun _ h => h.1
theorem le_join_right (S T : SolSpace W) : T ⊑ join S T := fun _ h => h.2

end SolSpace

-- ============================================================================
-- 3. ARBITRARY-DEPTH RELATIVE `(depth, slot)` ACTIVATION-PATH EVENTS & `TraceQuot`
-- ============================================================================

section ScopedEvents
variable [Core]

/-- Pure-node relative variable address `(depth, slot) := singleRow (index depth) slot`,
    matching the right component of `FosKernel.Parallel.reference`. -/
def varAddr (depth : Nat) (slot : Node) : Node :=
  singleRow (index depth) slot

theorem varAddr_inj {d₁ d₂ : Nat} {s₁ s₂ : Node}
    (h : varAddr d₁ s₁ = varAddr d₂ s₂) : d₁ = d₂ ∧ s₁ = s₂ := by
  obtain ⟨hd, hs⟩ := singleRow_inj h
  exact ⟨index_injective hd, hs⟩

/-- Structural step inside a `Fos.Core.Step` derivation tree (zero global fresh UUIDs). -/
inductive ScopeStep where
  | rowL (l r : Node)        : ScopeStep
  | rowR (l r : Node)        : ScopeStep
  | chainProj (head proj : Node) : ScopeStep
  | chainHead (head proj : Node) : ScopeStep

abbrev ScopePath := List ScopeStep

/-- Resolve relative scope depth `d` against the active dynamic scope stack. -/
def resolveActPath (stack : List ScopePath) (d : Nat) : ScopePath :=
  (stack[d]?).getD []

/-- Scoped hit event recording the declaring activation path, workspace `env`,
    queried `slot` (unwrapped from `varAddr depth slot` when applicable), and selected `value`. -/
structure ScopedHitEvent where
  actPath : ScopePath
  env     : Node
  slot    : Node
  value   : Node

noncomputable section ClassicalEvents
open Classical

/-- Decode a pure-node relative reference `varAddr d slot` into `(d, slot)`. -/
noncomputable def decodeVarAddr (x : Node) : Option (Nat × Node) :=
  if h : ∃ d slot, x = varAddr d slot then
    some (Classical.choose h, Classical.choose (Classical.choose_spec h))
  else
    none

theorem decodeVarAddr_varAddr (d : Nat) (slot : Node) :
    decodeVarAddr (varAddr d slot) = some (d, slot) := by
  have hex : ∃ d' s', varAddr d slot = varAddr d' s' := ⟨d, slot, rfl⟩
  simp only [decodeVarAddr, hex, ↓reduceDIte]
  have hspec := Classical.choose_spec (Classical.choose_spec hex)
  obtain ⟨hd, hs⟩ := varAddr_inj hspec
  exact congrArg some (Prod.ext hd.symm hs.symm)

/-- Exact scoped event multiset (`ScopedHitEvent → Nat`) extracted from unmodified 5-rule `Fos.Core.Step`:
    - `rowLeft` / `rowRight` descend into data/tuples WITHOUT pushing a new binder scope.
    - `chain` enters a new scope activation and pushes its structural path onto `stack`.
    - `hit` on `varAddr d slot` resolves declaring activation path `stack[d]?`! -/
noncomputable def stepEvents (pfx : ScopePath) (stack : List ScopePath) :
    {L x out : Node} → Step L x out → (ScopedHitEvent → Nat)
  | L, x, out, .hit _ =>
      let key : ScopePath × Node :=
        match decodeVarAddr x with
        | some (d, slot) => (resolveActPath stack d, slot)
        | none           => (stack.headD [], x)
      fun ev => if ev = ⟨key.1, L, key.2, out⟩ then 1 else 0
  | _, _, _, .id _ => fun _ => 0
  | _, _, _, .chain (head := head) (proj := proj) _ s₁ s₂ =>
      let p₁ := pfx ++ [.chainProj head proj]
      let p₂ := pfx ++ [.chainHead head proj]
      fun ev =>
        stepEvents p₁ (p₁ :: stack) s₁ ev +
        stepEvents p₂ (p₂ :: stack) s₂ ev
  | _, _, _, .rowLeft (l := l) (r := r) s _ =>
      stepEvents (pfx ++ [.rowL l r]) stack s
  | _, _, _, .rowRight (l := l) (r := r) s _ =>
      stepEvents (pfx ++ [.rowR l r]) stack s

/-- Exact scoped event multiset extracted from any `Fos.Core.Reach`. -/
noncomputable def reachEvents (pfx : ScopePath) (stack : List ScopePath) :
    {L a b : Node} → Reach L a b → (ScopedHitEvent → Nat)
  | _, _, _, .refl _   => fun _ => 0
  | _, _, _, .step s r => fun ev =>
      stepEvents pfx stack s ev + reachEvents pfx stack r ev

theorem reachEvents_trans (pfx : ScopePath) (stack : List ScopePath)
    {L a b c : Node} (r₁ : Reach L a b) (r₂ : Reach L b c) (ev : ScopedHitEvent) :
    reachEvents pfx stack (r₁.trans r₂) ev =
    reachEvents pfx stack r₁ ev + reachEvents pfx stack r₂ ev := by
  induction r₁ with
  | refl _ => simp [Reach.trans, reachEvents]
  | step s _ ih => simp [Reach.trans, reachEvents, ih, Nat.add_assoc]

/-- Unified constraint domain `EventSolSpace := SolSpace (ScopedHitEvent → Nat)`
    over `Fos.Core.Reach` event multisets. -/
abbrev EventSolSpace := SolSpace (ScopedHitEvent → Nat)

/-- **Path-Scoped Selection Coherence** as an element of `EventSolSpace`:
    within any declaring activation `(actPath, env, slot)`, all hits select the same value. -/
def coherenceSolSpace : EventSolSpace :=
  ⟨fun evs =>
    ∀ p e slot v₁ v₂,
      evs ⟨p, e, slot, v₁⟩ > 0 → evs ⟨p, e, slot, v₂⟩ > 0 → v₁ = v₂⟩

/-- **Branch Commitment** as an element of `EventSolSpace`:
    commits `(actPath, env, slot)` to `v₀` (narrowing alternatives by reverse inclusion). -/
def commitSolSpace (p : ScopePath) (e slot v₀ : Node) : EventSolSpace :=
  ⟨fun evs => ∀ v, evs ⟨p, e, slot, v⟩ > 0 → v = v₀⟩

/-- **Per-Activation Resource Budget** as an element of `EventSolSpace`:
    bounds total consumptions of `(actPath, env, slot, value)` by `cap`. -/
def resourceSolSpace (pol : ScopePath → Node → Node → Node → Option Nat) : EventSolSpace :=
  ⟨fun evs => ∀ p e slot v cap, pol p e slot v = some cap → evs ⟨p, e, slot, v⟩ ≤ cap⟩

/-- **Trace Equivalence (`TraceEq`) Directly on `Fos.Core.Reach`:**
    Quotients out scheduling permutations of independent `Step.rowLeft` steps on distinct rows
    while preserving exact derivation provenance and hit-event multisets. -/
inductive TraceEq {L : Node} : {a b : Node} → Reach L a b → Reach L a b → Prop where
  | refl {a b : Node} (r : Reach L a b) : TraceEq r r
  | symm {a b : Node} {r₁ r₂ : Reach L a b} : TraceEq r₁ r₂ → TraceEq r₂ r₁
  | trans {a b : Node} {r₁ r₂ r₃ : Reach L a b} : TraceEq r₁ r₂ → TraceEq r₂ r₃ → TraceEq r₁ r₃
  | congrStep {a b c : Node} (s : Step L a b) {r₁ r₂ : Reach L b c} :
      TraceEq r₁ r₂ → TraceEq (.step s r₁) (.step s r₂)
  | swapRowLeft {body mid₁ mid₂ both fin l₁ r₁ l₁' l₂ r₂ l₂' : Node}
      (s₁ : Step L l₁ l₁') (s₂ : Step L l₂ l₂')
      (h1a : Replaces body l₁ r₁ mid₁ l₁' r₁)
      (h2a : Replaces mid₁ l₂ r₂ both l₂' r₂)
      (h2b : Replaces body l₂ r₂ mid₂ l₂' r₂)
      (h1b : Replaces mid₂ l₁ r₁ both l₁' r₁)
      (tail : Reach L both fin) :
      TraceEq
        (.step (.rowLeft s₁ h1a) (.step (.rowLeft s₂ h2a) tail))
        (.step (.rowLeft s₂ h2b) (.step (.rowLeft s₁ h1b) tail))

def traceSetoid (L a b : Node) : Setoid (Reach L a b) where
  r := TraceEq
  iseqv := ⟨TraceEq.refl, TraceEq.symm, TraceEq.trans⟩

/-- Proof-relevant trace quotient directly over `Fos.Core.Reach`. -/
abbrev TraceQuot (L a b : Node) := Quotient (traceSetoid L a b)

/-- **`TraceEq` Strictly Preserves `reachEvents` Pointwise at Arbitrary Depth:**
    Independent parallel scheduling swaps leave every activation path, binding coherence,
    and resource count identically preserved! -/
theorem traceEq_preserves_events (pfx : ScopePath) (stack : List ScopePath)
    {L a b : Node} {r₁ r₂ : Reach L a b} (h : TraceEq r₁ r₂) (ev : ScopedHitEvent) :
    reachEvents pfx stack r₁ ev = reachEvents pfx stack r₂ ev := by
  induction h with
  | refl _ => rfl
  | symm _ ih => exact ih.symm
  | trans _ _ ih1 ih2 => exact ih1.trans ih2
  | congrStep s _ ih => simp only [reachEvents, ih]
  | swapRowLeft s₁ s₂ h1a h2a h2b h1b tail =>
    simp only [reachEvents, stepEvents]
    omega

/-- Lift `reachEvents` cleanly to `TraceQuot`. -/
noncomputable def traceQuotEvents (pfx : ScopePath) (stack : List ScopePath)
    {L a b : Node} : TraceQuot L a b → (ScopedHitEvent → Nat) :=
  Quotient.lift (reachEvents pfx stack)
    (fun _ _ h => funext (traceEq_preserves_events pfx stack h))

/-- **Unified `SolSpace` Refinement & `TraceQuot` Lifting:**
    `coherenceSolSpace`, `resourceSolSpace pol`, and `commitSolSpace` compose monotonically
    inside one `SolSpace` lattice and lift cleanly across `TraceEq`. -/
theorem unified_solSpace_refinement (p : ScopePath) (e slot v₀ : Node)
    (pol : ScopePath → Node → Node → Node → Option Nat) :
    let both := SolSpace.join coherenceSolSpace (resourceSolSpace pol)
    let committed := SolSpace.join both (commitSolSpace p e slot v₀)
    (coherenceSolSpace ⊑ both) ∧
    (resourceSolSpace pol ⊑ both) ∧
    (both ⊑ committed) ∧
    (∀ {L a b : Node} {r₁ r₂ : Reach L a b},
      TraceEq r₁ r₂ → (both.mem (reachEvents [] [] r₁) ↔ both.mem (reachEvents [] [] r₂))) := by
  intro both committed
  refine ⟨SolSpace.le_join_left _ _, SolSpace.le_join_right _ _, SolSpace.le_join_left _ _, ?_⟩
  intro L a b r₁ r₂ htr
  have heq : reachEvents [] [] r₁ = reachEvents [] [] r₂ :=
    funext (traceEq_preserves_events [] [] htr)
  rw [heq]

/-- **Injective Path-Reindexing Invariance (Carry Transport Compatibility):**
    Any injective reindexing `ρ : ScopePath → ScopePath` preserves `coherenceSolSpace` identically. -/
theorem coherence_reindex_invariant (ρ : ScopePath → ScopePath)
    (hinj : ∀ p₁ p₂, ρ p₁ = ρ p₂ → p₁ = p₂) (evs : ScopedHitEvent → Nat) :
    coherenceSolSpace.mem evs ↔
    (∀ p₁ p₂ e slot v₁ v₂,
      ρ p₁ = ρ p₂ → evs ⟨p₁, e, slot, v₁⟩ > 0 → evs ⟨p₂, e, slot, v₂⟩ > 0 → v₁ = v₂) := by
  constructor
  · intro hc p₁ p₂ e slot v₁ v₂ hρ h1 h2
    have hp := hinj p₁ p₂ hρ; subst hp
    exact hc p₁ e slot v₁ v₂ h1 h2
  · intro h p e slot v₁ v₂ h1 h2
    exact h p p e slot v₁ v₂ rfl h1 h2

end ClassicalEvents
end ScopedEvents

-- ============================================================================
-- 4. BIDIRECTIONAL CONTEXT-PARTITION EQUIVALENCE & COMMUTATION LAWS
-- ============================================================================

section Partition
variable [Core]

/-- Witness-preserving equivalence between types `α` and `β`. -/
structure WitnessEquiv (α β : Type) where
  toFun     : α → β
  invFun    : β → α
  left_inv  : ∀ x, invFun (toFun x) = x
  right_inv : ∀ y, toFun (invFun y) = y

/-- Concrete indexed row hit into a finite row list `rows`. -/
abbrev IndexedHit (rows : List (Node × Node)) (inp out : Node) :=
  { i : Fin rows.length // rows[i] = (out, inp) }

/-- Every `IndexedHit` yields an actual `Fos.Core.Step.hit` in `ofRows rows`. -/
def IndexedHit.toStep {rows : List (Node × Node)} {inp out : Node}
    (h : IndexedHit rows inp out) : Step (ofRows rows) inp out :=
  Step.hit ((has_ofRows rows out inp).mpr (h.property ▸ List.getElem_mem h.val.isLt))

/-- Partitioned 2-stage channel witness `a ──[rowsP]──▸ b ──[rowsC]──▸ c`. -/
abbrev PartitionedWitness (rowsP rowsC : List (Node × Node)) (a c : Node) :=
  Σ b : Node, IndexedHit rowsP a b × IndexedHit rowsC b c

/-- Local 2-step witness in combined workspace `rowsP ++ rowsC`. -/
abbrev Local2Witness (rowsP rowsC : List (Node × Node)) (a c : Node) :=
  Σ b : Node, IndexedHit (rowsP ++ rowsC) a b × IndexedHit (rowsP ++ rowsC) b c

/-- Every `PartitionedWitness` executes across the channel `singleRow (ofRows rowsC) (ofRows rowsP)`
    via `Fos.Core.cut_step`! -/
def PartitionedWitness.toChannelStep {rowsP rowsC : List (Node × Node)} {a c : Node}
    (w : PartitionedWitness rowsP rowsC a c) :
    Step (singleRow (ofRows rowsC) (ofRows rowsP)) a c :=
  cut_step w.2.1.toStep w.2.2.toStep

/-- **Bidirectional Context-Partition Witness Equivalence Under Isolation (I1)/(I2):**
    - **(I1) Input isolation:** No row of `rowsC` triggers on `a`.
    - **(I2) Mid/output isolation:** For any `b` produced by `rowsP` from `a`, no row of `rowsP`
      maps `b` to `c`.
    Then `PartitionedWitness rowsP rowsC a c` is in exact witness bijection with `Local2Witness rowsP rowsC a c`. -/
noncomputable def partition_witness_equiv (rowsP rowsC : List (Node × Node)) (a c : Node)
    (hI1 : ∀ j : Fin rowsC.length, (rowsC[j]).2 ≠ a)
    (hI2 : ∀ b (i₁ i₂ : Fin rowsP.length), rowsP[i₁] = (b, a) → rowsP[i₂] ≠ (c, b)) :
    WitnessEquiv (PartitionedWitness rowsP rowsC a c) (Local2Witness rowsP rowsC a c) := by
  let embP : Fin rowsP.length → Fin (rowsP ++ rowsC).length :=
    fun i => ⟨i.val, by simp [List.length_append]; omega⟩
  have hembP : ∀ i, (rowsP ++ rowsC)[embP i] = rowsP[i] := fun i =>
    List.getElem_append_left i.isLt
  let embC : Fin rowsC.length → Fin (rowsP ++ rowsC).length :=
    fun j => ⟨rowsP.length + j.val, by rw [List.length_append]; omega⟩
  have hembC : ∀ j, (rowsP ++ rowsC)[embC j] = rowsC[j] := fun j => by
    have hge : rowsP.length ≤ rowsP.length + j.val := Nat.le_add_right _ _
    change (rowsP ++ rowsC)[rowsP.length + j.val] = rowsC[j.val]
    rw [List.getElem_append_right hge]
    have hsub : rowsP.length + j.val - rowsP.length = j.val := by omega
    simp [hsub]
  refine
    { toFun := fun ⟨b, ⟨i, hi⟩, ⟨j, hj⟩⟩ =>
        ⟨b, ⟨embP i, (hembP i).trans hi⟩, ⟨embC j, (hembC j).trans hj⟩⟩
      invFun := fun ⟨b, ⟨k₁, hk₁⟩, ⟨k₂, hk₂⟩⟩ =>
        have hk1_lt : k₁.val < rowsP.length := by
          apply Classical.byContradiction
          intro hge
          have hge' : rowsP.length ≤ k₁.val := Nat.le_of_not_lt hge
          have hltC : k₁.val - rowsP.length < rowsC.length := by
            have hlt : k₁.val < rowsP.length + rowsC.length :=
              Nat.lt_of_lt_of_eq k₁.isLt List.length_append
            omega
          let j : Fin rowsC.length := ⟨k₁.val - rowsP.length, hltC⟩
          have hget : (rowsP ++ rowsC)[k₁] = rowsC[j] := List.getElem_append_right hge'
          exact hI1 j (congrArg Prod.snd (hget.symm.trans hk₁))
        let i : Fin rowsP.length := ⟨k₁.val, hk1_lt⟩
        have hi : rowsP[i] = (b, a) := (List.getElem_append_left hk1_lt).symm.trans hk₁
        have hk2_ge : rowsP.length ≤ k₂.val := by
          apply Classical.byContradiction
          intro hlt
          have hlt' : k₂.val < rowsP.length := Nat.lt_of_not_ge hlt
          let i₂ : Fin rowsP.length := ⟨k₂.val, hlt'⟩
          have hget : (rowsP ++ rowsC)[k₂] = rowsP[i₂] := List.getElem_append_left hlt'
          exact hI2 b i i₂ hi (hget.symm.trans hk₂)
        let j : Fin rowsC.length :=
          ⟨k₂.val - rowsP.length, by
            have hlt : k₂.val < rowsP.length + rowsC.length :=
              Nat.lt_of_lt_of_eq k₂.isLt List.length_append
            omega⟩
        have hj : rowsC[j] = (c, b) := (List.getElem_append_right hk2_ge).symm.trans hk₂
        ⟨b, ⟨i, hi⟩, ⟨j, hj⟩⟩
      left_inv := fun ⟨b, ⟨i, hi⟩, ⟨j, hj⟩⟩ => by
        dsimp only
        have hj' : (rowsP.length + j.val) - rowsP.length = j.val := by omega
        exact congrArg (Sigma.mk b) (Prod.ext (Subtype.ext (Fin.ext rfl)) (Subtype.ext (Fin.ext hj')))
      right_inv := fun ⟨b, ⟨k₁, hk₁⟩, ⟨k₂, hk₂⟩⟩ => by
        dsimp only
        apply congrArg (Sigma.mk b)
        apply Prod.ext
        · exact Subtype.ext (Fin.ext rfl)
        · apply Subtype.ext; apply Fin.ext; dsimp only [embC]
          have hk2_ge : rowsP.length ≤ k₂.val := by
            apply Classical.byContradiction
            intro hlt
            have hlt' : k₂.val < rowsP.length := Nat.lt_of_not_ge hlt
            have hk1_lt : k₁.val < rowsP.length := by
              apply Classical.byContradiction
              intro hge
              have hge' : rowsP.length ≤ k₁.val := Nat.le_of_not_lt hge
              let j0 : Fin rowsC.length :=
                ⟨k₁.val - rowsP.length, by
                  have hlt : k₁.val < rowsP.length + rowsC.length :=
                    Nat.lt_of_lt_of_eq k₁.isLt List.length_append
                  omega⟩
              exact hI1 j0 (congrArg Prod.snd ((List.getElem_append_right hge').symm.trans hk₁))
            let i1 : Fin rowsP.length := ⟨k₁.val, hk1_lt⟩
            let i2 : Fin rowsP.length := ⟨k₂.val, hlt'⟩
            exact hI2 b i1 i2
              ((List.getElem_append_left hk1_lt).symm.trans hk₁)
              ((List.getElem_append_left hlt').symm.trans hk₂)
          omega }

def partUsageP {rowsP rowsC : List (Node × Node)} {a c : Node}
    (w : PartitionedWitness rowsP rowsC a c) (i : Nat) : Nat :=
  if w.2.1.val.val = i then 1 else 0

def partUsageC {rowsP rowsC : List (Node × Node)} {a c : Node}
    (w : PartitionedWitness rowsP rowsC a c) (j : Nat) : Nat :=
  if w.2.2.val.val = j then 1 else 0

def localUsage {rowsP rowsC : List (Node × Node)} {a c : Node}
    (w : Local2Witness rowsP rowsC a c) (k : Nat) : Nat :=
  (if w.2.1.val.val = k then 1 else 0) + (if w.2.2.val.val = k then 1 else 0)

/-- **Explicit Commutation Laws:** `partition_witness_equiv` commutes with
    (1) witness provenance, (2) per-row resource usage, and (3) selection coherence! -/
theorem partition_equiv_commutes (rowsP rowsC : List (Node × Node)) (a c : Node)
    (hI1 : ∀ j : Fin rowsC.length, (rowsC[j]).2 ≠ a)
    (hI2 : ∀ b (i₁ i₂ : Fin rowsP.length), rowsP[i₁] = (b, a) → rowsP[i₂] ≠ (c, b)) :
    let e := partition_witness_equiv rowsP rowsC a c hI1 hI2
    (∀ w, (e.toFun w).2.1.val.val = w.2.1.val.val ∧
          (e.toFun w).2.2.val.val = rowsP.length + w.2.2.val.val) ∧
    (∀ w (i : Fin rowsP.length), localUsage (e.toFun w) i.val = partUsageP w i.val) ∧
    (∀ w (j : Fin rowsC.length), localUsage (e.toFun w) (rowsP.length + j.val) = partUsageC w j.val) ∧
    (∀ w₁ w₂,
      (w₁.2.1.val = w₂.2.1.val ↔ (e.toFun w₁).2.1.val = (e.toFun w₂).2.1.val) ∧
      (w₁.2.2.val = w₂.2.2.val ↔ (e.toFun w₁).2.2.val = (e.toFun w₂).2.2.val)) := by
  intro e
  have hprov : ∀ w, (e.toFun w).2.1.val.val = w.2.1.val.val ∧
      (e.toFun w).2.2.val.val = rowsP.length + w.2.2.val.val := by
    rintro ⟨b, ⟨i, hi⟩, ⟨j, hj⟩⟩; exact ⟨rfl, rfl⟩
  refine ⟨hprov, ?_, ?_, ?_⟩
  · intro w i
    rcases hprov w with ⟨h1, h2⟩
    simp only [localUsage, partUsageP, h1, h2]
    have hne : ¬ (rowsP.length + w.2.2.val.val = i.val) := by have := i.isLt; omega
    simp [hne]
  · intro w j
    rcases hprov w with ⟨h1, h2⟩
    simp only [localUsage, partUsageC, h1, h2]
    have hne : ¬ (w.2.1.val.val = rowsP.length + j.val) := by have := w.2.1.val.isLt; omega
    simp [hne]
  · intro w₁ w₂
    rcases hprov w₁ with ⟨h1a, h1b⟩
    rcases hprov w₂ with ⟨h2a, h2b⟩
    constructor
    · constructor
      · intro h; apply Fin.ext; rw [h1a, h2a, h]
      · intro h; apply Fin.ext; have hv := congrArg Fin.val h; rw [h1a, h2a] at hv; exact hv
    · constructor
      · intro h; apply Fin.ext; rw [h1b, h2b, h]
      · intro h; apply Fin.ext; have hv := congrArg Fin.val h; rw [h1b, h2b] at hv; omega

end Partition

-- ============================================================================
-- 5. FINITE `Step` INTERNALIZATION OF COHERENCE & RESOURCE BUDGETS
-- ============================================================================

section Internalization
variable [Core]

private theorem pairOf_inj {a₁ b₁ a₂ b₂ : Node} (h : pairOf a₁ b₁ = pairOf a₂ b₂) :
    a₁ = a₂ ∧ b₁ = b₂ := by
  have h01 : index 0 ≠ index 1 := zero_ne_one
  have ha : Has (pairOf a₂ b₂) a₁ (index 0) := h ▸ (has_pairOf a₁ b₁ (index 0) a₁).mpr (.inl ⟨rfl, rfl⟩)
  have hb : Has (pairOf a₂ b₂) b₁ (index 1) := h ▸ (has_pairOf a₁ b₁ (index 1) b₁).mpr (.inr ⟨rfl, rfl⟩)
  rcases (has_pairOf a₂ b₂ (index 0) a₁).mp ha with ⟨ha', _⟩ | ⟨_, hbad⟩
  · rcases (has_pairOf a₂ b₂ (index 1) b₁).mp hb with ⟨_, hbad⟩ | ⟨hb', _⟩
    · exact False.elim (h01 hbad.symm)
    · exact ⟨ha', hb'⟩
  · exact False.elim (h01 hbad)

/-- Ordinary pure `Fos.Core.Node` workspace checking selection coherence on `Fin m`:
    `{(one, pairOf (index i) (index i)) | i < m}`. -/
def diagCheckEnv (m : Nat) : Node :=
  ofRows ((List.range m).map fun i => (one, pairOf (index i) (index i)))

/-- **Finite Selection Coherence Internalized in `Fos.Core`:**
    For any `i₁ < m`, `Has (diagCheckEnv m) one (pairOf (index i₁) (index i₂))` **IFF `i₁ = i₂`**
    (yielding `Step.hit` iff `i₁ = i₂`). -/
theorem has_diagCheckEnv_iff (m i₁ i₂ : Nat) (h1 : i₁ < m) :
    Has (diagCheckEnv m) one (pairOf (index i₁) (index i₂)) ↔ i₁ = i₂ := by
  simp only [diagCheckEnv, has_ofRows, List.mem_map, List.mem_range, Prod.mk.injEq]
  constructor
  · rintro ⟨i, _, _, hp⟩
    obtain ⟨ha, hb⟩ := pairOf_inj hp
    exact (index_injective ha).symm.trans (index_injective hb)
  · rintro rfl
    exact ⟨i₁, h1, trivial, rfl⟩

/-- Ordinary pure `Fos.Core.Node` workspace enforcing a finite resource budget `cap`:
    `{(index k, index (k + 1)) | k < cap}`. -/
def budgetEnv (cap : Nat) : Node :=
  ofRows ((List.range cap).map fun k => (index k, index (k + 1)))

/-- **Finite Resource Budget Internalized in `Fos.Core.Reach`:**
    1. Any `n ≤ cap` consumptions succeed via `Reach (budgetEnv cap) (index cap) (index (cap - n))`.
    2. Once budget reaches `index 0`, NO `Has (budgetEnv cap) out (index 0)` exists (strictly exhausted). -/
theorem budgetEnv_sound_and_exhausted (cap : Nat) :
    (∀ n, n ≤ cap → Nonempty (Reach (budgetEnv cap) (index cap) (index (cap - n)))) ∧
    (∀ out, ¬ Has (budgetEnv cap) out (index 0)) := by
  constructor
  · intro n hn
    induction n with
    | zero => exact ⟨Reach.refl (index cap)⟩
    | succ n ih =>
      obtain ⟨r⟩ := ih (by omega)
      have hlt : cap - (n + 1) < cap := by omega
      have hhas : Has (budgetEnv cap) (index (cap - (n + 1))) (index (cap - (n + 1) + 1)) := by
        simp only [budgetEnv, has_ofRows, List.mem_map, List.mem_range]
        exact ⟨cap - (n + 1), hlt, rfl⟩
      have heq : cap - (n + 1) + 1 = cap - n := by omega
      rw [heq] at hhas
      exact ⟨r.trans (Reach.single (Step.hit hhas))⟩
  · intro out h
    simp only [budgetEnv, has_ofRows, List.mem_map, List.mem_range, Prod.mk.injEq] at h
    rcases h with ⟨k, _, _, h0⟩
    exact Nat.succ_ne_zero k (index_injective h0)

end Internalization

end Fos.Core.Semantics
