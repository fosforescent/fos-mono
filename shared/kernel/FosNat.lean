import FosKernel

namespace Fos.Core.Parallel
variable [Core]

def numeral (n : Nat) : Node :=
  let occupied := (List.range (n.log2 + 1)).filter n.testBit
  ofRows (occupied.map fun k => (unitNode, index k))

theorem numeral_zero : numeral 0 = empty := by
  apply Core.ext
  intro l r
  change Has (ofRows []) l r ↔ Has empty l r
  simp [has_ofRows, has_zero]

theorem numeral_one : numeral 1 = singleRow unitNode empty := rfl
example : numeral 2 = singleRow unitNode (index 1) := rfl
example : numeral 3 = ofRows [(unitNode, index 0), (unitNode, index 1)] := rfl
example : numeral 4 = singleRow unitNode (index 2) := rfl

theorem numeral_field (n k : Nat) (v : Node) :
    Has (numeral n) v (index k) ↔ v = unitNode ∧ n.testBit k = true := by
  simp only [numeral, has_ofRows, List.mem_map, List.mem_filter, List.mem_range, Prod.mk.injEq]
  constructor
  · rintro ⟨i, ⟨_, bit⟩, eq, key⟩
    cases index_injective key
    exact ⟨eq.symm, bit⟩
  · rintro ⟨rfl, bit⟩
    refine ⟨k, ⟨?_, bit⟩, rfl, rfl⟩
    apply Classical.byContradiction
    intro high
    have nonzero : n ≠ 0 := by intro eq; simp [eq] at bit
    have lt := (Nat.log2_lt nonzero).mp (by omega : n.log2 < k)
    simp [Nat.testBit_lt_two_pow lt] at bit

theorem numeral_injective {m n : Nat} (h : numeral m = numeral n) : m = n := by
  apply Nat.eq_of_testBit_eq
  intro k
  have same := (numeral_field m k unitNode).symm.trans
    ((h ▸ Iff.rfl : Has (numeral m) unitNode (index k) ↔ Has (numeral n) unitNode (index k)).trans
      (numeral_field n k unitNode))
  simpa using same

omit [Core] in
private theorem increment_bit (bits k : Nat) :
    (bits+1).testBit k = true ↔
      ((bits.testBit k = true) ↔ ¬ ∀ j < k, bits.testBit j = true) := by
  induction k generalizing bits with
  | zero => simp [Nat.testBit_zero]; omega
  | succ k ih =>
    have lower : (∀ j < k+1, bits.testBit j = true) ↔
        bits % 2 = 1 ∧ ∀ j < k, (bits/2).testBit j = true := by
      constructor
      · intro h
        exact ⟨Nat.mod_two_eq_one_iff_testBit_zero.mpr (h 0 (by omega)),
          fun j hj => (Nat.testBit_succ bits j) ▸ h (j+1) (by omega)⟩
      · rintro ⟨low, rest⟩ (_ | j) bound
        · exact Nat.mod_two_eq_one_iff_testBit_zero.mp low
        · exact (Nat.testBit_succ bits j).trans (rest j (by omega))
    rw [lower, Nat.testBit_succ, Nat.testBit_succ]
    by_cases low : bits % 2 = 1
    · simpa [low, show (bits+1)/2 = bits/2+1 by omega] using ih (bits/2)
    · simp [low, show (bits+1)/2 = bits/2 by omega]

theorem successor_field (n k : Nat) :
    Has (numeral (n+1)) unitNode (index k) ↔
      (Has (numeral n) unitNode (index k) ↔ ¬ ∀ j < k, Has (numeral n) unitNode (index j)) := by
  simpa only [numeral_field, true_and, eq_self] using increment_bit n k

end Fos.Core.Parallel

namespace Fos.Core.Parallel.NatProof
open Query
variable [Core]

def zeroTerm : Node := singleRow (index 0) unitNode
def succTerm (p : Node) : Node := singleRow (index 1) p

def layer (cap : Node) : Node := ofRows [(index 0, unitNode), (index 1, cap)]

theorem layer_row (cap tag premise : Node) : Has (layer cap) tag premise ↔
    (tag = index 0 ∧ premise = unitNode) ∨ (tag = index 1 ∧ premise = cap) := by
  simp [layer, has_ofRows, Prod.ext_iff]

def demand (cap p : Node) := query cap p

def Opens (scope cap : Node) := Has scope (layer cap) cap

theorem opens_one_layer (h : Opens scope cap) :
    Answers (query scope cap) (layer cap) := answer_step (.hit h)

def Premise (body term request : Node) : Prop :=
  ∃ tag arg requirement, term = singleRow tag arg ∧ Has body tag requirement ∧
    request = query requirement arg

theorem zero_premise (cap : Node) : Premise (layer cap) zeroTerm (query unitNode unitNode) :=
  ⟨_,_,_,rfl,(layer_row ..).mpr (.inl ⟨rfl,rfl⟩),rfl⟩

theorem successor_premise : Premise (layer cap) (succTerm p) request ↔ request = demand cap p := by
  constructor
  · rintro ⟨tag,arg,req,term,row,rfl⟩
    obtain ⟨rfl,rfl⟩ := singleRow_inj term
    rcases (layer_row ..).mp row with ⟨bad,_⟩ | ⟨_,rfl⟩
    · exact (zero_ne_one bad.symm).elim
    · rfl
  · rintro rfl
    exact ⟨_,_,_,rfl,(layer_row ..).mpr (.inr ⟨rfl,rfl⟩),rfl⟩

inductive Checks (scope cap : Node) : Node → Nat → Option Node → Prop where
  | zero : Premise (layer cap) zeroTerm (query unitNode unitNode) → Checks scope cap zeroTerm 0 none
  | blocked : Premise (layer cap) (succTerm p) request → ¬ Opens scope cap →
      Checks scope cap (succTerm p) 0 (some request)
  | succ : Premise (layer cap) (succTerm p) (demand cap p) → Opens scope cap →
      Checks scope cap p n remaining → Checks scope cap (succTerm p) (n+1) remaining

theorem missing_handler (absent : ¬ Opens scope cap) :
    Checks scope cap (succTerm p) 0 (some (demand cap p)) :=
  .blocked (successor_premise.mpr rfl) absent

def witness : Nat → Node
  | 0 => zeroTerm
  | n+1 => succTerm (witness n)

theorem checks_numeral (handler : Opens scope cap) (n : Nat) :
    Checks scope cap (witness n) n none := by
  induction n with
  | zero => exact .zero (zero_premise _)
  | succ n ih => exact .succ (successor_premise.mpr rfl) handler ih

theorem completed_iff {scope cap term : Node} {n : Nat} :
    Checks scope cap term n none ↔ term = witness n ∧ (n = 0 ∨ Opens scope cap) := by
  constructor
  · intro h
    generalize eq : (none : Option Node) = remaining at h
    induction h with
    | zero => exact ⟨rfl, .inl rfl⟩
    | blocked => cases eq
    | succ _ handler _ ih => exact ⟨congrArg succTerm (ih eq).1, .inr handler⟩
  · rintro ⟨rfl, rfl | handler⟩
    · exact .zero (zero_premise _)
    · exact checks_numeral handler n

theorem cycle_cannot_close {x : Node} (cycle : x = succTerm x) (scope cap : Node) (n : Nat) :
    ¬ Checks scope cap x n none := by
  intro h
  have distinct (k : Nat) : x ≠ witness k := by
    induction k with
    | zero => exact fun eq => zero_ne_one (singleRow_inj (eq.symm.trans cycle)).1
    | succ k ih => exact fun eq => ih (singleRow_inj (cycle.symm.trans eq)).2
  exact distinct n (completed_iff.mp h).1

def Proves (scope cap certificate value : Node) : Prop :=
  ∃ n, Checks scope cap certificate n none ∧ value = numeral n

theorem proves_numeral (handler : Opens scope cap) (n : Nat) :
    Proves scope cap (witness n) (numeral n) := ⟨n, checks_numeral handler n, rfl⟩

theorem one_with_handler (cap : Node) :
    Proves (singleRow (layer cap) cap) cap (succTerm zeroTerm) (numeral 1) :=
  proves_numeral ((has_singleRow ..).mpr ⟨rfl,rfl⟩) 1

theorem one_without_handler (cap : Node) :
    Checks empty cap (succTerm zeroTerm) 0 (some (demand cap zeroTerm)) :=
  missing_handler (has_zero _ _)

end Fos.Core.Parallel.NatProof
