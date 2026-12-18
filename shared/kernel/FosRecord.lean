import FosKernel

namespace Fos.Core.Parallel.RecordLookup
open Certificate Query
variable [Core]

def request (fields context key : Node) := query (pairOf fields context) key
def missing (err fields context key : Node) := pairOf err (request fields context key)

def Removes (ctx link rest : Node) : Prop :=
  ∀ l r, Has rest l r ↔ Has ctx l r ∧ (l,r) ≠ (unitNode,link)

def Forward (ctx key rest target : Node) : Prop :=
  ∃ link, Has ctx unitNode link ∧ Has link target key ∧ Removes ctx link rest

theorem consumed (remove : Removes ctx link rest) : ¬ Has rest unitNode link :=
  fun h => ((remove ..).mp h).2 rfl

theorem single_link (x y : Node) :
    Forward (singleRow unitNode (directions x y)) x empty y := by
  refine ⟨_,(has_singleRow ..).mpr ⟨rfl,rfl⟩,forward_row x y,?_⟩
  intro l r
  simp [has_zero, has_singleRow, Prod.ext_iff]

def NoMatch (fields ctx key : Node) : Prop :=
  (∀ v, ¬ Has fields v key) ∧ ∀ link, Has ctx unitNode link → ∀ dst, ¬ Has link dst key

inductive Result (err closed : Node) : Node → Node → Prop where
  | value : Has fields v key → Result err closed (request fields ctx key) v
  | forward : Forward ctx key rest dst → Result err closed (request fields rest dst) v →
      Result err closed (request fields ctx key) v
  | missing : Has closed unitNode (request fields ctx key) → NoMatch fields ctx key →
      Result err closed (request fields ctx key) (missing err fields ctx key)

theorem resume (hop : Forward ctx key rest dst) :
    Result err closed (request fields rest dst) v → Result err closed (request fields ctx key) v :=
  Result.forward hop

theorem forwarded_value (row : Has fields v y) (x : Node) :
    Result err closed (request fields (singleRow unitNode (directions x y)) x) v :=
  resume (single_link x y) (.value row)

private theorem request_parts {f c k g d j : Node} (eq : request f c k = request g d j) :
    f = g ∧ c = d ∧ k = j := by
  obtain ⟨pair, key⟩ := singleRow_inj eq
  have distinct : index 0 ≠ index 1 := zero_ne_one
  have first : Has (pairOf g d) f (index 0) := pair ▸ (has_pairOf ..).mpr (.inl ⟨rfl,rfl⟩)
  have second : Has (pairOf g d) c (index 1) := pair ▸ (has_pairOf ..).mpr (.inr ⟨rfl,rfl⟩)
  simp [has_pairOf, distinct, Ne.symm distinct] at first second
  exact ⟨first, second, key⟩

private theorem open_cases (proof : Result err empty (request f ctx k) v) :
    Has f v k ∨ ∃ rest dst, Forward ctx k rest dst ∧ Result err empty (request f rest dst) v := by
  generalize eq : request f ctx k = q at proof
  cases proof with
  | value row =>
    obtain ⟨rfl,rfl,rfl⟩ := request_parts eq
    exact .inl row
  | forward hop tail =>
    obtain ⟨rfl,rfl,rfl⟩ := request_parts eq
    exact .inr ⟨_,_,hop,tail⟩
  | missing done _ => exact (has_zero _ _ done).elim

theorem open_alias_values (f x y v err : Node) :
    Result err empty (request f (singleRow unitNode (directions x y)) x) v ↔
      Has f v x ∨ Has f v y := by
  constructor
  · intro proof
    rcases open_cases proof with row | ⟨rest,dst,⟨link,member,dir,removed⟩,tail⟩
    · exact .inl row
    obtain ⟨_,rfl⟩ := (has_singleRow ..).mp member
    have noRows (l r : Node) : ¬ Has rest l r := by
      intro row
      obtain ⟨old,ne⟩ := (removed ..).mp row
      obtain ⟨rfl,rfl⟩ := (has_singleRow ..).mp old
      exact ne rfl
    rcases open_cases tail with row | ⟨_,_,⟨_,entry,_⟩,_⟩
    · simp [directions, has_ofRows, Prod.ext_iff] at dir
      grind
    · exact (noRows _ _ entry).elim
  · rintro (row | row)
    · exact .value row
    · exact forwarded_value row x

theorem open_alias_symmetric (f x y v err : Node) :
    let ctx := singleRow unitNode (directions x y)
    Result err empty (request f ctx x) v ↔ Result err empty (request f ctx y) v := by
  dsimp only
  rw [open_alias_values, directions_symm x y, open_alias_values, or_comm]

theorem direct_graph_of_function (f : Node) :
    (∀ k, ∃ v, Has f v k ∧ ∀ w, Has f w k → w = v) ↔
    ∃ eval : Node → Node, ∀ k v, Has f v k ↔ v = eval k := by
  constructor
  · intro total
    refine ⟨fun k => Classical.choose (total k), fun k v => ?_⟩
    obtain ⟨hit, unique⟩ := Classical.choose_spec (total k)
    exact ⟨unique v, fun eq => eq ▸ hit⟩
  · rintro ⟨eval, graph⟩ k
    exact ⟨eval k, (graph ..).mpr rfl, fun w row => (graph k w).mp row⟩

theorem identity_answer_without_field :
    Answers (query identityNode unitNode) unitNode ∧ ¬ Has identityNode unitNode unitNode :=
  ⟨identity_root _, fun h => zero_ne_one ((has_singleRow ..).mp h).1.symm⟩

theorem closed_miss (done : Has closed unitNode (request empty empty y)) :
    Result err closed (request empty (singleRow unitNode (directions x y)) x) (missing err empty empty y) :=
  resume (single_link x y) (.missing done ⟨fun v => has_zero v _,fun _ h => (has_zero _ _ h).elim⟩)

theorem two_links (distinct : directions x y ≠ directions y z)
    (later : Result err closed (request fields empty z) v) :
    let ctx := ofRows [(unitNode, directions x y), (unitNode, directions y z)]
    Result err closed (request fields ctx x) v := by
  apply resume (rest := singleRow unitNode (directions y z)) (dst := y)
  · refine ⟨directions x y, (has_ofRows ..).mpr (.head _), forward_row x y, ?_⟩
    intro l r
    simp [has_ofRows, has_singleRow, Prod.ext_iff]
    grind
  · exact resume (single_link y z) later

end Fos.Core.Parallel.RecordLookup

namespace Fos.ObservationModel.RecordLookup
open Core Core.Parallel Core.Parallel.Query Core.Parallel.RecordLookup
noncomputable section
local instance : Core := model

def withoutLink (ctx link : NodeClass) := filterMapRows (fun l r => by
  classical
  exact if (l,r) = (unitNode,link) then none else some (l,r)) ctx

theorem withoutLink_spec (ctx link : NodeClass) : Removes ctx link (withoutLink ctx link) := by
  classical
  intro l r
  rw [withoutLink, has_filterMapRows]
  constructor
  · rintro ⟨a,b,row,h⟩
    split at h
    · cases h
    · cases h; exact ⟨row,by assumption⟩
  · rintro ⟨row,ne⟩
    exact ⟨_,_,row,by simp [ne]⟩

private def wrapTargets (fields rest link : NodeClass) :=
  filterMapRows (fun target _ => some (request fields rest target, target)) link

def continuations (fields ctx : NodeClass) := filterMapRows (fun marker link => by
  classical
  exact if marker = unitNode then some (wrapTargets fields (withoutLink ctx link) link,link)
    else none) ctx

theorem forward_step (fields : NodeClass) (hop : Forward ctx key rest target) :
    Nonempty (Step (continuations fields ctx) key (request fields rest target)) := by
  classical
  obtain ⟨link, entry, direction, removed⟩ := hop
  have eq : rest = withoutLink ctx link := Core.ext fun l r =>
    (removed l r).trans ((withoutLink_spec ctx link l r).symm)
  subst rest
  apply Nonempty.intro
  apply Step.chain (head := wrapTargets fields (withoutLink ctx link) link) (proj := link)
  · exact (has_filterMapRows ..).mpr ⟨_,_,entry,by simp⟩
  · exact .hit direction
  · exact .hit ((has_filterMapRows ..).mpr ⟨_,_,direction,rfl⟩)

def handler (fields ctx : NodeClass) :=
  insertRow (continuations fields ctx) fields identityNode

private def lift_continuation {fields ctx a b : NodeClass}
    (s : Step (continuations fields ctx) a b) : Step (handler fields ctx) a b :=
  step_mono (fun l r row => (insertRow_spec _ _ _ l r).mpr (.inl row)) s

def rewriteAt (fields ctx key : NodeClass) :=
  singleRow (handler fields ctx) (singleRow key (request fields ctx key))

private def at_request (s : Step (handler fields ctx) key next) :
    Step (rewriteAt fields ctx key) (request fields ctx key) next :=
  cut_step (.hit ((has_singleRow ..).mpr ⟨rfl,rfl⟩)) s

theorem forward_request (hop : Forward ctx key rest target) (fields : NodeClass) :
    Nonempty (Step (rewriteAt fields ctx key) (request fields ctx key) (request fields rest target)) := by
  obtain ⟨s⟩ := forward_step fields hop
  exact ⟨at_request (lift_continuation s)⟩

theorem value_request (row : Has fields value key) (ctx : NodeClass) :
    Nonempty (Step (rewriteAt fields ctx key) (request fields ctx key) value) := by
  exact ⟨at_request (.chain ((insertRow_spec ..).mpr (.inr ⟨rfl,rfl⟩)) (step_id _) (.hit row))⟩

def closedRewrites (err closed fields ctx key : NodeClass) := by
  classical
  let here := request fields ctx key
  exact if Has closed unitNode here ∧ NoMatch fields ctx key then
    insertRow (rewriteAt fields ctx key) (missing err fields ctx key) here
  else rewriteAt fields ctx key

theorem missing_request (done : Has closed unitNode (request fields ctx key))
    (absent : NoMatch fields ctx key) (err : NodeClass) :
    Nonempty (Step (closedRewrites err closed fields ctx key)
      (request fields ctx key) (missing err fields ctx key)) := by
  simp only [closedRewrites, done, absent, and_self, ↓reduceIte]
  exact ⟨.hit ((insertRow_spec ..).mpr (.inr ⟨rfl,rfl⟩))⟩

theorem first_hop (fields x y : NodeClass) :
    let ctx := singleRow unitNode (Certificate.directions x y)
    Answers (query (rewriteAt fields ctx x) (request fields ctx x)) (request fields empty y) := by
  obtain ⟨s⟩ := forward_request (single_link x y) fields
  exact answer_step s

end
end Fos.ObservationModel.RecordLookup
