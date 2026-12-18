import FosKernel

namespace Fos.Core.Parallel
variable [Core]

def indexedRecord (encode : α → Node) (xs : List α) : Node :=
  ofRows (xs.zipIdx.map fun (x, i) => (encode x, index i))

abbrev listRecord (xs : List Node) := indexedRecord id xs

theorem indexedRecord_nil (encode : α → Node) : indexedRecord encode [] = empty := by
  apply Core.ext
  intro l r
  change Has (ofRows []) l r ↔ Has empty l r
  simp [has_ofRows, has_zero]

theorem indexedRecord_cons (encode : α → Node) (head : α) (tail : List α) :
    RecordCons (encode head) (indexedRecord encode tail) (indexedRecord encode (head :: tail)) := by
  intro v k
  simp only [indexedRecord, List.zipIdx_cons, List.zipIdx_succ (i := 0), List.map_cons,
    List.map_map, has_ofRows, List.mem_cons, List.mem_map, Prod.mk.injEq]
  constructor
  · rintro (head | ⟨⟨byte,i⟩, member, eq⟩)
    · exact .inl head
    · cases eq
      exact .inr ⟨index i, ⟨(byte,i), member,rfl,rfl⟩,rfl⟩
  · rintro (head | ⟨key, ⟨⟨byte,i⟩, member, rfl, rfl⟩, rfl⟩)
    · exact .inl head
    · exact .inr ⟨(byte,i),member,rfl⟩

open Query

def foldRequest (combine seed items : Node) := query (pairOf combine seed) items

inductive Fold (scope combine seed : Node) : Node → Node → Prop where
  | nil : Fold scope combine seed empty seed
  | cons : RecordCons head tail items →
      Has scope partialResult (foldRequest combine seed tail) →
      Fold scope combine seed tail partialResult →
      Answers (query combine (pairOf head partialResult)) result →
      Fold scope combine seed items result

theorem fold_list (xs : List Node) (combine seed scope : Node) (f : Node → Node → Node)
    (steps : ∀ pre h t, xs = pre ++ h :: t →
      let acc := t.foldr f seed
      Has scope acc (foldRequest combine seed (listRecord t)) ∧
        Answers (query combine (pairOf h acc)) (f h acc)) :
    Fold scope combine seed (listRecord xs) (xs.foldr f seed) := by
  induction xs with
  | nil => rw [listRecord, indexedRecord_nil]; exact .nil
  | cons h t ih =>
    obtain ⟨reply, applied⟩ := steps [] h t rfl
    apply Fold.cons (indexedRecord_cons id h t) reply _ applied
    exact ih fun pre x rest eq => steps (h :: pre) x rest (congrArg (h :: ·) eq)

theorem fold_pair (a b seed combine inner result : Node)
    (right : Has combine inner (pairOf b seed)) (left : Has combine result (pairOf a inner)) :
    let tail := listRecord [b]
    let scope := ofRows [(seed, foldRequest combine seed empty), (inner, foldRequest combine seed tail)]
    Fold scope combine seed (pairOf a b) result := by
  dsimp only
  have last := indexedRecord_cons id b []
  rw [indexedRecord_nil] at last
  exact .cons (indexedRecord_cons id a [b]) ((has_ofRows ..).2 (.tail _ (.head _)))
    (.cons last ((has_ofRows ..).2 (.head _)) .nil (answer_step (.hit right)))
    (answer_step (.hit left))

end Fos.Core.Parallel
