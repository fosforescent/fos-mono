namespace Fos

structure Coalgebra where
  State  : Type
  unfold : State → State → State → Prop

class Core extends Coalgebra where
  zero       : State
  ofRows     : List (State × State) → State
  ext        : ∀ {a b : State}, (∀ l r, unfold a l r ↔ unfold b l r) → a = b
  has_zero   : ∀ l r, ¬ unfold zero l r
  has_ofRows : ∀ rows l r, unfold (ofRows rows) l r ↔ (l, r) ∈ rows

namespace Core

abbrev Node [c : Core] := c.State
abbrev Has [c : Core] := c.unfold

def singleRow [Core] (l r : Node) : Node := ofRows [(l, r)]
abbrev empty [Core] : Node := zero
def identityNode [Core] : Node := singleRow empty empty
abbrev unitNode [Core] : Node := identityNode
abbrev one [Core] : Node := identityNode
def SubNode [Core] (A B : Node) : Prop := ∀ l r, Has A l r → Has B l r

theorem has_singleRow [Core] (l r l' r' : Node) : Has (singleRow l r) l' r' ↔ l' = l ∧ r' = r := by
  simp [singleRow, has_ofRows]

theorem singleRow_inj [Core] {a b c d : Node} (h : singleRow a b = singleRow c d) : a = c ∧ b = d := by
  have h1 : Has (singleRow a b) a b := (has_singleRow a b a b).2 ⟨rfl, rfl⟩
  rw [h] at h1
  exact (has_singleRow c d a b).1 h1

@[simp] theorem singleRow_eq [Core] {a b c d : Node} :
    singleRow a b = singleRow c d ↔ a = c ∧ b = d :=
  ⟨singleRow_inj, fun ⟨rfl,rfl⟩ => rfl⟩

theorem singleRow_ne_zero [Core] (l r : Node) : singleRow l r ≠ zero := by
  intro h
  have h1 : Has (singleRow l r) l r := (has_singleRow l r l r).2 ⟨rfl, rfl⟩
  rw [h] at h1
  exact has_zero l r h1

theorem zero_ne_one [Core] : (zero : Node) ≠ one := (singleRow_ne_zero zero zero).symm

def Replaces [Core] (before l r after l' r' : Node) : Prop :=
  Has before l r ∧ ∀ a b, Has after a b ↔
    (Has before a b ∧ (a,b) ≠ (l,r)) ∨ (a,b) = (l',r')

theorem replaces_single [Core] (l r l' r' : Node) :
    Replaces (singleRow l r) l r (singleRow l' r') l' r' := by
  refine ⟨(has_singleRow ..).2 ⟨rfl,rfl⟩, ?_⟩
  intro a b
  simp [has_singleRow, Prod.ext_iff] <;> grind

inductive Step [Core] : Node → Node → Node → Type where
  | hit   {L x out} : Has L out x → Step L x out
  | id    {L x}     : Has L zero zero → Step L x x
  | chain {L head proj x v out} :
      Has L head proj → Step proj x v → Step head v out → Step L x out
  | rowLeft  : Step L l l' → Replaces body l r result l' r → Step L body result
  | rowRight : Step L r r' → Replaces body l r result l r' → Step L body result

def Step.left [Core] {scope l r l' : Node} (s : Step scope l l') : Step scope (singleRow l r) (singleRow l' r) :=
  .rowLeft s (replaces_single ..)

def Step.right [Core] {scope l r r' : Node} (s : Step scope r r') : Step scope (singleRow l r) (singleRow l r') :=
  .rowRight s (replaces_single ..)

def cut_step [Core] {k p x witness out : Node}
    (produce : Step p x witness) (consume : Step k witness out) :
    Step (singleRow k p) x out :=
  .chain ((has_singleRow ..).2 ⟨rfl, rfl⟩) produce consume

inductive Reach [Core] (L : Node) : Node → Node → Type where
  | refl (a : Node) : Reach L a a
  | step {a b c : Node} : Step L a b → Reach L b c → Reach L a c

def Reach.single [Core] {L a b : Node} (s : Step L a b) : Reach L a b :=
  .step s (.refl b)

def Reach.trans [Core] {L a b c : Node} :
    Reach L a b → Reach L b c → Reach L a c
  | .refl _, h2 => h2
  | .step s r, h2 => .step s (r.trans h2)

def step_id [Core] (x : Node) : Step one x x :=
  .id ((has_singleRow zero zero zero zero).2 ⟨rfl, rfl⟩)

def step_mono [Core]
    {L₁ L₂ x o : Node} (hsub : SubNode L₁ L₂) :
    Step L₁ x o → Step L₂ x o
  | .hit h          => .hit (hsub _ _ h)
  | .id h           => .id (hsub _ _ h)
  | .chain h s1 s2  => .chain (hsub _ _ h)
      (step_mono (fun _ _ hr => hr) s1)
      (step_mono (fun _ _ hr => hr) s2)
  | .rowLeft s h    => .rowLeft (step_mono hsub s) h
  | .rowRight s h   => .rowRight (step_mono hsub s) h

def reach_mono [Core]
    {L₁ L₂ a b : Node} (hsub : SubNode L₁ L₂) :
    Reach L₁ a b → Reach L₂ a b
  | .refl a => .refl a
  | .step s r => .step (step_mono hsub s) (reach_mono hsub r)

def IsBisim (C : Coalgebra) (R : C.State → C.State → Prop) : Prop :=
  ∀ a b, R a b →
    (∀ l r, C.unfold a l r → ∃ l' r', C.unfold b l' r' ∧ R l l' ∧ R r r') ∧
    (∀ l' r', C.unfold b l' r' → ∃ l r, C.unfold a l r ∧ R l l' ∧ R r r')

def Bisim (C : Coalgebra) (a b : C.State) : Prop :=
  ∃ R, IsBisim C R ∧ R a b

theorem bisim_refl (C : Coalgebra) (a : C.State) : Bisim C a a :=
  ⟨Eq, fun _ _ h => by subst h; exact ⟨fun l r hl => ⟨l, r, hl, rfl, rfl⟩, fun l r hl => ⟨l, r, hl, rfl, rfl⟩⟩, rfl⟩

theorem bisim_symm {C : Coalgebra} {a b : C.State} (h : Bisim C a b) : Bisim C b a := by
  rcases h with ⟨R, hR, hab⟩
  exact ⟨fun x y => R y x, fun x y hxy => ⟨(hR y x hxy).2, (hR y x hxy).1⟩, hab⟩

theorem bisim_trans {C : Coalgebra} {a b c : C.State} (h1 : Bisim C a b) (h2 : Bisim C b c) :
    Bisim C a c := by
  rcases h1 with ⟨R1, hR1, hab⟩
  rcases h2 with ⟨R2, hR2, hbc⟩
  refine ⟨fun x z => ∃ y, R1 x y ∧ R2 y z, fun x z ⟨y, hxy, hyz⟩ => ⟨?_, ?_⟩, ⟨b, hab, hbc⟩⟩
  · intro l r hl
    obtain ⟨l', r', hl', hll', hrr'⟩ := (hR1 x y hxy).1 l r hl
    obtain ⟨l'', r'', hl'', hl'l'', hr'r''⟩ := (hR2 y z hyz).1 l' r' hl'
    exact ⟨l'', r'', hl'', ⟨l', hll', hl'l''⟩, ⟨r', hrr', hr'r''⟩⟩
  · intro l'' r'' hl''
    obtain ⟨l', r', hl', hl'l'', hr'r''⟩ := (hR2 y z hyz).2 l'' r'' hl''
    obtain ⟨l, r, hl, hll', hrr'⟩ := (hR1 x y hxy).2 l' r' hl'
    exact ⟨l, r, hl, ⟨l', hll', hl'l''⟩, ⟨r', hrr', hr'r''⟩⟩

private theorem emptyStep [Core] {left i o : Node} (h : Step left i o) : left = zero → False := by
  induction h with
  | hit h | id h | chain h _ _ _ _ => intro eq; subst_vars; exact has_zero _ _ h
  | rowLeft _ _ ih | rowRight _ _ ih => exact ih

end Core

end Fos

namespace Fos.Core.Parallel
variable [Core]

def index : Nat → Node
  | 0 => zero
  | n+1 => singleRow zero (index n)

theorem index_injective {m n : Nat} (h : index m = index n) : m = n := by
  induction m generalizing n with
  | zero =>
    cases n with
    | zero => rfl
    | succ n => exact ((singleRow_ne_zero _ _) h.symm).elim
  | succ m ih =>
    cases n with
    | zero => exact ((singleRow_ne_zero _ _) h).elim
    | succ n => exact congrArg Nat.succ (ih (singleRow_inj h).2)

def RecordCons (head tail result : Node) : Prop :=
  ∀ value slot, Has result value slot ↔
    (value = head ∧ slot = index 0) ∨
    ∃ key, Has tail value key ∧ slot = singleRow empty key

theorem RecordCons.unique (a : RecordCons h t x) (b : RecordCons h t y) : x = y :=
  Core.ext fun v k => (a v k).trans (b v k).symm

def pairOf (first second : Node) : Node := ofRows [(first, index 0), (second, index 1)]

theorem has_pairOf (a b slot v : Node) : Has (pairOf a b) v slot ↔
    (v = a ∧ slot = index 0) ∨ (v = b ∧ slot = index 1) := by
  simp [pairOf, has_ofRows, Prod.ext_iff]

end Fos.Core.Parallel

namespace Fos.Core.Certificate
variable [Core]

inductive Path (C : Node) : Node → Node → Node → Type where
  | done : Path C a a zero
  | next : Step C a m → Path C m b tail → Path C a b (singleRow m tail)

def Path.reach : Path C a b p → Reach C a b
  | .done => .refl _
  | .next step tail => .step step tail.reach

def encode : Reach C a b → Node
  | .refl _ => zero
  | .step (b := m) _ tail => singleRow m (encode tail)

def replay (h : Reach C a b) : Path C a b (encode h) :=
  match h with
  | .refl _ => .done
  | .step step tail => .next step (replay tail)

def directions (a b : Node) := ofRows [(b,a),(a,b)]

private def covers (C submitted : Node) (goal : Node → Node → Prop) : Prop :=
  ∃ paths, submitted = singleRow C paths ∧
    ∀ out inp, goal out inp → ∃ p,
      Has paths (singleRow out inp) p ∧ Nonempty (Path C inp out p)

def Discharges (C premise submitted : Node) : Prop := covers C submitted (Has premise)

theorem Discharges.route (h : Discharges C premise packet) (row : Has premise out inp) :
    Nonempty (Reach C inp out) := by
  obtain ⟨_, _, entries⟩ := h
  obtain ⟨_, _, ⟨path⟩⟩ := entries out inp row
  exact ⟨path.reach⟩

theorem forward_row (a b : Node) : Has (directions a b) b a := (has_ofRows ..).2 (.head _)
theorem reverse_row (a b : Node) : Has (directions a b) a b := (has_ofRows ..).2 (.tail _ (.head _))

def submit (forward : Reach C a b) (reverse : Reach C b a) : Node :=
  singleRow C (ofRows [(singleRow b a, encode forward), (singleRow a b, encode reverse)])

theorem verifySubmission (forward : Reach C a b) (reverse : Reach C b a) :
    Discharges C (directions a b) (submit forward reverse) := by
  refine ⟨_, rfl, ?_⟩
  intro out inp row
  have alternatives := (has_ofRows _ _ _).mp row
  simp only [List.mem_cons, List.not_mem_nil, or_false] at alternatives
  rcases alternatives with eq | eq <;> cases eq
  · exact ⟨_, (has_ofRows ..).2 (.head _), ⟨replay forward⟩⟩
  · exact ⟨_, (has_ofRows ..).2 (.tail _ (.head _)), ⟨replay reverse⟩⟩

theorem mutualReach_iff : (∃ s, Discharges C (directions a b) s) ↔
    Nonempty (Reach C a b) ∧ Nonempty (Reach C b a) := by
  constructor
  · rintro ⟨_, h⟩
    exact ⟨h.route (forward_row a b), h.route (reverse_row a b)⟩
  · rintro ⟨⟨f⟩, ⟨r⟩⟩
    exact ⟨_, verifySubmission f r⟩

theorem directions_symm (a b : Node) : directions a b = directions b a := by
  apply Core.ext
  intro l r
  simp [directions, has_ofRows, or_comm]

theorem reflexive (C a : Node) : ∃ s, Discharges C (directions a a) s :=
  ⟨_, verifySubmission (.refl a) (.refl a)⟩

theorem compose (p : Discharges C (directions a b) s) (q : Discharges C (directions b c) t) :
    ∃ u, Discharges C (directions a c) u := by
  obtain ⟨ab⟩ := p.route (forward_row a b)
  obtain ⟨ba⟩ := p.route (reverse_row a b)
  obtain ⟨bc⟩ := q.route (forward_row b c)
  obtain ⟨cb⟩ := q.route (reverse_row b c)
  exact ⟨_, verifySubmission (ab.trans bc) (cb.trans ba)⟩

theorem transportOut (p : Discharges C (directions a b) s) (answer : Reach C b v) :
    Nonempty (Reach C a v) := by
  obtain ⟨ab⟩ := p.route (forward_row a b)
  exact ⟨ab.trans answer⟩

theorem transportIn (p : Discharges C (directions a b) s) (input : Reach C v b) :
    Nonempty (Reach C v a) := by
  obtain ⟨ba⟩ := p.route (reverse_row a b)
  exact ⟨input.trans ba⟩

theorem widen (sub : SubNode C D) (p : Discharges C (directions a b) s) :
    ∃ t, Discharges D (directions a b) t := by
  obtain ⟨ab⟩ := p.route (forward_row a b)
  obtain ⟨ba⟩ := p.route (reverse_row a b)
  exact ⟨_, verifySubmission (reach_mono sub ab) (reach_mono sub ba)⟩

theorem missing_reverse {a b paths : Node} (h : ∀ p, ¬ Has paths (singleRow a b) p) :
    ¬ Discharges C (directions a b) (singleRow C paths) := by
  rintro ⟨entries,hs,all⟩
  have he := (singleRow_inj hs).2
  subst entries
  obtain ⟨p,found,_⟩ := all a b ((has_ofRows ..).2 (.tail _ (.head _)))
  exact h p found

theorem same_scope (h : Discharges C premise s) (h' : Discharges D premise' s) : C = D := by
  obtain ⟨_,hs,_⟩ := h
  obtain ⟨_,ht,_⟩ := h'
  exact (singleRow_inj (hs.symm.trans ht)).1

open Parallel

def inverse (f : Node) : Node :=
  let forward := singleRow (index 0) (index 1)
  let backward := singleRow (index 1) (index 0)
  singleRow (ofRows [(identityNode, forward), (identityNode, backward)]) f

private def argumentGoal (ty arg out inp : Node) : Prop :=
  ∃ body captured lhs rhs x y,
    Has ty body captured ∧ Has body out (singleRow lhs rhs) ∧
    Has (pairOf captured arg) x lhs ∧ Has (pairOf captured arg) y rhs ∧ inp = singleRow x y

def ChecksArgument (C ty arg packet : Node) : Prop := covers C packet (argumentGoal ty arg)

private theorem inverse_goal (f g out inp : Node) :
    argumentGoal (inverse f) g out inp ↔
      Has (ofRows [(identityNode, singleRow g f), (identityNode, singleRow f g)]) out inp := by
  have distinct : index 0 ≠ index 1 := zero_ne_one
  constructor
  · rintro ⟨body, cap, lhs, rhs, x, y, closure, row, left, right, rfl⟩
    obtain ⟨rfl, rfl⟩ := (has_singleRow ..).mp closure
    simp [has_ofRows, Prod.ext_iff] at row ⊢
    simp [has_pairOf] at left right
    grind
  · intro row
    simp [has_ofRows, Prod.ext_iff] at row
    rcases row with ⟨rfl,rfl⟩ | ⟨rfl,rfl⟩
    · exact ⟨_, f, index 1, index 0, g, f, (has_singleRow ..).2 ⟨rfl,rfl⟩,
        (has_ofRows ..).2 (.tail _ (.head _)), (has_pairOf ..).2 (.inr ⟨rfl,rfl⟩),
        (has_pairOf ..).2 (.inl ⟨rfl,rfl⟩), rfl⟩
    · exact ⟨_, f, index 0, index 1, f, g, (has_singleRow ..).2 ⟨rfl,rfl⟩,
        (has_ofRows ..).2 (.head _), (has_pairOf ..).2 (.inl ⟨rfl,rfl⟩),
        (has_pairOf ..).2 (.inr ⟨rfl,rfl⟩), rfl⟩

private theorem inverse_checks : ChecksArgument C (inverse f) g packet ↔
    Discharges C (ofRows [(identityNode, singleRow g f), (identityNode, singleRow f g)]) packet := by
  simp only [ChecksArgument, Discharges, covers, inverse_goal]

theorem inverse_roundTrips (proof : ChecksArgument C (inverse f) g packet) :
    Nonempty (Reach C (singleRow g f) identityNode) ∧ Nonempty (Reach C (singleRow f g) identityNode) :=
  ⟨(inverse_checks.mp proof).route ((has_ofRows ..).2 (.head _)),
   (inverse_checks.mp proof).route ((has_ofRows ..).2 (.tail _ (.head _)))⟩

theorem inverse_uninhabited_in_empty_scope :
    ¬ ∃ packet, ChecksArgument zero (inverse identityNode) identityNode packet := by
  rintro ⟨_, proof⟩
  obtain ⟨roundTrip⟩ := (inverse_roundTrips proof).1
  generalize h : singleRow (identityNode : Node) identityNode = start at roundTrip
  cases roundTrip with
  | refl => exact zero_ne_one (singleRow_inj h).1.symm
  | step s _ => exact emptyStep s rfl

def inversePacket (gf : Reach C (singleRow g f) identityNode) (fg : Reach C (singleRow f g) identityNode) : Node :=
  singleRow C (ofRows [(singleRow identityNode (singleRow g f), encode gf),
                       (singleRow identityNode (singleRow f g), encode fg)])

theorem checkInverse (gf : Reach C (singleRow g f) identityNode) (fg : Reach C (singleRow f g) identityNode) :
    ChecksArgument C (inverse f) g (inversePacket gf fg) := by
  apply inverse_checks.mpr
  refine ⟨_, rfl, ?_⟩
  intro out inp row
  have h := (has_ofRows ..).mp row
  simp only [List.mem_cons, List.not_mem_nil, or_false] at h
  rcases h with h | h <;> cases h
  · exact ⟨_, (has_ofRows ..).2 (.head _), ⟨replay gf⟩⟩
  · exact ⟨_, (has_ofRows ..).2 (.tail _ (.head _)), ⟨replay fg⟩⟩

theorem identity_inverse_from_unit_row
    (law : Has C identityNode (singleRow identityNode identityNode)) :
    ∃ packet, ChecksArgument C (inverse identityNode) identityNode packet :=
  let path := Reach.single (Step.hit law)
  ⟨_, checkInverse path path⟩

private def underLeft (r : Node) : Reach C a b → Reach C (singleRow a r) (singleRow b r)
  | .refl _ => .refl _
  | .step s t => .step (s.left) (underLeft r t)

private def underRight (l : Node) : Reach C a b → Reach C (singleRow l a) (singleRow l b)
  | .refl _ => .refl _
  | .step s t => .step (s.right) (underRight l t)

theorem inverse_compose
    (pa : ChecksArgument C (inverse a) ai packetA) (pb : ChecksArgument C (inverse b) bi packetB)
    (assoc : ∀ x y z, ∃ p, Discharges C
      (directions (singleRow (singleRow x y) z) (singleRow x (singleRow y z))) p)
    (unit : ∀ x, Nonempty (Reach C (singleRow identityNode x) x)) :
    ∃ p, ChecksArgument C (inverse (singleRow a b)) (singleRow bi ai) p := by
  have cancel {x y yi xi : Node}
      (inner : Reach C (singleRow y yi) identityNode) (outer : Reach C (singleRow x xi) identityNode) :
      Nonempty (Reach C (singleRow (singleRow x y) (singleRow yi xi)) identityNode) := by
    obtain ⟨start⟩ := ((mutualReach_iff.mp (assoc x y (singleRow yi xi))).1)
    obtain ⟨middle⟩ := ((mutualReach_iff.mp (assoc y yi xi)).2)
    obtain ⟨finish⟩ := unit xi
    exact ⟨start.trans ((underRight x (middle.trans ((underLeft xi inner).trans finish))).trans outer)⟩
  obtain ⟨⟨ia⟩, ⟨ai'⟩⟩ := inverse_roundTrips pa
  obtain ⟨⟨ib⟩, ⟨bi'⟩⟩ := inverse_roundTrips pb
  obtain ⟨left⟩ := cancel ia ib
  obtain ⟨right⟩ := cancel bi' ai'
  exact ⟨_, checkInverse left right⟩

end Fos.Core.Certificate

namespace Fos.Core

inductive Projection (C : Coalgebra) : C.State → List Bool → C.State → Prop where
  | here (s) : Projection C s [] s
  | left : C.unfold s l r → Projection C l path out → Projection C s (false :: path) out
  | right : C.unfold s l r → Projection C r path out → Projection C s (true :: path) out

theorem projection_bisim {C : Coalgebra} {s t u : C.State}
    (h : Projection C s path u) (eqv : Bisim C s t) :
    ∃ v, Projection C t path v ∧ Bisim C u v := by
  induction h generalizing t with
  | here => exact ⟨_, .here _, eqv⟩
  | left row _ ih =>
    obtain ⟨R, bis, rel⟩ := eqv
    obtain ⟨_,_,matched,hl,_⟩ := (bis _ _ rel).1 _ _ row
    obtain ⟨v,pr,e⟩ := ih ⟨R,bis,hl⟩
    exact ⟨v,.left matched pr,e⟩
  | right row _ ih =>
    obtain ⟨R, bis, rel⟩ := eqv
    obtain ⟨_,_,matched,_,hr⟩ := (bis _ _ rel).1 _ _ row
    obtain ⟨v,pr,e⟩ := ih ⟨R,bis,hr⟩
    exact ⟨v,.right matched pr,e⟩

end Fos.Core

namespace Fos.Core.Parallel
variable [Core]

def declaration (ty slot : Node) : Node × Node := (ty,slot)
def reference (ty : Node) (depth : Nat) (slot : Node) : Node × Node :=
  (ty,singleRow (index depth) slot)

def push (decls args outer : Node) := singleRow (singleRow decls args) outer

inductive FrameAt : Node → Node → Node → Node → Prop where
  | here : FrameAt (push decls args outer) zero decls args
  | outer : FrameAt env depth decls args →
      FrameAt (push inner actuals env) (singleRow zero depth) decls args

theorem frame_here :
    FrameAt (push d a env) zero d' a' ↔ d' = d ∧ a' = a := by
  constructor
  · intro h
    generalize he : push d a env = frame at h
    generalize hz : (zero : Node) = depth at h
    cases h with
    | here =>
      obtain ⟨hd,ha⟩ := singleRow_inj (singleRow_inj he).1
      exact ⟨hd.symm,ha.symm⟩
    | outer => exact (singleRow_ne_zero _ _ hz.symm).elim
  · rintro ⟨rfl,rfl⟩; exact .here

theorem frame_outer :
    FrameAt (push d a env) (singleRow zero n) d' a' ↔ FrameAt env n d' a' := by
  constructor
  · intro h
    generalize he : push d a env = frame at h
    generalize hn : singleRow zero n = depth at h
    cases h with
    | here => exact (singleRow_ne_zero _ _ hn).elim
    | outer prev =>
      cases (singleRow_inj he).2
      cases (singleRow_inj hn).2
      exact prev
  · exact FrameAt.outer

def Declared (env : Node) (use : Node × Node) : Prop :=
  ∃ depth slot decls args, use.2 = singleRow depth slot ∧ FrameAt env depth decls args ∧
    Has decls use.1 slot

def ReferenceIn (env parent : Node) (use : Node × Node) : Prop :=
  Has parent use.1 use.2 ∧ Declared env use

theorem declared_here :
    Declared (push d a env) (reference ty 0 slot) ↔ Has d ty slot := by
  constructor
  · rintro ⟨_,_,_,_,addr,frame,found⟩
    obtain ⟨hd,hs⟩ := singleRow_inj addr
    cases hd; cases hs
    obtain ⟨rfl,rfl⟩ := frame_here.mp frame
    exact found
  · exact fun h => ⟨_,_,_,_,rfl,.here,h⟩

def Bound (env : Node) (use : Node × Node) (value : Node) : Prop :=
  ∃ depth slot decls args, use.2 = singleRow depth slot ∧ FrameAt env depth decls args ∧
    Has decls use.1 slot ∧ Has args value slot ∧ ∀ v, Has args v slot → v = value

theorem bound_here :
    Bound (push d a env) (reference ty 0 slot) v ↔
      Has d ty slot ∧ Has a v slot ∧ ∀ u, Has a u slot → u = v := by
  constructor
  · rintro ⟨_,_,_,_,addr,frame,rest⟩
    obtain ⟨hd,hs⟩ := singleRow_inj addr
    cases hd; cases hs
    obtain ⟨rfl,rfl⟩ := frame_here.mp frame
    exact rest
  · exact fun h => ⟨_,_,_,_,rfl,.here,h⟩

theorem bound_outer :
    Bound (push d a env) (reference ty (n+1) slot) v ↔ Bound env (reference ty n slot) v := by
  constructor
  · rintro ⟨_,_,_,_,addr,frame,rest⟩
    obtain ⟨hd,hs⟩ := singleRow_inj addr
    cases hd; cases hs
    exact ⟨_,_,_,_,rfl,frame_outer.mp frame,rest⟩
  · rintro ⟨_,_,_,_,addr,frame,rest⟩
    obtain ⟨hd,hs⟩ := singleRow_inj addr
    cases hd; cases hs
    exact ⟨_,_,_,_,rfl,.outer frame,rest⟩

theorem frame_unique {d a : Node} (first : FrameAt env depth d a) (second : FrameAt env depth d' a') :
    d = d' ∧ a = a' := by
  induction first generalizing d' a' with
  | here =>
    obtain ⟨hd,ha⟩ := frame_here.mp second
    exact ⟨hd.symm,ha.symm⟩
  | outer _ ih => exact ih (frame_outer.mp second)

theorem substitution_unique (first : Bound env u v) (second : Bound env u v') : v = v' := by
  obtain ⟨_,_,_,_,addr,frame,_,_,unique⟩ := first
  obtain ⟨_,_,_,_,addr',frame',_,found,_⟩ := second
  obtain ⟨hd,hs⟩ := singleRow_inj (addr.symm.trans addr')
  cases hd; cases hs
  cases (frame_unique frame frame').2
  exact (unique _ found).symm

theorem frame_permute (p : ds.Perm ds') (q : vs.Perm vs') (env : Node) :
    push (ofRows ds) (ofRows vs) env = push (ofRows ds') (ofRows vs') env := by
  have perm (xs ys : List (Node × Node)) (h : xs.Perm ys) : ofRows xs = ofRows ys := by
    apply Core.ext
    intro l r
    exact (has_ofRows ..).trans (h.mem_iff.trans (has_ofRows ..).symm)
  rw [perm _ _ p, perm _ _ q]

example (t a b env : Node) :
    let decls := ofRows [declaration t (index 0), declaration t (index 1)]
    let args := ofRows [(b,index 1),(a,index 0)]
    let frame := push decls args env
    Bound frame (reference t 0 (index 0)) a ∧ Bound frame (reference t 0 (index 1)) b := by
  simp only [bound_here]
  have distinct : index 0 ≠ index 1 := zero_ne_one
  simp [declaration,Has,has_ofRows,distinct,Ne.symm distinct]

example (t slot env : Node) :
    let scope := push (ofRows [declaration t slot]) zero env
    Declared scope (reference t 0 slot) ∧ ¬ ∃ v, Bound scope (reference t 0 slot) v := by
  constructor
  · exact declared_here.mpr ((has_ofRows ..).2 (.head _))
  · rintro ⟨v,h⟩
    exact has_zero _ _ (bound_here.mp h).2.1

def Inserts (old left right next : Node) : Prop :=
  ∀ l r, Has next l r ↔ Has old l r ∨ l = left ∧ r = right

inductive Fill (ty slot value : Node) : Node → Node → Node → Prop where
  | here : Has d ty slot → Inserts a value slot a' →
      Fill ty slot value zero (push d a outer) (push d a' outer)
  | outer : Fill ty slot value depth env env' →
      Fill ty slot value (singleRow zero depth) (push d a env) (push d a env')

theorem insert_record (rs : List (Node × Node)) (slot value : Node) :
    Inserts (ofRows rs) value slot (ofRows ((value,slot)::rs)) := by
  intro l r
  simp [Has,has_ofRows,or_comm]

theorem insert_unique (a : Inserts old value slot n) (b : Inserts old value slot m) : n = m :=
  Core.ext fun l r => (a l r).trans (b l r).symm

theorem insert_replay (first : Inserts old value slot a) (again : Inserts a value slot b) : a = b := by
  apply Core.ext
  intro l r
  constructor
  · exact fun h => (again l r).2 (.inl h)
  · intro h
    rcases (again l r).1 h with prev | added
    · exact prev
    · exact (first l r).2 (.inr added)

theorem Fill.bound (h : Fill ty slot value depth env next)
    (compatible : ∀ d a, FrameAt env depth d a → ∀ v, Has a v slot → v = value) :
    Bound next (ty,singleRow depth slot) value := by
  induction h with
  | here decl ins =>
    apply bound_here.mpr
    refine ⟨decl,(ins ..).2 (.inr ⟨rfl,rfl⟩),?_⟩
    intro v row
    rcases (ins ..).1 row with old | added
    · exact compatible _ _ .here v old
    · exact added.1
  | outer _ ih =>
    obtain ⟨_,_,_,_,addr,frame,rest⟩ := ih (fun d a h => compatible d a (.outer h))
    obtain ⟨hd,hs⟩ := singleRow_inj addr
    cases hd; cases hs
    exact ⟨_,_,_,_,rfl,.outer frame,rest⟩

end Fos.Core.Parallel

namespace Fos.Core.Parallel.Query
variable [Core]

abbrev query (left subject : Node) := singleRow left subject

def Answers (request value : Node) : Prop :=
  ∃ left subject first, request = query left subject ∧
    Nonempty (Step left subject first) ∧ Nonempty (Reach left first value)

theorem answers_query : Answers (query left subject) value ↔
    ∃ first, Nonempty (Step left subject first) ∧ Nonempty (Reach left first value) := by
  simp [Answers, query, and_assoc]

theorem answer_step (s : Step left root v) : Answers (query left root) v :=
  answers_query.mpr ⟨_,⟨s⟩,⟨.refl _⟩⟩

def compose (left root arg : Node) := query (singleRow left root) arg

theorem answer_composed (project : Step root arg v) (use : Step left v out) :
    Answers (compose left root arg) out :=
  answer_step (cut_step project use)

theorem identity_root (root : Node) : Answers (query one root) root :=
  answer_step (step_id _)

def Through (rules focus out inp : Node) : Prop :=
  ∃ selectedOut selectedIn, Has focus selectedOut selectedIn ∧
    Nonempty (Reach rules inp selectedIn) ∧ Nonempty (Reach rules selectedOut out)

def Matches (rules demand focus : Node) : Prop :=
  ∃ out inp, Has demand out inp ∧ Through rules focus out inp

theorem matches_shared_row (patternRow : Has demand out inp) (focusRow : Has focus out inp) :
    Matches rules demand focus :=
  ⟨out, inp, patternRow, out, inp, focusRow, ⟨.refl _⟩, ⟨.refl _⟩⟩

theorem empty_projection : ¬ Matches rules zero focus := by
  rintro ⟨out,inp,row,_⟩
  exact has_zero out inp row

theorem matches_at_zero : Matches zero demand focus ↔
    ∃ out inp, Has demand out inp ∧ Has focus out inp := by
  have endpoint {x y : Node} (route : Reach zero x y) : x = y := by
    cases route with
    | refl => rfl
    | step first _ => exact False.elim (emptyStep first rfl)
  constructor
  · rintro ⟨out,inp,row,_,_,selected,⟨enter⟩,⟨leave⟩⟩
    exact ⟨out,inp,row,by simpa [← endpoint enter, endpoint leave] using selected⟩
  · rintro ⟨_,_,patternRow,focusRow⟩
    exact matches_shared_row patternRow focusRow

def Selects (rules context demand witness : Node) : Prop :=
  ∃ value focus, witness = singleRow value focus ∧ Has context value focus ∧ Matches rules demand focus

theorem selects_row : Selects rules context demand (singleRow value focus) ↔
    Has context value focus ∧ Matches rules demand focus := by
  simp [Selects, and_assoc]

def projectionQuery (rules context demand body : Node) : Node :=
  query (singleRow rules (singleRow context demand)) body

inductive AtUse (demand value : Node) : Node → Node → Type where
  | here : AtUse demand value demand value
  | rowLeft : AtUse demand value l l' → Replaces body l r result l' r → AtUse demand value body result
  | rowRight : AtUse demand value r r' → Replaces body l r result l r' → AtUse demand value body result

def AtUse.left (s : AtUse demand value l l') : AtUse demand value (singleRow l r) (singleRow l' r) :=
  .rowLeft s (replaces_single ..)

def AtUse.right (s : AtUse demand value r r') : AtUse demand value (singleRow l r) (singleRow l r') :=
  .rowRight s (replaces_single ..)

def AtUse.step : AtUse demand value body result → Step (singleRow value demand) body result
  | .here => .hit ((has_singleRow ..).2 ⟨rfl,rfl⟩)
  | .rowLeft use h => .rowLeft use.step h
  | .rowRight use h => .rowRight use.step h

def Instantiates (request witness result : Node) : Prop :=
  ∃ rules context demand body value focus,
    request = projectionQuery rules context demand body ∧
    witness = singleRow value focus ∧ Has context value focus ∧ Matches rules demand focus ∧
    Nonempty (AtUse demand value body result)

theorem instantiates_query :
    Instantiates (projectionQuery rules context demand body) (singleRow value focus) result ↔
      Has context value focus ∧ Matches rules demand focus ∧
        Nonempty (AtUse demand value body result) := by
  simp [Instantiates, projectionQuery, query, and_assoc]

theorem instantiate_argument (selected : Selects rules context demand (singleRow value focus)) :
    Instantiates (projectionQuery rules context demand (singleRow f demand))
      (singleRow value focus) (singleRow f value) := by
  obtain ⟨row,cover⟩ := selects_row.mp selected
  exact instantiates_query.mpr ⟨row,cover,
    ⟨.right .here⟩⟩

theorem select_exact (row : Has context value focus) (fiber : Has focus out inp) :
    Selects rules context focus (singleRow value focus) :=
  selects_row.mpr ⟨row,matches_shared_row fiber fiber⟩

theorem select_reverse (selected : Selects rules context demand (singleRow value focus))
    (eqRows : SubNode (Certificate.directions focus value) context) (fiber : Has value out inp) :
    Selects rules context demand (singleRow value focus) ∧
    Selects rules context value (singleRow focus value) :=
  ⟨selected,select_exact (eqRows _ _ (Certificate.reverse_row focus value)) fiber⟩

theorem instantiated_answer
    (h : Instantiates (projectionQuery rules context demand body) (singleRow value focus) result) :
    Answers (query (singleRow value demand) body) result := by
  obtain ⟨_,_,⟨use⟩⟩ := instantiates_query.mp h
  exact answer_step use.step

inductive Evaluation (rules context : Node) : Node → Node → Node → Prop where
  | done : Evaluation rules context body zero body
  | next :
      Instantiates (projectionQuery rules context demand body) witness middle →
      Evaluation rules context middle tail result →
      Evaluation rules context body
        (singleRow (singleRow demand witness) (singleRow middle tail)) result

def Located (rules env ty depth demand focus : Node) : Prop :=
  Declared env (ty,singleRow depth focus) ∧ Matches rules demand focus

theorem locate_open (row : Has decls ty focus) (cover : Matches rules demand focus) :
    Located rules (push decls zero outer) ty zero demand focus ∧
      ¬ ∃ v, Bound (push decls zero outer) (reference ty 0 focus) v :=
  ⟨⟨declared_here.mpr row,cover⟩,fun ⟨_,h⟩ => has_zero _ _ (bound_here.mp h).2.1⟩

theorem matches_pair : Matches rules (ofRows [(a,b),(c,d)]) focus ↔
    Through rules focus a b ∨ Through rules focus c d := by
  constructor
  · rintro ⟨out,inp,row,route⟩
    have rows := (has_ofRows ..).mp row
    simp only [List.mem_cons,List.not_mem_nil,or_false] at rows
    rcases rows with eq | eq
    · cases eq; exact .inl route
    · cases eq; exact .inr route
  · rintro (first | second)
    · exact ⟨a,b,(has_ofRows ..).2 (.head _),first⟩
    · exact ⟨c,d,(has_ofRows ..).2 (.tail _ (.head _)),second⟩

theorem evaluate_pair (first : Has context a u) (second : Has context b v)
    (firstFiber : Has u l r) (secondFiber : Has v l' r') :
    ∃ trace, Evaluation rules context (singleRow u v) trace (singleRow a b) := by
  refine ⟨_, .next (demand := u) (middle := singleRow a v) (witness := singleRow a u) ?_
    (.next (demand := v) (witness := singleRow b v) ?_ .done)⟩
  · exact instantiates_query.mpr ⟨ first, matches_shared_row firstFiber firstFiber, ⟨.left .here⟩⟩
  · exact instantiates_query.mpr ⟨ second, matches_shared_row secondFiber secondFiber, ⟨.right .here⟩⟩

theorem through_sandwich (row : Has focus v i)
    (enter : Reach rules p i) (leave : Reach rules v k) :
    Matches rules (singleRow k p) focus := by
  exact ⟨k,p,(has_singleRow ..).2 ⟨rfl,rfl⟩,_,_,row,⟨enter⟩,⟨leave⟩⟩

theorem empty_cannot_instantiate :
    ¬ Instantiates (projectionQuery rules context zero body) witness result := by
  rintro ⟨_,_,_,_,_,_,req,_,_,matched,_⟩
  have packed := (singleRow_inj (singleRow_inj req).1).2
  cases (singleRow_inj packed).2
  exact empty_projection matched

theorem replace_in_siblings (old : Inserts siblings l r body)
    (fresh : Inserts siblings l' r' result) (separate : ¬ Has siblings l r) :
    Replaces body l r result l' r' := by
  refine ⟨(old ..).2 (.inr ⟨rfl,rfl⟩),?_⟩
  intro a b
  rw [fresh,old]
  constructor
  · rintro (sibling | ⟨rfl,rfl⟩)
    · refine .inl ⟨.inl sibling,?_⟩
      rintro ⟨⟩
      exact separate sibling
    · exact .inr rfl
  · rintro (⟨(sibling | ⟨rfl,rfl⟩),ne⟩ | eq)
    · exact .inl sibling
    · exact False.elim (ne rfl)
    · exact .inr (Prod.mk.inj eq)

theorem evaluation_least {closed : Node → Node → Prop}
    (stop : ∀ body, closed body body)
    (advance : ∀ {body demand witness middle result},
      Instantiates (projectionQuery rules context demand body) witness middle →
      closed middle result → closed body result)
    (evaluation : Evaluation rules context body trace result) : closed body result := by
  induction evaluation with
  | done => exact stop _
  | next answer _ tail => exact advance answer tail

end Fos.Core.Parallel.Query

namespace Fos.Core.Parallel.Query
variable [Core]

def AnswersAt (parent operator argument result : Node) : Prop :=
  Has parent operator argument ∧ Answers (query operator argument) result

theorem apply_at (occurrence : Has parent operator argument)
    (branch : Has operator continuation projection)
    (input : Step projection argument value) (output : Step continuation value result) :
    AnswersAt parent operator argument result :=
  ⟨occurrence, answer_step (.chain branch input output)⟩

theorem identity_at (occurrence : Has parent one argument) : AnswersAt parent one argument argument :=
  ⟨occurrence, identity_root argument⟩

theorem substitute_at (occurrence : Has parent scope (singleRow f ref))
    (binding : Has scope value ref) :
    AnswersAt parent scope (singleRow f ref) (singleRow f value) :=
  ⟨occurrence, answer_step (.right (.hit binding))⟩

theorem pairOf_apply (first : Has scope a x) (second : Has scope b y) :
    Answers (query scope (pairOf x y)) (pairOf a b) := by
  have keys : index 0 ≠ index 1 := zero_ne_one
  have replaceFirst : Replaces (pairOf x y) x (index 0) (pairOf a y) a (index 0) := by
    constructor
    · exact (has_pairOf ..).mpr (.inl ⟨rfl,rfl⟩)
    · intro l r
      simp only [has_pairOf, Prod.ext_iff]
      grind
  have replaceSecond : Replaces (pairOf a y) y (index 1) (pairOf a b) b (index 1) := by
    constructor
    · exact (has_pairOf ..).mpr (.inr ⟨rfl,rfl⟩)
    · intro l r
      simp only [has_pairOf, Prod.ext_iff]
      grind
  exact answers_query.mpr ⟨_, ⟨.rowLeft (.hit first) replaceFirst⟩,
    ⟨.single (.rowLeft (.hit second) replaceSecond)⟩⟩

theorem pairOf_projections (a b : Node) :
    Answers (query (pairOf a b) (index 0)) a ∧ Answers (query (pairOf a b) (index 1)) b :=
  ⟨answer_step (.hit ((has_pairOf ..).mpr (.inl ⟨rfl,rfl⟩))),
   answer_step (.hit ((has_pairOf ..).mpr (.inr ⟨rfl,rfl⟩)))⟩

theorem instantiate_bound {rules env ty depth demand focus value f : Node}
    (bound : Bound env (ty,singleRow depth focus) value) (cover : Matches rules demand focus) :
    ∃ decls args, FrameAt env depth decls args ∧ Has decls ty focus ∧
      Instantiates (projectionQuery rules args demand (singleRow f demand))
        (singleRow value focus) (singleRow f value) := by
  obtain ⟨_,_,decls,args,addr,frame,decl,row,_⟩ := bound
  obtain ⟨rfl,rfl⟩ := singleRow_inj addr
  exact ⟨decls,args,frame,decl,instantiate_argument (selects_row.mpr ⟨row,cover⟩)⟩

end Fos.Core.Parallel.Query

namespace Fos.ObservationModel
open Core Parallel Parallel.Query

abbrev Generator := Nat → Nat → Option (Nat × Nat)
inductive RawNode where
  | atState (unfold : Generator) (state : Nat)
  | layer (entry : Nat → Option (RawNode × RawNode))

def RawNode.rows (rs : List (RawNode × RawNode)) : RawNode := .layer (fun i => rs[i]?)

private def entry : RawNode → Nat → Option (RawNode × RawNode)
  | .layer rows, i => rows i
  | .atState g s, i => (g s i).map fun (l,r) => (.atState g l,.atState g r)

def raw : Coalgebra where
  State := RawNode
  unfold s l r := ∃ i, entry s i = some (l,r)

private theorem state_row {g : Generator} :
    raw.unfold (.atState g s) l r ↔
      ∃ i u v, g s i = some (u,v) ∧ l = .atState g u ∧ r = .atState g v := by
  constructor
  · rintro ⟨i,h⟩
    obtain ⟨⟨u,v⟩,row,eq⟩ := Option.map_eq_some_iff.mp h
    cases eq
    exact ⟨i,u,v,row,rfl,rfl⟩
  · rintro ⟨i,u,v,row,rfl,rfl⟩
    exact ⟨i,by simp [entry,row]⟩

private instance equivalence : Setoid RawNode :=
  ⟨Bisim raw, ⟨bisim_refl raw, fun h => bisim_symm (C := raw) h,
    fun h k => bisim_trans (C := raw) h k⟩⟩

abbrev NodeClass := Quotient equivalence
private def cls (s : RawNode) : NodeClass := Quotient.mk equivalence s
private def exposes (s : RawNode) (l r : NodeClass) : Prop :=
  ∃ u v, raw.unfold s u v ∧ cls u = l ∧ cls v = r

private theorem carry {s t : RawNode} (h : Bisim raw s t) :
    exposes s l r → exposes t l r := by
  obtain ⟨R,bis,rel⟩ := h
  rintro ⟨u,v,row,rfl,rfl⟩
  obtain ⟨u',v',row',hu,hv⟩ := (bis _ _ rel).1 _ _ row
  exact ⟨u',v',row',(Quotient.sound (s := equivalence) ⟨R,bis,hu⟩).symm,
    (Quotient.sound (s := equivalence) ⟨R,bis,hv⟩).symm⟩

private def member (s l r : NodeClass) := Quotient.liftOn s (fun t => exposes t l r)
  (fun _ _ h => propext ⟨carry h,carry (bisim_symm h)⟩)
private noncomputable def rep (n : NodeClass) := Classical.choose (Quotient.exists_rep n)
private theorem rep_eq (n : NodeClass) : cls (rep n) = n := Classical.choose_spec (Quotient.exists_rep n)
private noncomputable def make (rs : List (NodeClass × NodeClass)) :=
  cls (.rows (rs.map (fun (l,r) => (rep l,rep r))))
private theorem make_spec (rs : List (NodeClass × NodeClass)) (l r : NodeClass) :
    member (make rs) l r ↔ (l,r) ∈ rs := by
  constructor
  · rintro ⟨u,v,h,rfl,rfl⟩
    obtain ⟨⟨a,b⟩,hm,he⟩ := List.mem_map.mp (List.mem_iff_getElem?.mpr h)
    cases he
    simpa [rep_eq] using hm
  · intro h
    exact ⟨rep l,rep r,List.mem_iff_getElem?.mp (List.mem_map.mpr ⟨(l,r),h,rfl⟩),rep_eq _,rep_eq _⟩

@[instance_reducible] noncomputable def model : Core where
  State := NodeClass
  unfold := member
  ofRows := make
  zero := make []
  has_zero l r h := by simpa using (make_spec [] l r).mp h
  has_ofRows := make_spec
  ext := by
    intro a b
    induction a using Quotient.inductionOn with | _ a =>
     induction b using Quotient.inductionOn with | _ b =>
      intro he
      apply Quotient.sound
      let R := fun s t : RawNode => ∀ l r, exposes s l r ↔ exposes t l r
      have dir : ∀ s t, R s t → ∀ l r, raw.unfold s l r →
          ∃ u v, raw.unfold t u v ∧ R l u ∧ R r v := by
        intro s t eq l r h
        obtain ⟨u,v,row,hu,hv⟩ := (eq _ _).1 ⟨l,r,h,rfl,rfl⟩
        exact ⟨u,v,row,fun i j => by change member (cls l) i j ↔ member (cls u) i j; rw [hu],
          fun i j => by change member (cls r) i j ↔ member (cls v) i j; rw [hv]⟩
      refine ⟨R,fun s t eq => ⟨dir s t eq,?_⟩, he⟩
      intro l r h
      obtain ⟨u,v,row,hu,hv⟩ := dir t s (fun i j => (eq i j).symm) _ _ h
      exact ⟨u,v,row,fun i j => (hu i j).symm,fun i j => (hv i j).symm⟩

noncomputable section
local instance : Core := model

private theorem row_of_rep {n l r : NodeClass} :
    Has n l r ↔ exposes (rep n) l r := by
  change Has n l r ↔ Has (cls (rep n)) l r
  rw [rep_eq]

def filterMapRows (f : NodeClass → NodeClass → Option (NodeClass × NodeClass))
    (n : NodeClass) : NodeClass :=
  cls (.layer fun i => (entry (rep n) i).bind fun (a,b) =>
    (f (cls a) (cls b)).map fun (l,r) => (rep l, rep r))

theorem has_filterMapRows (f : NodeClass → NodeClass → Option (NodeClass × NodeClass))
    (n l r : NodeClass) :
    Has (filterMapRows f n) l r ↔ ∃ a b, Has n a b ∧ f a b = some (l,r) := by
  constructor
  · rintro ⟨u,v,⟨i,h⟩,rfl,rfl⟩
    obtain ⟨⟨a,b⟩,entryEq,mapped⟩ := Option.bind_eq_some_iff.mp h
    obtain ⟨⟨x,y⟩,out,eq⟩ := Option.map_eq_some_iff.mp mapped
    cases eq
    exact ⟨_,_,row_of_rep.mpr ⟨a,b,⟨i,entryEq⟩,rfl,rfl⟩, by simpa only [rep_eq] using out⟩
  · rintro ⟨a,b,row,out⟩
    obtain ⟨x,y,⟨i,h⟩,rfl,rfl⟩ := row_of_rep.mp row
    exact ⟨_,_,⟨i,Option.bind_eq_some_iff.mpr
      ⟨(x,y),h,Option.map_eq_some_iff.mpr ⟨(l,r),out,rfl⟩⟩⟩,rep_eq _,rep_eq _⟩

private def generator : Generator
  | 1, 0 => some (0,0)
  | 2, 0 => some (1,2)
  | _, _ => none

def omega := cls (.atState generator 2)

private theorem genZero : cls (.atState generator 0) = zero := by
  apply Core.ext
  intro l r
  constructor
  · rintro ⟨_,_,row,_,_⟩
    obtain ⟨i,u,v,h,_,_⟩ := state_row.mp row
    cases h
  · exact fun h => False.elim (has_zero _ _ h)

private theorem genOne : cls (.atState generator 1) = one := by
  apply Core.ext
  intro l r
  change exposes (.atState generator 1) l r ↔ Has (singleRow zero zero) l r
  rw [has_singleRow]
  constructor
  · rintro ⟨_,_,row,rfl,rfl⟩
    obtain ⟨i,u,v,h,rfl,rfl⟩ := state_row.mp row
    cases i <;> cases h
    exact ⟨genZero,genZero⟩
  · rintro ⟨rfl,rfl⟩
    exact ⟨_,_,state_row.mpr ⟨0,0,0,rfl,rfl,rfl⟩,genZero,genZero⟩

theorem omega_row : Has omega one omega :=
  ⟨_,_,state_row.mpr ⟨0,1,2,rfl,rfl,rfl⟩,genOne,rfl⟩

theorem omega_projection (n : Nat) : Projection model.toCoalgebra omega (List.replicate n true) omega := by
  induction n with
  | zero => exact .here _
  | succ n ih => rw [List.replicate_succ]; exact .right omega_row ih

def insertRow (old l r : NodeClass) : NodeClass := cls (.layer fun
  | 0 => some (rep l,rep r)
  | i+1 => entry (rep old) i)

theorem insertRow_spec (old l r : NodeClass) : Inserts old l r (insertRow old l r) := by
  intro a b
  rw [row_of_rep (n := old)]
  constructor
  · rintro ⟨u,v,⟨i,h⟩,hu,hv⟩
    cases i with
    | zero =>
      cases h
      exact .inr ⟨hu.symm.trans (rep_eq _),hv.symm.trans (rep_eq _)⟩
    | succ i => exact .inl ⟨u,v,⟨i,h⟩,hu,hv⟩
  · rintro (⟨u,v,h,hu,hv⟩ | ⟨rfl,rfl⟩)
    · obtain ⟨i,e⟩ := h
      exact ⟨u,v,⟨i+1,e⟩,hu,hv⟩
    · exact ⟨rep _,rep _,⟨0,rfl⟩,rep_eq _,rep_eq _⟩

def recordCons (head tail : NodeClass) : NodeClass := cls (.layer fun
  | 0 => some (rep head, rep empty)
  | i+1 => (entry (rep tail) i).map fun (v,k) => (v, rep (singleRow empty (cls k))))

theorem recordCons_spec (head tail : NodeClass) : RecordCons head tail (recordCons head tail) := by
  intro v k
  constructor
  · rintro ⟨a,b,⟨i,row⟩,rfl,rfl⟩
    cases i with
    | zero => cases row; exact .inl ⟨rep_eq _, rep_eq _⟩
    | succ i =>
      obtain ⟨⟨x,y⟩,member,eq⟩ := Option.map_eq_some_iff.mp row
      cases eq
      exact .inr ⟨cls y, row_of_rep.mpr ⟨_,y,⟨i,member⟩,rfl,rfl⟩, rep_eq _⟩
  · rintro (⟨rfl,rfl⟩ | ⟨key,member,rfl⟩)
    · exact ⟨_,_,⟨0,rfl⟩,rep_eq _,rep_eq _⟩
    · obtain ⟨a,b,⟨i,row⟩,rfl,rfl⟩ := row_of_rep.mp member
      exact ⟨_,_,⟨i+1,Option.map_eq_some_iff.mpr ⟨(a,b),row,rfl⟩⟩,rfl,rep_eq _⟩

theorem can_fill (atDepth : Parallel.FrameAt env depth decls args) (decl : Has decls ty slot)
    (value : NodeClass) : ∃ next, Fill ty slot value depth env next := by
  induction atDepth with
  | here => exact ⟨_,.here decl (insertRow_spec _ _ _)⟩
  | outer _ ih =>
    obtain ⟨_,step⟩ := ih decl
    exact ⟨_,.outer step⟩

theorem instantiate_in_record {rules context demand focus value f siblings : NodeClass}
    (selected : Selects rules context demand (singleRow value focus)) (rest : ¬ Has siblings f demand) :
    Instantiates (projectionQuery rules context demand (insertRow siblings f demand))
      (singleRow value focus) (insertRow siblings f value) := by
  obtain ⟨row,cover⟩ := selects_row.mp selected
  exact instantiates_query.mpr ⟨row,cover,⟨.rowRight .here
    (replace_in_siblings (insertRow_spec siblings f demand) (insertRow_spec siblings f value) rest)⟩⟩

end
end Fos.ObservationModel
