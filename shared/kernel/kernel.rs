//! FOS Minimal Core Kernel — Zero-Dependency Rust/WASM Runtime
//!
//! Direct 1-to-1 mirror of the verified Lean 4 specification in `shared/kernel.lean`.
//!
//! Core model:
//!   Node := Set(Expr)      -- interned, sorted, deduplicated rows of (NodeId, NodeId)
//!   Expr := (Node, Node)   -- (L, R) = (Target/Type, Source/Witness)
//!
//! Structural constants:
//!   ZERO = 0  (∅)
//!   ONE  = 1  ({(∅, ∅)})
//!
//! All nodes are hash-consed into an internal arena returning canonical `u32` handles
//! (`NodeId`), so JS/TS hosts interact with WASM purely via `u32`/`i32` handles with zero
//! pointer/string marshaling overhead.

use std::collections::BTreeMap;
use std::sync::{Mutex, OnceLock};

pub mod witness_eval;

pub type NodeId = u32;
pub type Expr = (NodeId, NodeId);

// Bootstrap capability IDs (must stay in sync with `shared/kernel.lean`)
pub const CAP_MOD_SHOW: u32 = 0;
pub const CAP_MOD_PURE: u32 = 1;
pub const CAP_MOD_CHECK: u32 = 2;
pub const CAP_MOD_EVAL: u32 = 3;
pub const CAP_MOD_LINEAR_EVAL: u32 = 4;
pub const CAP_INTERVAL: u32 = 5;
pub const CAP_COE: u32 = 6;
pub const CAP_HCOMP: u32 = 7;
pub const CAP_SUCC: u32 = 8;
pub const CAP_CID: u32 = 9;

// Reserved binder IDs for canonical Yoneda/Church combinators (in sync with `shared/kernel.lean`)
const VAR_F: u32 = 1_000_001;
const VAR_X0: u32 = 1_000_002;
const VAR_X1: u32 = 1_000_003;
const VAR_NAT_G: u32 = 1_000_010;
const VAR_NAT_A0: u32 = 1_000_011;
const VAR_NAT_A1: u32 = 1_000_012;
const DIM_IND_BIT: u32 = 1_000_020;

pub const ZERO: NodeId = 0;
pub const ONE: NodeId = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum IntroKind {
    Term = 0,
    Dim = 1,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum NodeData {
    /// Canonical sorted, deduplicated set of `(left, right)` pairs.
    Stored(Vec<Expr>),
    /// Opaque rigid variable (`Term` for Π/assumptions, `Dim` for 𝕀 paths).
    Intro {
        id: u32,
        kind: IntroKind,
        ty: NodeId,
    },
    /// Scoped host/bootstrap capability reference (modalities, virtual types, etc.).
    Native(u32),
}

pub struct Kernel {
    nodes: Vec<NodeData>,
    intern: BTreeMap<NodeData, NodeId>,
}

impl Kernel {
    pub fn new() -> Self {
        let mut k = Self {
            nodes: Vec::new(),
            intern: BTreeMap::new(),
        };
        let z = k.intern(NodeData::Stored(Vec::new()));
        debug_assert_eq!(z, ZERO);
        let o = k.intern(NodeData::Stored(vec![(ZERO, ZERO)]));
        debug_assert_eq!(o, ONE);
        k
    }

    fn intern(&mut self, data: NodeData) -> NodeId {
        if let Some(&id) = self.intern.get(&data) {
            return id;
        }
        let id = self.nodes.len() as NodeId;
        self.nodes.push(data.clone());
        self.intern.insert(data, id);
        id
    }

    pub fn get(&self, id: NodeId) -> Option<&NodeData> {
        self.nodes.get(id as usize)
    }

    /// Construct a canonical stored `Node` (sorted & deduplicated set of pairs).
    pub fn mk_stored(&mut self, mut rows: Vec<Expr>) -> NodeId {
        rows.sort_unstable();
        rows.dedup();
        self.intern(NodeData::Stored(rows))
    }

    /// Immutable row extension (`FNode.attach`).
    pub fn attach(&mut self, node: NodeId, left: NodeId, right: NodeId) -> NodeId {
        match self.get(node).cloned() {
            Some(NodeData::Stored(mut rows)) => {
                rows.push((left, right));
                self.mk_stored(rows)
            }
            _ => {
                let row = self.single(left, right);
                self.mk_stored(vec![(node, row)])
            }
        }
    }

    pub fn single(&mut self, left: NodeId, right: NodeId) -> NodeId {
        self.intern(NodeData::Stored(vec![(left, right)]))
    }

    pub fn compose_pair(&mut self, fiber: NodeId, base: NodeId) -> NodeId {
        self.single(fiber, base)
    }

    pub fn proj_fst(&self, node: NodeId) -> Option<NodeId> {
        match self.get(node) {
            Some(NodeData::Stored(rows)) if rows.len() == 1 => Some(rows[0].1),
            _ => None,
        }
    }

    pub fn proj_snd(&self, node: NodeId) -> Option<NodeId> {
        match self.get(node) {
            Some(NodeData::Stored(rows)) if rows.len() == 1 => Some(rows[0].0),
            _ => None,
        }
    }

    pub fn inl(&mut self, a: NodeId) -> NodeId {
        self.single(a, ZERO)
    }

    pub fn inr(&mut self, b: NodeId) -> NodeId {
        self.single(b, ONE)
    }

    /// Natural numbers: `0 = ZERO`, `1 = ONE`, `n+2 = {(cap/succ, natNode (n+1))}`.
    pub fn nat_node(&mut self, n: u32) -> NodeId {
        match n {
            0 => ZERO,
            1 => ONE,
            _ => {
                let succ = self.native(CAP_SUCC);
                let mut cur = ONE;
                for _ in 1..n {
                    cur = self.single(succ, cur);
                }
                cur
            }
        }
    }

    /// Decode a canonical `nat_node` back to `u32`.
    pub fn nat_value(&self, node: NodeId) -> Option<u32> {
        let mut cur = node;
        let mut acc = 0u32;
        loop {
            if cur == ZERO {
                return Some(acc);
            }
            if cur == ONE {
                return Some(acc + 1);
            }
            match self.get(cur) {
                Some(NodeData::Stored(rows)) if rows.len() == 1 => {
                    let (l, r) = rows[0];
                    match self.get(l) {
                        Some(NodeData::Native(CAP_SUCC)) => {
                            acc = acc.checked_add(1)?;
                            cur = r;
                        }
                        _ => return None,
                    }
                }
                _ => return None,
            }
        }
    }

    pub fn intro(&mut self, id: u32, kind: IntroKind, ty: NodeId) -> NodeId {
        self.intern(NodeData::Intro { id, kind, ty })
    }

    pub fn native(&mut self, cap_id: u32) -> NodeId {
        self.intern(NodeData::Native(cap_id))
    }

    pub fn can_case_split(&self, node: NodeId) -> bool {
        !matches!(
            self.get(node),
            Some(NodeData::Intro {
                kind: IntroKind::Dim,
                ..
            })
        )
    }

    pub fn rank(&self, node: NodeId) -> u32 {
        match self.get(node) {
            Some(NodeData::Stored(rows)) => {
                let mut best = 0u32;
                for &(l, r) in rows {
                    let lr = self.rank(l).max(self.rank(r)).saturating_add(1);
                    if lr > best {
                        best = lr;
                    }
                }
                best
            }
            Some(NodeData::Intro { ty, .. }) => self.rank(*ty).saturating_add(1),
            _ => 0,
        }
    }

    pub fn has_free_var(&self, var_id: u32, node: NodeId) -> bool {
        match self.get(node) {
            Some(NodeData::Stored(rows)) => rows
                .iter()
                .any(|&(l, r)| self.has_free_var(var_id, l) || self.has_free_var(var_id, r)),
            Some(NodeData::Intro { id, ty, .. }) => *id == var_id || self.has_free_var(var_id, *ty),
            _ => false,
        }
    }

    pub fn subst(&mut self, var_id: u32, val: NodeId, node: NodeId) -> NodeId {
        match self.get(node).cloned() {
            Some(NodeData::Stored(rows)) => {
                let new_rows = rows
                    .into_iter()
                    .map(|(l, r)| (self.subst(var_id, val, l), self.subst(var_id, val, r)))
                    .collect();
                self.mk_stored(new_rows)
            }
            Some(NodeData::Intro { id, kind, ty }) => {
                if id == var_id {
                    val
                } else {
                    let ty2 = self.subst(var_id, val, ty);
                    self.intro(id, kind, ty2)
                }
            }
            Some(NodeData::Native(_)) | None => node,
        }
    }

    pub fn path_at_zero(&mut self, dim_id: u32, body: NodeId) -> NodeId {
        self.subst(dim_id, ZERO, body)
    }

    pub fn path_at_one(&mut self, dim_id: u32, body: NodeId) -> NodeId {
        self.subst(dim_id, ONE, body)
    }

    /// Default root scope: `(eval, show)`, `(eval, pure)`, `(eval, linear-eval)`.
    pub fn root_scope(&mut self) -> NodeId {
        let eval = self.native(CAP_MOD_EVAL);
        let show = self.native(CAP_MOD_SHOW);
        let pure = self.native(CAP_MOD_PURE);
        let linear = self.native(CAP_MOD_LINEAR_EVAL);
        self.mk_stored(vec![(eval, show), (eval, pure), (eval, linear)])
    }

    /// Check if `from_mod ⇒ to_mod` via `(target, src)` edges in `scope`.
    /// Returns an explicit coercion witness `NodeId` if admissible.
    pub fn can_coerce(
        &mut self,
        scope: NodeId,
        from_mod: NodeId,
        to_mod: NodeId,
        fuel: u32,
    ) -> Option<NodeId> {
        if from_mod == to_mod {
            return Some(ONE);
        }
        if fuel == 0 {
            return None;
        }
        let rows = match self.get(scope).cloned() {
            Some(NodeData::Stored(rows)) => rows,
            _ => return None,
        };
        for (target, src) in rows {
            if src == from_mod {
                if let Some(rest_witness) = self.can_coerce(scope, target, to_mod, fuel - 1) {
                    let step = self.single(target, src);
                    return Some(self.compose_pair(rest_witness, step));
                }
            }
        }
        None
    }

    /// Cubical Kan coercion `coe` along a `dim_id`-indexed line of types `type_line` from `r` to `s`.
    pub fn coe(
        &mut self,
        dim_id: u32,
        type_line: NodeId,
        r: NodeId,
        s: NodeId,
        val: NodeId,
    ) -> NodeId {
        if r == s || !self.has_free_var(dim_id, type_line) {
            return val;
        }
        match (self.get(type_line).cloned(), self.get(val).cloned()) {
            (Some(NodeData::Stored(tl)), Some(NodeData::Stored(vl)))
                if tl.len() == 1 && vl.len() == 1 =>
            {
                let (fiber_line, base_line) = tl[0];
                let (b, a) = vl[0];
                let a_prime = self.coe(dim_id, base_line, r, s, a);
                let b_prime = self.coe(dim_id, fiber_line, r, s, b);
                self.compose_pair(b_prime, a_prime)
            }
            _ => {
                let cap_coe = self.native(CAP_COE);
                let dim_n = self.nat_node(dim_id);
                let line_info = self.single(type_line, dim_n);
                let dir_info = self.single(s, r);
                let inner = self.compose_pair(val, dir_info);
                let args = self.compose_pair(inner, line_info);
                self.single(cap_coe, args)
            }
        }
    }

    /// Cubical Kan homogeneous open-box composition `hcomp`.
    pub fn hcomp(&mut self, dim_id: u32, ty: NodeId, base: NodeId, walls: NodeId) -> NodeId {
        let walls_empty = matches!(self.get(walls), Some(NodeData::Stored(r)) if r.is_empty());
        if walls_empty || ty == ZERO || ty == ONE {
            return base;
        }
        let cap_hcomp = self.native(CAP_HCOMP);
        let dim_n = self.nat_node(dim_id);
        let ty_info = self.single(ty, dim_n);
        let base_info = self.compose_pair(base, ty_info);
        let args = self.compose_pair(walls, base_info);
        self.single(cap_hcomp, args)
    }

    /// Single pure cut/beta step:
    ///   - fires clauses whose right pattern is a rigid `Term` intro (`body[x := r]`)
    ///   - performs O(1) parallel table lookup on exact key match (`pat == r`)
    pub fn step_pure(&mut self, l: NodeId, r: NodeId) -> Option<NodeId> {
        if l == ZERO || l == ONE {
            return None;
        }
        let rows = match self.get(l).cloned() {
            Some(NodeData::Stored(rows)) => rows,
            _ => return None,
        };
        for (body, pat) in rows {
            if let Some(&NodeData::Intro {
                id,
                kind: IntroKind::Term,
                ..
            }) = self.get(pat)
            {
                return Some(self.subst(id, r, body));
            }
            if pat == r {
                return Some(body);
            }
        }
        None
    }

    pub fn norm_pure(&mut self, node: NodeId, fuel: u32) -> NodeId {
        if fuel == 0 {
            return node;
        }
        match self.get(node).cloned() {
            Some(NodeData::Stored(rows)) if rows.len() == 1 => {
                let (l, r) = rows[0];
                if let Some(next) = self.step_pure(l, r) {
                    self.norm_pure(next, fuel - 1)
                } else {
                    let nl = self.norm_pure(l, fuel - 1);
                    let nr = self.norm_pure(r, fuel - 1);
                    if let Some(next) = self.step_pure(nl, nr) {
                        self.norm_pure(next, fuel - 1)
                    } else {
                        self.single(nl, nr)
                    }
                }
            }
            Some(NodeData::Stored(rows)) => {
                let new_rows = rows
                    .into_iter()
                    .map(|(l, r)| (self.norm_pure(l, fuel - 1), self.norm_pure(r, fuel - 1)))
                    .collect();
                self.mk_stored(new_rows)
            }
            _ => node,
        }
    }

    // ========================================================================
    // Parallel Yoneda / Parametric Bits, Translators & Dependent Elimination
    // ========================================================================

    /// Primary (parallel) Yoneda `bit0`: `λf. (f, 0)`.
    pub fn bit0(&mut self) -> NodeId {
        let vf = self.intro(VAR_F, IntroKind::Term, ZERO);
        let body = self.single(vf, ZERO);
        self.single(body, vf)
    }

    /// Primary (parallel) Yoneda `bit1`: `λf. (f, 1)`.
    pub fn bit1(&mut self) -> NodeId {
        let vf = self.intro(VAR_F, IntroKind::Term, ZERO);
        let body = self.single(vf, ONE);
        self.single(body, vf)
    }

    /// Sequential (curried Church) `bit0`: `λx0. λx1. x0`.
    pub fn bit0_seq(&mut self) -> NodeId {
        let x0 = self.intro(VAR_X0, IntroKind::Term, ZERO);
        let x1 = self.intro(VAR_X1, IntroKind::Term, ZERO);
        let inner = self.single(x0, x1);
        self.single(inner, x0)
    }

    /// Sequential (curried Church) `bit1`: `λx0. λx1. x1`.
    pub fn bit1_seq(&mut self) -> NodeId {
        let x0 = self.intro(VAR_X0, IntroKind::Term, ZERO);
        let x1 = self.intro(VAR_X1, IntroKind::Term, ZERO);
        let inner = self.single(x1, x1);
        self.single(inner, x0)
    }

    /// Parallel branch table `{(a, 0), (b, 1)}`.
    pub fn par_branches(&mut self, a: NodeId, b: NodeId) -> NodeId {
        self.mk_stored(vec![(a, ZERO), (b, ONE)])
    }

    /// Translate sequential Church bit to parallel Yoneda form: `λf. ((b_seq, (f, 0)), (f, 1))`.
    pub fn seq_to_par(&mut self, b_seq: NodeId) -> NodeId {
        let vf = self.intro(VAR_F, IntroKind::Term, ZERO);
        let f0 = self.single(vf, ZERO);
        let f1 = self.single(vf, ONE);
        let step1 = self.single(b_seq, f0);
        let body = self.single(step1, f1);
        self.single(body, vf)
    }

    /// Translate parallel Yoneda bit to sequential Church form: `λx0. λx1. (b_par, {(x0, 0), (x1, 1)})`.
    pub fn par_to_seq(&mut self, b_par: NodeId) -> NodeId {
        let x0 = self.intro(VAR_X0, IntroKind::Term, ZERO);
        let x1 = self.intro(VAR_X1, IntroKind::Term, ZERO);
        let tbl = self.par_branches(x0, x1);
        let body = self.single(b_par, tbl);
        let inner = self.single(body, x1);
        self.single(inner, x0)
    }

    /// Witness Yoneda naturality `g (b f) ≡ b (g ∘ f)` on fresh rigid `(g, a0, a1)`.
    pub fn check_bit_naturality(
        &mut self,
        scope: NodeId,
        mod_node: NodeId,
        b: NodeId,
    ) -> Option<NodeId> {
        let g = self.intro(VAR_NAT_G, IntroKind::Term, ZERO);
        let a0 = self.intro(VAR_NAT_A0, IntroKind::Term, ZERO);
        let a1 = self.intro(VAR_NAT_A1, IntroKind::Term, ZERO);
        let tbl = self.par_branches(a0, a1);
        let ga0 = self.single(g, a0);
        let ga1 = self.single(g, a1);
        let map_tbl = self.par_branches(ga0, ga1);
        let b_tbl = self.single(b, tbl);
        let lhs = self.single(g, b_tbl);
        let rhs = self.single(b, map_tbl);
        if self.conv_pure(scope, mod_node, lhs, rhs) {
            Some(self.norm_pure(lhs, 32))
        } else {
            None
        }
    }

    /// Full dependent elimination (`ind_bit`) derived from Yoneda + naturality + Cubical `coe`.
    pub fn ind_bit(
        &mut self,
        scope: NodeId,
        mod_node: NodeId,
        motive: NodeId,
        p0: NodeId,
        p1: NodeId,
        b: NodeId,
    ) -> Option<NodeId> {
        self.check_bit_naturality(scope, mod_node, b)?;
        let b0 = self.bit0();
        let b1 = self.bit1();
        let e0 = self.compose_pair(p0, b0);
        let e1 = self.compose_pair(p1, b1);
        let sigma_table = self.par_branches(e0, e1);
        let app = self.single(b, sigma_table);
        let chosen = self.norm_pure(app, 32);
        let idx = self.proj_fst(chosen)?;
        let val = self.proj_snd(chosen)?;
        let cap_i = self.native(CAP_INTERVAL);
        let dim_var = self.intro(DIM_IND_BIT, IntroKind::Dim, cap_i);
        let type_line = self.single(motive, dim_var);
        Some(self.coe(DIM_IND_BIT, type_line, idx, b, val))
    }

    // ========================================================================
    // Deterministic Pattern-Matching Resolver Trees (Specificity Subsumption)
    // ========================================================================

    fn match_pattern_aux(
        &self,
        fuel: u32,
        pat: NodeId,
        target: NodeId,
        acc: &[(u32, NodeId)],
    ) -> Option<Vec<(u32, NodeId)>> {
        if fuel == 0 {
            return None;
        }
        match self.get(pat)? {
            NodeData::Intro {
                id,
                kind: IntroKind::Term,
                ..
            } => {
                if let Some(&(_, prev)) = acc.iter().find(|&&(k, _)| k == *id) {
                    if prev == target {
                        Some(acc.to_vec())
                    } else {
                        None
                    }
                } else {
                    let mut next = acc.to_vec();
                    next.push((*id, target));
                    Some(next)
                }
            }
            NodeData::Stored(p_rows) if p_rows.len() == 1 => match self.get(target)? {
                NodeData::Stored(t_rows) if t_rows.len() == 1 => {
                    let acc1 = self.match_pattern_aux(fuel - 1, p_rows[0].0, t_rows[0].0, acc)?;
                    self.match_pattern_aux(fuel - 1, p_rows[0].1, t_rows[0].1, &acc1)
                }
                _ => None,
            },
            NodeData::Stored(p_rows) => match self.get(target)? {
                NodeData::Stored(t_rows) => {
                    self.match_row_lists(fuel - 1, p_rows, t_rows, acc)
                }
                _ => None,
            },
            _ => {
                if pat == target {
                    Some(acc.to_vec())
                } else {
                    None
                }
            }
        }
    }

    fn match_row_lists(
        &self,
        fuel: u32,
        p_rows: &[Expr],
        t_rows: &[Expr],
        acc: &[(u32, NodeId)],
    ) -> Option<Vec<(u32, NodeId)>> {
        let Some((&(p_l, p_r), p_rest)) = p_rows.split_first() else {
            return Some(acc.to_vec());
        };
        for &(t_l, t_r) in t_rows {
            if let Some(b1) = self.match_pattern_aux(fuel, p_l, t_l, acc) {
                if let Some(b2) = self.match_pattern_aux(fuel, p_r, t_r, &b1) {
                    if let Some(b3) = self.match_row_lists(fuel, p_rest, t_rows, &b2) {
                        return Some(b3);
                    }
                }
            }
        }
        None
    }

    /// Structural pattern match returning captured bindings as a canonical `Node` of `(val, introVar)`.
    pub fn match_pattern(&mut self, pat: NodeId, target: NodeId, fuel: u32) -> Option<NodeId> {
        let binds = self.match_pattern_aux(fuel, pat, target, &[])?;
        let mut rows = Vec::with_capacity(binds.len());
        for (vid, val) in binds {
            let var_node = self.intro(vid, IntroKind::Term, ZERO);
            rows.push((val, var_node));
        }
        Some(self.mk_stored(rows))
    }

    /// Pattern subsumption `p1 ≺ p2` (pure structural specificity, independent of set order).
    pub fn strictly_more_specific(&self, p1: NodeId, p2: NodeId) -> bool {
        self.match_pattern_aux(32, p2, p1, &[]).is_some()
            && self.match_pattern_aux(32, p1, p2, &[]).is_none()
    }

    /// Superposition resolver-tree dispatch (`resolve_all`):
    /// returns a canonical `Node` of ALL matching `(handler, bindings)` pairs
    /// (`ZERO` if none, 1 row if unique, `k` rows for a superposition of alternatives).
    pub fn resolve_all(&mut self, resolver_node: NodeId, target: NodeId, fuel: u32) -> NodeId {
        if fuel == 0 {
            return ZERO;
        }
        let rows = match self.get(resolver_node).cloned() {
            Some(NodeData::Stored(rows)) => rows,
            _ => return ZERO,
        };
        let mut out: Vec<Expr> = Vec::new();
        for (handler, pat) in rows {
            if let Some(binds) = self.match_pattern(pat, target, 32) {
                if matches!(self.get(handler), Some(NodeData::Stored(_))) {
                    let sub = self.resolve_all(handler, target, fuel - 1);
                    match self.get(sub).cloned() {
                        Some(NodeData::Stored(sub_rows)) if !sub_rows.is_empty() => {
                            out.extend(sub_rows);
                        }
                        _ => out.push((handler, binds)),
                    }
                } else {
                    out.push((handler, binds));
                }
            }
        }
        self.mk_stored(out)
    }

    pub fn conv_pure(&mut self, scope: NodeId, mod_node: NodeId, a: NodeId, b: NodeId) -> bool {
        let pure = self.native(CAP_MOD_PURE);
        if self.can_coerce(scope, mod_node, pure, 16).is_none() {
            return false;
        }
        self.norm_pure(a, 32) == self.norm_pure(b, 32)
    }

    fn ctx_has(&self, ctx: NodeId, ty: NodeId, term: NodeId) -> bool {
        match self.get(ctx) {
            Some(NodeData::Stored(rows)) => rows.binary_search(&(ty, term)).is_ok(),
            _ => false,
        }
    }

    /// Minimal core judgment checker `Γ ⊢ (ty, term)` under modality `mod_node`.
    pub fn check_row(
        &mut self,
        scope: NodeId,
        ctx: NodeId,
        mod_node: NodeId,
        ty: NodeId,
        term: NodeId,
        fuel: u32,
    ) -> Option<NodeId> {
        if fuel == 0 {
            return None;
        }
        let pure = self.native(CAP_MOD_PURE);
        let mod_witness = self.can_coerce(scope, mod_node, pure, 16)?;

        // Check composed Σ pair BEFORE normalizing outer pair so `ty_b` is instantiated
        // against the base VALUE `term_a`, not the base TYPE `ty_a`.
        match (self.get(ty).cloned(), self.get(term).cloned()) {
            (Some(NodeData::Stored(ty_rows)), Some(NodeData::Stored(term_rows)))
                if ty_rows.len() == 1 && term_rows.len() == 1 =>
            {
                if self.ctx_has(ctx, ty, term) {
                    let row = self.single(ty, term);
                    return Some(self.compose_pair(row, mod_witness));
                }
                if ty == ONE && term == ONE {
                    return Some(self.compose_pair(ONE, mod_witness));
                }
                let (ty_b, ty_a) = ty_rows[0];
                let (term_b, term_a) = term_rows[0];
                let deriv_a = self.check_row(scope, ctx, mod_node, ty_a, term_a, fuel - 1)?;
                let applied = self.single(ty_b, term_a);
                let resolved = self.norm_pure(applied, 16);
                let fiber_ty = if resolved == applied { ty_b } else { resolved };
                let deriv_b = self.check_row(scope, ctx, mod_node, fiber_ty, term_b, fuel - 1)?;
                Some(self.compose_pair(deriv_b, deriv_a))
            }
            _ => {
                let ty_n = self.norm_pure(ty, 16);
                let term_n = self.norm_pure(term, 16);
                if self.ctx_has(ctx, ty_n, term_n) {
                    let row = self.single(ty_n, term_n);
                    Some(self.compose_pair(row, mod_witness))
                } else if ty_n == ONE && term_n == ONE {
                    Some(self.compose_pair(ONE, mod_witness))
                } else {
                    None
                }
            }
        }
    }

    /// Check a Cubical path `body` (free over `dim_id`) against `Path_{ty_line}(a, b)`.
    pub fn check_path(
        &mut self,
        scope: NodeId,
        ctx: NodeId,
        mod_node: NodeId,
        dim_id: u32,
        ty_line: NodeId,
        a: NodeId,
        b: NodeId,
        body: NodeId,
    ) -> Option<NodeId> {
        let cap_i = self.native(CAP_INTERVAL);
        let dim_var = self.intro(dim_id, IntroKind::Dim, cap_i);
        let ctx_ext = self.attach(ctx, cap_i, dim_var);
        let interior = self.check_row(scope, ctx_ext, mod_node, ty_line, body, 32)?;
        let p0 = self.path_at_zero(dim_id, body);
        let p1 = self.path_at_one(dim_id, body);
        if !self.conv_pure(scope, mod_node, p0, a) || !self.conv_pure(scope, mod_node, p1, b) {
            return None;
        }
        let endpoints = self.single(p1, p0);
        Some(self.compose_pair(interior, endpoints))
    }

    /// Mirrors `FosKernel.selfTest` in `shared/kernel.lean`.
    pub fn self_test(&mut self) -> bool {
        let scope = self.root_scope();
        let mod_pure = self.native(CAP_MOD_PURE);
        let mod_eval = self.native(CAP_MOD_EVAL);
        let mod_linear = self.native(CAP_MOD_LINEAR_EVAL);

        if self.can_coerce(scope, mod_pure, mod_eval, 16).is_none() {
            return false;
        }
        if self.can_coerce(scope, mod_eval, mod_pure, 16).is_some() {
            return false;
        }
        if self.can_coerce(scope, mod_linear, mod_eval, 16).is_none() {
            return false;
        }
        if self.can_coerce(scope, mod_eval, mod_linear, 16).is_some() {
            return false;
        }

        let nat_ty = self.native(100);
        let vec_cap = self.native(101);
        let fin_cap = self.native(102);
        let n3 = self.nat_node(3);
        let v = self.native(200);
        let i2 = self.nat_node(2);

        let n_var = self.intro(42, IntroKind::Term, nat_ty);
        let vec_n = self.single(vec_cap, n_var);
        let vec_family = self.single(vec_n, n_var);
        let vec3_ty = self.single(vec_cap, n3);
        let fin3_ty = self.single(fin_cap, n3);

        let ctx = self.mk_stored(vec![(nat_ty, n3), (vec3_ty, v), (fin3_ty, i2)]);

        // Dependent Σ pair: (VecFamily, Nat) checked on (v, 3)
        let dep_ty12 = self.compose_pair(vec_family, nat_ty);
        let val12 = self.compose_pair(v, n3);
        if self.check_row(scope, ctx, mod_pure, dep_ty12, val12, 32).is_none() {
            return false;
        }

        // 3-tuple built purely from nested binary (L, R) pairs
        let ty123 = self.compose_pair(fin3_ty, dep_ty12);
        let val123 = self.compose_pair(i2, val12);
        if self.check_row(scope, ctx, mod_pure, ty123, val123, 32).is_none() {
            return false;
        }

        // Effectful `eval` modality must be rejected by `check_row`
        if self.check_row(scope, ctx, mod_eval, ty123, val123, 32).is_some() {
            return false;
        }

        // Constant Cubical path (refl) over dimension 0
        if self
            .check_path(scope, ctx, mod_pure, 0, nat_ty, n3, n3, n3)
            .is_none()
        {
            return false;
        }

        // `coe` along a constant type line returns the value unchanged
        if self.coe(0, nat_ty, ZERO, ONE, n3) != n3 {
            return false;
        }

        // Diagonal pair and sum non-collapse invariants
        let diag = self.compose_pair(n3, n3);
        if self.proj_fst(diag) != Some(n3) || self.proj_snd(diag) != Some(n3) {
            return false;
        }
        if self.inl(n3) == self.inr(n3) {
            return false;
        }

        // Parallel Yoneda bits, naturality witnessing, dependent elimination, and seq↔par translation
        let b0 = self.bit0();
        let b1 = self.bit1();
        let branches = self.par_branches(n3, i2);
        let app0 = self.single(b0, branches);
        let app1 = self.single(b1, branches);
        if self.norm_pure(app0, 16) != n3 || self.norm_pure(app1, 16) != i2 {
            return false;
        }
        if self.check_bit_naturality(scope, mod_pure, b0).is_none()
            || self.check_bit_naturality(scope, mod_pure, b1).is_none()
        {
            return false;
        }
        if self.ind_bit(scope, mod_pure, vec_family, v, i2, b0) != Some(v)
            || self.ind_bit(scope, mod_pure, vec_family, v, i2, b1) != Some(i2)
        {
            return false;
        }
        let b0_seq = self.bit0_seq();
        let s2p = self.seq_to_par(b0_seq);
        let s2p_app = self.single(s2p, branches);
        if self.norm_pure(s2p_app, 32) != n3 {
            return false;
        }
        let p2s = self.par_to_seq(b1);
        let p2s_1 = self.single(p2s, n3);
        let p2s_2 = self.single(p2s_1, i2);
        if self.norm_pure(p2s_2, 32) != i2 {
            return false;
        }

        // Superposition pattern-matching resolver tree: returns ALL matching `(handler, bindings)`
        let cap_cid = self.native(CAP_CID);
        let h_wild = self.native(500);
        let h_cid = self.native(501);
        let h_pin = self.native(502);
        let pat_wild = self.intro(700, IntroKind::Term, ZERO);
        let v701 = self.intro(701, IntroKind::Term, ZERO);
        let pat_cid = self.single(cap_cid, v701);
        let pat_pin = self.single(cap_cid, n3);
        let res_a = self.mk_stored(vec![(h_wild, pat_wild), (h_cid, pat_cid), (h_pin, pat_pin)]);
        let res_b = self.mk_stored(vec![(h_pin, pat_pin), (h_wild, pat_wild), (h_cid, pat_cid)]);
        if res_a != res_b {
            return false;
        }
        let target_pin = self.single(cap_cid, n3);
        let target_gen = self.single(cap_cid, i2);
        let m_pin = self.resolve_all(res_a, target_pin, 16);
        let m_gen = self.resolve_all(res_a, target_gen, 16);
        let m_wild = self.resolve_all(res_a, v, 16);
        if !matches!(self.get(m_pin), Some(NodeData::Stored(r)) if r.len() == 3) {
            return false;
        }
        if !matches!(self.get(m_gen), Some(NodeData::Stored(r)) if r.len() == 2) {
            return false;
        }
        if !matches!(self.get(m_wild), Some(NodeData::Stored(r)) if r.len() == 1 && r[0].0 == h_wild) {
            return false;
        }
        let v702 = self.intro(702, IntroKind::Term, ZERO);
        let v703 = self.intro(703, IntroKind::Term, ZERO);
        let ov_p1 = self.single(n3, v702);
        let ov_p2 = self.single(v703, i2);
        let ov_tree = self.mk_stored(vec![(h_cid, ov_p1), (h_pin, ov_p2)]);
        let ov_target = self.single(n3, i2);
        let m_ov = self.resolve_all(ov_tree, ov_target, 16);
        if !matches!(self.get(m_ov), Some(NodeData::Stored(r)) if r.len() == 2) {
            return false;
        }

        true
    }
}

impl Default for Kernel {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================================
// WASM / C ABI Export Surface (zero external dependencies)
// ============================================================================

static GLOBAL_KERNEL: OnceLock<Mutex<Kernel>> = OnceLock::new();

fn with_kernel<R>(f: impl FnOnce(&mut Kernel) -> R) -> R {
    let lock = GLOBAL_KERNEL.get_or_init(|| Mutex::new(Kernel::new()));
    let mut guard = lock.lock().expect("kernel lock poisoned");
    f(&mut guard)
}

#[no_mangle]
pub extern "C" fn fos_init() {
    with_kernel(|k| *k = Kernel::new());
}

#[no_mangle]
pub extern "C" fn fos_zero() -> u32 {
    ZERO
}

#[no_mangle]
pub extern "C" fn fos_one() -> u32 {
    ONE
}

#[no_mangle]
pub extern "C" fn fos_attach(node: u32, left: u32, right: u32) -> u32 {
    with_kernel(|k| k.attach(node, left, right))
}

#[no_mangle]
pub extern "C" fn fos_single(left: u32, right: u32) -> u32 {
    with_kernel(|k| k.single(left, right))
}

#[no_mangle]
pub extern "C" fn fos_proj_fst(node: u32) -> i32 {
    with_kernel(|k| k.proj_fst(node).map(|id| id as i32).unwrap_or(-1))
}

#[no_mangle]
pub extern "C" fn fos_proj_snd(node: u32) -> i32 {
    with_kernel(|k| k.proj_snd(node).map(|id| id as i32).unwrap_or(-1))
}

#[no_mangle]
pub extern "C" fn fos_inl(a: u32) -> u32 {
    with_kernel(|k| k.inl(a))
}

#[no_mangle]
pub extern "C" fn fos_inr(b: u32) -> u32 {
    with_kernel(|k| k.inr(b))
}

#[no_mangle]
pub extern "C" fn fos_nat(n: u32) -> u32 {
    with_kernel(|k| k.nat_node(n))
}

#[no_mangle]
pub extern "C" fn fos_nat_value(node: u32) -> i32 {
    with_kernel(|k| k.nat_value(node).map(|v| v as i32).unwrap_or(-1))
}

#[no_mangle]
pub extern "C" fn fos_bit0() -> u32 {
    with_kernel(|k| k.bit0())
}

#[no_mangle]
pub extern "C" fn fos_bit1() -> u32 {
    with_kernel(|k| k.bit1())
}

#[no_mangle]
pub extern "C" fn fos_bit0_seq() -> u32 {
    with_kernel(|k| k.bit0_seq())
}

#[no_mangle]
pub extern "C" fn fos_bit1_seq() -> u32 {
    with_kernel(|k| k.bit1_seq())
}

#[no_mangle]
pub extern "C" fn fos_par_branches(a: u32, b: u32) -> u32 {
    with_kernel(|k| k.par_branches(a, b))
}

#[no_mangle]
pub extern "C" fn fos_seq_to_par(b_seq: u32) -> u32 {
    with_kernel(|k| k.seq_to_par(b_seq))
}

#[no_mangle]
pub extern "C" fn fos_par_to_seq(b_par: u32) -> u32 {
    with_kernel(|k| k.par_to_seq(b_par))
}

#[no_mangle]
pub extern "C" fn fos_check_bit_naturality(scope: u32, mod_node: u32, b: u32) -> i32 {
    with_kernel(|k| {
        k.check_bit_naturality(scope, mod_node, b)
            .map(|id| id as i32)
            .unwrap_or(-1)
    })
}

#[no_mangle]
pub extern "C" fn fos_ind_bit(
    scope: u32,
    mod_node: u32,
    motive: u32,
    p0: u32,
    p1: u32,
    b: u32,
) -> i32 {
    with_kernel(|k| {
        k.ind_bit(scope, mod_node, motive, p0, p1, b)
            .map(|id| id as i32)
            .unwrap_or(-1)
    })
}

#[no_mangle]
pub extern "C" fn fos_match_pattern(pat: u32, target: u32) -> i32 {
    with_kernel(|k| {
        k.match_pattern(pat, target, 32)
            .map(|id| id as i32)
            .unwrap_or(-1)
    })
}

#[no_mangle]
pub extern "C" fn fos_strictly_more_specific(p1: u32, p2: u32) -> u32 {
    with_kernel(|k| u32::from(k.strictly_more_specific(p1, p2)))
}

/// Returns the canonical `NodeId` (set) of ALL matching `(handler, bindings)` pairs
/// (`ZERO` if none, 1 row if unique, `k` rows for a superposition of alternatives).
#[no_mangle]
pub extern "C" fn fos_resolve_all(tree: u32, target: u32) -> u32 {
    with_kernel(|k| k.resolve_all(tree, target, 16))
}

#[no_mangle]
pub extern "C" fn fos_intro(id: u32, kind: u32, ty: u32) -> u32 {
    let k = if kind == 1 {
        IntroKind::Dim
    } else {
        IntroKind::Term
    };
    with_kernel(|kernel| kernel.intro(id, k, ty))
}

#[no_mangle]
pub extern "C" fn fos_native(cap_id: u32) -> u32 {
    with_kernel(|k| k.native(cap_id))
}

#[no_mangle]
pub extern "C" fn fos_can_case_split(node: u32) -> u32 {
    with_kernel(|k| u32::from(k.can_case_split(node)))
}

#[no_mangle]
pub extern "C" fn fos_rank(node: u32) -> u32 {
    with_kernel(|k| k.rank(node))
}

#[no_mangle]
pub extern "C" fn fos_subst(var_id: u32, val: u32, target: u32) -> u32 {
    with_kernel(|k| k.subst(var_id, val, target))
}

#[no_mangle]
pub extern "C" fn fos_path_at_zero(dim_id: u32, body: u32) -> u32 {
    with_kernel(|k| k.path_at_zero(dim_id, body))
}

#[no_mangle]
pub extern "C" fn fos_path_at_one(dim_id: u32, body: u32) -> u32 {
    with_kernel(|k| k.path_at_one(dim_id, body))
}

#[no_mangle]
pub extern "C" fn fos_root_scope() -> u32 {
    with_kernel(|k| k.root_scope())
}

#[no_mangle]
pub extern "C" fn fos_can_coerce(scope: u32, from_mod: u32, to_mod: u32) -> i32 {
    with_kernel(|k| {
        k.can_coerce(scope, from_mod, to_mod, 16)
            .map(|id| id as i32)
            .unwrap_or(-1)
    })
}

#[no_mangle]
pub extern "C" fn fos_norm_pure(node: u32, fuel: u32) -> u32 {
    with_kernel(|k| k.norm_pure(node, fuel))
}

#[no_mangle]
pub extern "C" fn fos_conv_pure(scope: u32, mod_node: u32, a: u32, b: u32) -> u32 {
    with_kernel(|k| u32::from(k.conv_pure(scope, mod_node, a, b)))
}

#[no_mangle]
pub extern "C" fn fos_check_row(
    scope: u32,
    ctx: u32,
    mod_node: u32,
    ty: u32,
    term: u32,
) -> i32 {
    with_kernel(|k| {
        k.check_row(scope, ctx, mod_node, ty, term, 32)
            .map(|id| id as i32)
            .unwrap_or(-1)
    })
}

#[no_mangle]
pub extern "C" fn fos_check_path(
    scope: u32,
    ctx: u32,
    mod_node: u32,
    dim_id: u32,
    ty_line: u32,
    a: u32,
    b: u32,
    body: u32,
) -> i32 {
    with_kernel(|k| {
        k.check_path(scope, ctx, mod_node, dim_id, ty_line, a, b, body)
            .map(|id| id as i32)
            .unwrap_or(-1)
    })
}

#[no_mangle]
pub extern "C" fn fos_coe(dim_id: u32, type_line: u32, r: u32, s: u32, val: u32) -> u32 {
    with_kernel(|k| k.coe(dim_id, type_line, r, s, val))
}

#[no_mangle]
pub extern "C" fn fos_hcomp(dim_id: u32, ty: u32, base: u32, walls: u32) -> u32 {
    with_kernel(|k| k.hcomp(dim_id, ty, base, walls))
}

#[no_mangle]
pub extern "C" fn fos_row_count(node: u32) -> u32 {
    with_kernel(|k| match k.get(node) {
        Some(NodeData::Stored(rows)) => rows.len() as u32,
        _ => 0,
    })
}

#[no_mangle]
pub extern "C" fn fos_row_left(node: u32, idx: u32) -> i32 {
    with_kernel(|k| match k.get(node) {
        Some(NodeData::Stored(rows)) => rows.get(idx as usize).map(|r| r.0 as i32).unwrap_or(-1),
        _ => -1,
    })
}

#[no_mangle]
pub extern "C" fn fos_row_right(node: u32, idx: u32) -> i32 {
    with_kernel(|k| match k.get(node) {
        Some(NodeData::Stored(rows)) => rows.get(idx as usize).map(|r| r.1 as i32).unwrap_or(-1),
        _ => -1,
    })
}

#[no_mangle]
pub extern "C" fn fos_kernel_self_test() -> u32 {
    with_kernel(|k| u32::from(k.self_test()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lean_parity_self_test() {
        let mut k = Kernel::new();
        assert!(k.self_test());
    }

    #[test]
    fn set_order_independence_and_dedup() {
        let mut k = Kernel::new();
        let a = k.nat_node(1);
        let b = k.nat_node(2);
        let n1a = k.attach(ZERO, a, b);
        let n1 = k.attach(n1a, b, a);
        let n2a = k.attach(ZERO, b, a);
        let n2 = k.attach(n2a, a, b);
        let n3 = k.attach(n1, a, b);
        assert_eq!(n1, n2);
        assert_eq!(n1, n3);
    }

    #[test]
    fn dim_refuses_case_split() {
        let mut k = Kernel::new();
        let cap_i = k.native(CAP_INTERVAL);
        let dim = k.intro(0, IntroKind::Dim, cap_i);
        let term = k.intro(0, IntroKind::Term, cap_i);
        assert!(!k.can_case_split(dim));
        assert!(k.can_case_split(term));
    }

    #[test]
    fn coe_on_composed_sigma() {
        let mut k = Kernel::new();
        let cap_i = k.native(CAP_INTERVAL);
        let dim = k.intro(7, IntroKind::Dim, cap_i);
        let ty_line = k.compose_pair(dim, dim);
        let pair = k.compose_pair(ONE, ZERO);
        // coe r r v = v
        assert_eq!(k.coe(7, ty_line, ZERO, ZERO, pair), pair);
        // coe along non-constant line on composed pair produces a composed pair of coerced components
        let res = k.coe(7, ty_line, ZERO, ONE, pair);
        assert!(k.proj_fst(res).is_some());
        assert!(k.proj_snd(res).is_some());
    }
}
