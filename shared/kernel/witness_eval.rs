//! FOS Witness-Preserving 5-Rule Evaluator — Additive Stage 3 Companion Module
//!
//! Independently selectable companion to `shared/kernel/kernel.rs` (zero modifications to
//! existing `Kernel` behavior or WASM exports). Direct mirror of:
//!   - `shared/kernel/FosSemantics.lean`
//!   - `shared/kernel/FosFinite.lean`
//!
//! ## Audit of Rust Operations Without a Direct Verified Lean Definition
//! Every semantic rule (`eval_step`, `check_coherent`, `check_upper_bounds`, `check_lower_bounds`,
//! `eval_classified`, `is_var_ref_node`, `is_inconsistent_workspace`) mirrors `FosFinite.lean` 1-to-1.
//! The following Rust-only operational / representation layers are NOT formally proved in Lean:
//!   1. `DagArena` hash-consing table (`BTreeMap<Vec<(DagId, DagId)>, DagId>`) — structural sharing
//!      optimization replacing tree-allocated `FNode`; preserves exact ordered row lists.
//!   2. `try_ackermann_encode` (`u128` checked overflow) — bounded machine-integer version of
//!      `FosFinite.FinCore` unbounded `Nat` Ackermann bitmask encoding.
//!   3. `to_sexp` / `parse_sexp` — wire serialization for the Lean-vs-Rust differential harness.
//!   4. `canonical_witness_sigs` — `BTreeMap` multiset canonicalization for trace-quotient comparison
//!      (sound against `ftraceEq_preserves_evCount`, but the `BTreeMap` sort itself is Rust-only).
//!   5. `LinearPolicyMap` (`BTreeMap<(DagId, DagId), ResourceBounds>`) — finite map lookup
//!      implementing Lean's function-typed `LinearPolicy := FNode -> FNode -> Option ResourceBounds`.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::hash::{BuildHasherDefault, Hasher};

/// Zero-dependency, 100% deterministic, WASM-safe FNV-1a hasher (`RandomState` avoids OS entropy on wasm32).
#[derive(Default)]
pub struct FnvHasher(u64);

impl Hasher for FnvHasher {
    #[inline]
    fn finish(&self) -> u64 {
        self.0 ^ 0xcbf29ce484222325
    }
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        let mut h = self.0 ^ 0xcbf29ce484222325;
        for &b in bytes {
            h ^= b as u64;
            h = h.wrapping_mul(0x100000001b3);
        }
        self.0 = h ^ 0xcbf29ce484222325;
    }
}

pub type FnvBuildHasher = BuildHasherDefault<FnvHasher>;
pub type FnvMap<K, V> = HashMap<K, V, FnvBuildHasher>;
pub type FnvSet<K> = HashSet<K, FnvBuildHasher>;

pub type DagId = u32;

pub const DAG_ZERO: DagId = 0;
pub const DAG_ONE: DagId = 1;
pub const DAG_SCOPE_KEY: DagId = 2;

/// Hash-consed DAG arena preserving ordered, multiplicity-bearing row lists `Vec<(DagId, DagId)>`.
/// Separates the **structural cache** (immutable node-content metadata: `f_index_val`,
/// `has_unresolved`) from the **evaluation cache** (`ParamEvalCache`).
#[derive(Clone, Debug)]
pub struct DagArena {
    nodes: Vec<Vec<(DagId, DagId)>>,
    intern: FnvMap<Vec<(DagId, DagId)>, DagId>,
    // Structural cache: computed once per interned DagId in O(rows.len())
    f_index_val: Vec<Option<usize>>,
    has_unresolved: Vec<bool>,
}

impl Default for DagArena {
    fn default() -> Self {
        Self::new()
    }
}

impl DagArena {
    pub fn new() -> Self {
        let mut a = Self {
            nodes: Vec::new(),
            intern: FnvMap::default(),
            f_index_val: Vec::new(),
            has_unresolved: Vec::new(),
        };
        let z = a.mk_rows(vec![]);
        debug_assert_eq!(z, DAG_ZERO);
        let o = a.mk_rows(vec![(DAG_ZERO, DAG_ZERO)]);
        debug_assert_eq!(o, DAG_ONE);
        let sk = a.mk_rows(vec![(DAG_ONE, DAG_ZERO)]);
        debug_assert_eq!(sk, DAG_SCOPE_KEY);
        a
    }

    pub fn node_count(&self) -> usize {
        self.nodes.len()
    }

    pub fn mk_rows(&mut self, rows: Vec<(DagId, DagId)>) -> DagId {
        if let Some(&id) = self.intern.get(&rows) {
            return id;
        }
        let id = self.nodes.len() as DagId;
        // O(1) structural cache update (children are strictly smaller DagIds already interned)
        let f_idx = if rows.is_empty() {
            Some(0)
        } else if rows.len() == 1 && rows[0].0 == DAG_ZERO {
            self.f_index_val[rows[0].1 as usize].map(|k| k + 1)
        } else {
            None
        };
        let is_var_self = rows.len() == 1
            && self.f_index_val[rows[0].0 as usize].is_some()
            && self.f_index_val[rows[0].1 as usize].is_none()
            && rows[0].1 != DAG_SCOPE_KEY;
        let has_unres = is_var_self
            || rows
                .iter()
                .any(|&(l, r)| self.has_unresolved[l as usize] || self.has_unresolved[r as usize]);

        self.f_index_val.push(f_idx);
        self.has_unresolved.push(has_unres);
        self.nodes.push(rows.clone());
        self.intern.insert(rows, id);
        id
    }

    pub fn rows(&self, id: DagId) -> &[(DagId, DagId)] {
        &self.nodes[id as usize]
    }

    pub fn row(&mut self, l: DagId, r: DagId) -> DagId {
        self.mk_rows(vec![(l, r)])
    }

    pub fn f_index(&mut self, n: usize) -> DagId {
        let mut cur = DAG_ZERO;
        for _ in 0..n {
            cur = self.row(DAG_ZERO, cur);
        }
        cur
    }

    #[inline]
    pub fn decode_f_index(&self, id: DagId) -> Option<usize> {
        self.f_index_val[id as usize]
    }

    pub fn f_pair(&mut self, a: DagId, b: DagId) -> DagId {
        let i0 = self.f_index(0);
        let i1 = self.f_index(1);
        self.mk_rows(vec![(a, i0), (b, i1)])
    }

    pub fn f_var_ref(&mut self, depth: usize, slot: DagId) -> DagId {
        let d = self.f_index(depth);
        self.row(d, slot)
    }

    #[inline]
    pub fn decode_f_var_ref(&self, id: DagId) -> Option<(usize, DagId)> {
        let rs = self.rows(id);
        if rs.len() == 1 {
            let d = self.f_index_val[rs[0].0 as usize]?;
            return Some((d, rs[0].1));
        }
        None
    }

    /// Guarded variable-reference decoder (`FosFinite.decodeVarSlot` 1-to-1 mirror):
    /// returns `Some((d, slot))` ONLY for genuine variable references (`f_var_ref(d, slot)`
    /// with non-index `slot` and `slot != DAG_SCOPE_KEY`), preventing ordinary atomic nodes
    /// `row(f_index(d), f_index(k))` from colliding on `HitEvent.slot`.
    #[inline]
    pub fn decode_var_slot(&self, id: DagId) -> Option<(usize, DagId)> {
        let (d, slot) = self.decode_f_var_ref(id)?;
        if self.f_index_val[slot as usize].is_none() && slot != DAG_SCOPE_KEY {
            Some((d, slot))
        } else {
            None
        }
    }

    pub fn scope_node(&mut self, body: DagId) -> DagId {
        self.row(body, DAG_SCOPE_KEY)
    }

    /// Unified context-relative projection (`FosFinite.fProj`):
    /// unifies lexical variables (`ctx = f_index(d)`), capability handlers (`ctx = f_index(d)`),
    /// entity attributes (`ctx = entity`), and DB columns (`ctx = rec`).
    pub fn f_proj(&mut self, ctx: DagId, attr: DagId) -> DagId {
        self.row(ctx, attr)
    }

    #[inline]
    pub fn is_var_ref_node(&self, id: DagId) -> bool {
        self.decode_var_slot(id).is_some()
    }

    #[inline]
    pub fn has_unresolved_var(&self, id: DagId) -> bool {
        self.has_unresolved[id as usize]
    }

    /// Checked Ackermann bitmask encoding (`FosFinite.FinCore` mirror).
    /// Returns `None` when bit position exceeds `u128` (`>= 128`), demonstrating
    /// why hash-consed `DagArena` is essential for deep production graphs.
    pub fn try_ackermann_encode(&self, id: DagId) -> Option<u128> {
        let mut acc: u128 = 0;
        for &(l, r) in self.rows(id) {
            let cl = self.try_ackermann_encode(l)?;
            let cr = self.try_ackermann_encode(r)?;
            let shift: u32 = cl.try_into().ok()?;
            let pow2 = 1u128.checked_shl(shift)?;
            let pair = (2u128.checked_mul(cr)?.checked_add(1)?)
                .checked_mul(pow2)?
                .checked_sub(1)?;
            let bit_pos: u32 = pair.try_into().ok()?;
            let mask = 1u128.checked_shl(bit_pos)?;
            acc |= mask;
        }
        Some(acc)
    }

    /// Canonical S-expression string matching `LeanOracle.fnodeToSexp`.
    pub fn to_sexp(&self, id: DagId) -> String {
        let parts: Vec<String> = self
            .rows(id)
            .iter()
            .map(|&(l, r)| format!("({},{})", self.to_sexp(l), self.to_sexp(r)))
            .collect();
        format!("[{}]", parts.join(";"))
    }

    /// Parse canonical S-expression `[ (l,r); ... ]` into a hash-consed `DagId`.
    pub fn parse_sexp(&mut self, input: &str) -> Result<DagId, String> {
        let bytes = input.as_bytes();
        let (id, pos) = self.parse_node(bytes, 0)?;
        if pos != bytes.len() {
            return Err(format!("trailing bytes at offset {}", pos));
        }
        Ok(id)
    }

    fn parse_node(&mut self, b: &[u8], mut pos: usize) -> Result<(DagId, usize), String> {
        if b.get(pos) != Some(&b'[') {
            return Err(format!("expected '[' at {}", pos));
        }
        pos += 1;
        let mut rows = Vec::new();
        if b.get(pos) == Some(&b']') {
            return Ok((self.mk_rows(rows), pos + 1));
        }
        loop {
            if b.get(pos) != Some(&b'(') {
                return Err(format!("expected '(' at {}", pos));
            }
            pos += 1;
            let (l, p1) = self.parse_node(b, pos)?;
            if b.get(p1) != Some(&b',') {
                return Err(format!("expected ',' at {}", p1));
            }
            let (r, p2) = self.parse_node(b, p1 + 1)?;
            if b.get(p2) != Some(&b')') {
                return Err(format!("expected ')' at {}", p2));
            }
            rows.push((l, r));
            pos = p2 + 1;
            match b.get(pos) {
                Some(&b';') => pos += 1,
                Some(&b']') => return Ok((self.mk_rows(rows), pos + 1)),
                _ => return Err(format!("expected ';' or ']' at {}", pos)),
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum ScopeStep {
    RowL(usize),
    RowR(usize),
    ChainProj(usize),
    ChainHead(usize),
}

pub type ScopePath = Vec<ScopeStep>;

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct HitEvent {
    pub act_path: ScopePath,
    pub env: DagId,
    pub slot: DagId,
    pub row_idx: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TraceOut {
    pub out: DagId,
    pub events: Vec<HitEvent>,
}

/// Exact resource bounds separating incremental upper bounds (`max_use`, prefix-closed)
/// from terminal lower-bound obligations (`min_use`, checked only at completion).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ResourceBounds {
    pub min_use: usize,
    pub max_use: Option<usize>,
}

impl ResourceBounds {
    pub const fn exact(n: usize) -> Self {
        Self {
            min_use: n,
            max_use: Some(n),
        }
    }

    pub const fn at_most(n: usize) -> Self {
        Self {
            min_use: 0,
            max_use: Some(n),
        }
    }
}

pub type LinearPolicyMap = BTreeMap<(DagId, DagId), ResourceBounds>;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EvalStatus {
    Terminated(Vec<TraceOut>),
    Suspended(Vec<TraceOut>),
    BudgetExhausted(Vec<TraceOut>),
    RejectedByConstraints,
    InconsistentWorkspace,
}

impl EvalStatus {
    pub fn tag(&self) -> &'static str {
        match self {
            EvalStatus::Terminated(_) => "terminated",
            EvalStatus::Suspended(_) => "suspended",
            EvalStatus::BudgetExhausted(_) => "budgetExhausted",
            EvalStatus::RejectedByConstraints => "rejectedByConstraints",
            EvalStatus::InconsistentWorkspace => "inconsistentWorkspace",
        }
    }
}

fn resolve_act(stack: &[ScopePath], d: usize) -> ScopePath {
    stack.get(d).cloned().unwrap_or_default()
}

pub fn count_env_slot(evs: &[HitEvent], env: DagId, slot: DagId) -> usize {
    evs.iter().filter(|e| e.env == env && e.slot == slot).count()
}

/// Prefix-closed path-scoped selection coherence (`FosFinite.checkCoherent`).
pub fn check_coherent(evs: &[HitEvent]) -> bool {
    for (idx, e1) in evs.iter().enumerate() {
        for e2 in &evs[idx + 1..] {
            if e1.act_path == e2.act_path && e1.env == e2.env && e1.slot == e2.slot {
                if e1.row_idx != e2.row_idx {
                    return false;
                }
            }
        }
    }
    true
}

/// Prefix-closed incremental upper-bound check (`FosFinite.checkUpperBounds`).
pub fn check_upper_bounds(pol: &LinearPolicyMap, evs: &[HitEvent]) -> bool {
    for ev in evs {
        if let Some(bounds) = pol.get(&(ev.env, ev.slot)) {
            if let Some(cap) = bounds.max_use {
                if count_env_slot(evs, ev.env, ev.slot) > cap {
                    return false;
                }
            }
        }
    }
    true
}

/// Non-prefix-closed terminal lower-bound / exact-linearity check (`FosFinite.checkLowerBounds`).
pub fn check_lower_bounds(
    pol: &LinearPolicyMap,
    obligations: &[(DagId, DagId)],
    evs: &[HitEvent],
) -> bool {
    for &(env, slot) in obligations {
        if let Some(bounds) = pol.get(&(env, slot)) {
            if count_env_slot(evs, env, slot) < bounds.min_use {
                return false;
            }
        }
    }
    true
}

pub fn is_inconsistent_workspace(arena: &DagArena, functional_slots: &[DagId], env: DagId) -> bool {
    for &slot in functional_slots {
        let mut vals: Vec<DagId> = Vec::new();
        for &(l, r) in arena.rows(env) {
            if r == slot && !vals.contains(&l) {
                vals.push(l);
            }
        }
        if vals.len() > 1 {
            return true;
        }
    }
    false
}

/// Single-step 5-rule evaluator (`hit`, `id`, `chain`, `rowLeft`, `rowRight`),
/// mirroring `FosFinite.evalStepData` 1-to-1.
pub fn eval_step(
    arena: &mut DagArena,
    depth: usize,
    pfx: &ScopePath,
    stack: &[ScopePath],
    env: DagId,
    x: DagId,
) -> Vec<TraceOut> {
    let mut out = Vec::new();
    let env_rows: Vec<(DagId, DagId)> = arena.rows(env).to_vec();

    // 1. `hit` & 2. `id`
    for (i, &(l, r)) in env_rows.iter().enumerate() {
        if r == x {
            let (act_path, slot) = match arena.decode_var_slot(x) {
                Some((d, s)) => (resolve_act(stack, d), s),
                None => (stack.first().cloned().unwrap_or_default(), x),
            };
            out.push(TraceOut {
                out: l,
                events: vec![HitEvent {
                    act_path,
                    env,
                    slot,
                    row_idx: i,
                }],
            });
        }
        if l == DAG_ZERO && r == DAG_ZERO {
            out.push(TraceOut {
                out: x,
                events: vec![],
            });
        }
    }

    // 3. `chain`
    if depth > 0 {
        for (i, &(head, proj)) in env_rows.iter().enumerate() {
            let mut p1 = pfx.clone();
            p1.push(ScopeStep::ChainProj(i));
            let mut st1 = Vec::with_capacity(stack.len() + 1);
            st1.push(p1.clone());
            st1.extend_from_slice(stack);

            let mut p2 = pfx.clone();
            p2.push(ScopeStep::ChainHead(i));
            let mut st2 = Vec::with_capacity(stack.len() + 1);
            st2.push(p2.clone());
            st2.extend_from_slice(stack);

            for t1 in eval_step(arena, depth - 1, &p1, &st1, proj, x) {
                for t2 in eval_step(arena, depth - 1, &p2, &st2, head, t1.out) {
                    let mut events = t1.events.clone();
                    events.extend(t2.events);
                    out.push(TraceOut {
                        out: t2.out,
                        events,
                    });
                }
            }
        }
    }

    // 4. `rowLeft` & 5. `rowRight`
    let x_rows: Vec<(DagId, DagId)> = arena.rows(x).to_vec();
    for (k, &(l, r)) in x_rows.iter().enumerate() {
        let mut p_l = pfx.clone();
        p_l.push(ScopeStep::RowL(k));
        let st_l = if r == DAG_SCOPE_KEY {
            let mut st = Vec::with_capacity(stack.len() + 1);
            st.push(p_l.clone());
            st.extend_from_slice(stack);
            st
        } else {
            stack.to_vec()
        };
        for tl in eval_step(arena, depth, &p_l, &st_l, env, l) {
            let mut next_rows = x_rows.clone();
            next_rows[k] = (tl.out, r);
            let next_id = arena.mk_rows(next_rows);
            out.push(TraceOut {
                out: next_id,
                events: tl.events,
            });
        }

        let mut p_r = pfx.clone();
        p_r.push(ScopeStep::RowR(k));
        for tr in eval_step(arena, depth, &p_r, stack, env, r) {
            let mut next_rows = x_rows.clone();
            next_rows[k] = (l, tr.out);
            let next_id = arena.mk_rows(next_rows);
            out.push(TraceOut {
                out: next_id,
                events: tr.events,
            });
        }
    }
    out
}

pub fn is_normal(arena: &mut DagArena, depth: usize, env: DagId, n: DagId) -> bool {
    eval_step(arena, depth, &vec![], &vec![], env, n).is_empty()
}

/// Unfiltered witness-preserving search (used for benchmarking pruning speedup and early-dedup tests).
pub fn eval_reach_all(
    arena: &mut DagArena,
    depth: usize,
    fuel: usize,
    env: DagId,
    x: DagId,
) -> Vec<TraceOut> {
    let mut out = vec![TraceOut {
        out: x,
        events: vec![],
    }];
    if fuel == 0 {
        return out;
    }
    let empty_p = vec![];
    let empty_s = vec![];
    for step in eval_step(arena, depth, &empty_p, &empty_s, env, x) {
        for rest in eval_reach_all(arena, depth, fuel - 1, env, step.out) {
            let mut events = step.events.clone();
            events.extend(rest.events);
            out.push(TraceOut {
                out: rest.out,
                events,
            });
        }
    }
    out
}

fn eval_linear_inc_go(
    arena: &mut DagArena,
    depth: usize,
    pol: &LinearPolicyMap,
    env: DagId,
    fuel: usize,
    cur: DagId,
    acc_evs: &[HitEvent],
) -> (Vec<TraceOut>, Vec<TraceOut>) {
    if !check_coherent(acc_evs) || !check_upper_bounds(pol, acc_evs) {
        return (vec![], vec![]);
    }
    if fuel == 0 {
        let tr = TraceOut {
            out: cur,
            events: acc_evs.to_vec(),
        };
        return if is_normal(arena, depth, env, cur) {
            (vec![tr], vec![])
        } else {
            (vec![], vec![tr])
        };
    }
    let steps = eval_step(arena, depth, &vec![], &vec![], env, cur);
    if steps.is_empty() {
        return (
            vec![TraceOut {
                out: cur,
                events: acc_evs.to_vec(),
            }],
            vec![],
        );
    }
    let mut done = Vec::new();
    let mut frontier = Vec::new();
    for st in steps {
        let mut next_evs = acc_evs.to_vec();
        next_evs.extend(st.events);
        if check_coherent(&next_evs) && check_upper_bounds(pol, &next_evs) {
            let (d_sub, f_sub) =
                eval_linear_inc_go(arena, depth, pol, env, fuel - 1, st.out, &next_evs);
            done.extend(d_sub);
            frontier.extend(f_sub);
        }
    }
    (done, frontier)
}

/// Full 5-way witness-preserving classifier (`FosFinite.evalClassified` 1-to-1 mirror):
/// enforces coherence & upper bounds incrementally, lower-bound exact linearity at completion,
/// and distinguishes `Terminated`, `Suspended`, `BudgetExhausted`, `RejectedByConstraints`,
/// and `InconsistentWorkspace`.
pub fn eval_classified(
    arena: &mut DagArena,
    depth: usize,
    fuel: usize,
    pol: &LinearPolicyMap,
    obligations: &[(DagId, DagId)],
    functional_slots: &[DagId],
    env: DagId,
    x: DagId,
) -> EvalStatus {
    if is_inconsistent_workspace(arena, functional_slots, env) {
        return EvalStatus::InconsistentWorkspace;
    }
    let (done_upper, frontier) = eval_linear_inc_go(arena, depth, pol, env, fuel, x, &[]);
    let valid_done: Vec<TraceOut> = done_upper
        .into_iter()
        .filter(|w| check_lower_bounds(pol, obligations, &w.events))
        .collect();
    let mut resolved = Vec::new();
    let mut waiting = Vec::new();
    for w in valid_done {
        if arena.has_unresolved_var(w.out) {
            waiting.push(w);
        } else {
            resolved.push(w);
        }
    }
    if !resolved.is_empty() {
        EvalStatus::Terminated(resolved)
    } else if !waiting.is_empty() {
        EvalStatus::Suspended(waiting)
    } else if !frontier.is_empty() {
        EvalStatus::BudgetExhausted(frontier)
    } else {
        EvalStatus::RejectedByConstraints
    }
}

/// Optional final projection to deduplicated terminal values (ONLY after constraint validation).
pub fn eval_terminal_values(
    arena: &mut DagArena,
    depth: usize,
    fuel: usize,
    pol: &LinearPolicyMap,
    obligations: &[(DagId, DagId)],
    env: DagId,
    x: DagId,
) -> Vec<DagId> {
    let (done_upper, _) = eval_linear_inc_go(arena, depth, pol, env, fuel, x, &[]);
    let mut seen = Vec::new();
    for w in done_upper {
        if check_lower_bounds(pol, obligations, &w.events) && !seen.contains(&w.out) {
            seen.push(w.out);
        }
    }
    seen
}

/// Canonical trace-quotient witness signature `(out_sexp, sorted_event_multiset)` for
/// comparing provenance and resource usage modulo `FTraceEq` scheduling permutations.
pub fn format_scope_path(path: &[ScopeStep]) -> String {
    let parts: Vec<String> = path
        .iter()
        .map(|s| match s {
            ScopeStep::RowL(k) => format!("L{}", k),
            ScopeStep::RowR(k) => format!("R{}", k),
            ScopeStep::ChainProj(i) => format!("P{}", i),
            ScopeStep::ChainHead(i) => format!("H{}", i),
        })
        .collect();
    parts.join(".")
}

pub fn canonical_witness_sigs(arena: &DagArena, traces: &[TraceOut]) -> Vec<String> {
    let mut sigs: Vec<String> = traces
        .iter()
        .map(|t| {
            let mut ev_strs: Vec<String> = t
                .events
                .iter()
                .map(|e| {
                    format!(
                        "{}@{}:{}:{}",
                        format_scope_path(&e.act_path),
                        arena.to_sexp(e.env),
                        arena.to_sexp(e.slot),
                        e.row_idx
                    )
                })
                .collect();
            ev_strs.sort();
            format!("{}#{}", arena.to_sexp(t.out), ev_strs.join(","))
        })
        .collect();
    sigs.sort();
    sigs.dedup();
    sigs
}

// ============================================================================
// Context-Directed Modes, Right-Key Indexing & Parameterized Witness Memoization
// ============================================================================

/// Context-directed evaluation modes (`FosFinite.EvalMode` 1-to-1 mirror — zero reserved tags):
/// - `OpaqueLookup`: whole-object `hit` only (encoding-invariant database key lookup),
/// - `Structural`: `hit` + `id` + `rowLeft` + `rowRight` (no accidental `chain` activation),
/// - `Workspace(d)`: full 5-rule evaluation with `chain` depth `d`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum EvalMode {
    OpaqueLookup,
    Structural,
    Workspace(usize),
}

/// Right-key index built lazily per workspace `env: DagId`, enabling O(1) `hit` & `id` lookup.
#[derive(Clone, Debug)]
pub struct EnvIndex {
    by_right: FnvMap<DagId, Vec<(usize, DagId)>>,
    id_count: usize,
}

impl EnvIndex {
    pub fn build(arena: &DagArena, env: DagId) -> Self {
        let rows = arena.rows(env);
        let mut by_right: FnvMap<DagId, Vec<(usize, DagId)>> = FnvMap::default();
        let mut id_count = 0usize;
        for (i, &(l, r)) in rows.iter().enumerate() {
            by_right.entry(r).or_default().push((i, l));
            if l == DAG_ZERO && r == DAG_ZERO {
                id_count += 1;
            }
        }
        Self { by_right, id_count }
    }
}

/// Parameterized activation-path reference (independent of outer `(pfx, stack)`!).
/// - `Local(rel)`: bound inside the cached subtree; instantiates to `outer_pfx ++ rel`.
/// - `Outer(d)`: bound in an enclosing outer scope at depth `d`; instantiates to `resolve_act(outer_stack, d)`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ActRef {
    Local(ScopePath),
    Outer(usize),
}

impl ActRef {
    /// Monadic de Bruijn transport upward across one AST/chain edge.
    fn lift(&self, step: ScopeStep, pushed_scope: bool) -> Self {
        match self {
            ActRef::Local(rel) => {
                let mut v = Vec::with_capacity(rel.len() + 1);
                v.push(step);
                v.extend_from_slice(rel);
                ActRef::Local(v)
            }
            ActRef::Outer(d) => {
                if pushed_scope {
                    if *d == 0 {
                        ActRef::Local(vec![step])
                    } else {
                        ActRef::Outer(d - 1)
                    }
                } else {
                    ActRef::Outer(*d)
                }
            }
        }
    }

    #[inline]
    pub fn instantiate(&self, outer_pfx: &[ScopeStep], outer_stack: &[ScopePath]) -> ScopePath {
        match self {
            ActRef::Local(rel) => {
                let mut out = Vec::with_capacity(outer_pfx.len() + rel.len());
                out.extend_from_slice(outer_pfx);
                out.extend_from_slice(rel);
                out
            }
            ActRef::Outer(d) => outer_stack.get(*d).cloned().unwrap_or_default(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParamHitEvent {
    pub act: ActRef,
    pub env: DagId,
    pub slot: DagId,
    pub row_idx: usize,
}

impl ParamHitEvent {
    fn lift(&self, step: ScopeStep, pushed_scope: bool) -> Self {
        Self {
            act: self.act.lift(step, pushed_scope),
            env: self.env,
            slot: self.slot,
            row_idx: self.row_idx,
        }
    }

    pub fn instantiate(&self, outer_pfx: &[ScopeStep], outer_stack: &[ScopePath]) -> HitEvent {
        HitEvent {
            act_path: self.act.instantiate(outer_pfx, outer_stack),
            env: self.env,
            slot: self.slot,
            row_idx: self.row_idx,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ParamTraceOut {
    pub out: DagId,
    pub events: Vec<ParamHitEvent>,
}

/// Evaluation cache separated cleanly from `DagArena`'s structural cache.
/// Stores per-workspace right-key indices (`EnvIndex`) and parameterized single-step
/// derivations (`ParamTraceOut`) keyed purely by `(EvalMode, env, x)`.
#[derive(Clone, Debug, Default)]
pub struct ParamEvalCache {
    env_indices: FnvMap<DagId, EnvIndex>,
    step_cache: FnvMap<(EvalMode, DagId, DagId), Vec<ParamTraceOut>>,
    pub step_cache_hits: u64,
    pub step_cache_misses: u64,
}

impl ParamEvalCache {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn clear(&mut self) {
        self.env_indices.clear();
        self.step_cache.clear();
        self.step_cache_hits = 0;
        self.step_cache_misses = 0;
    }

    fn ensure_env_index(&mut self, arena: &DagArena, env: DagId) {
        self.env_indices
            .entry(env)
            .or_insert_with(|| EnvIndex::build(arena, env));
    }

    /// Compute and cache parameterized single-step transitions for `(mode, env, x)`.
    /// Independent of outer `(pfx, stack)`, enabling reuse across sibling scopes and `chain` scans!
    pub fn eval_step_param(
        &mut self,
        arena: &mut DagArena,
        mode: EvalMode,
        env: DagId,
        x: DagId,
    ) -> Vec<ParamTraceOut> {
        let key = (mode, env, x);
        if let Some(cached) = self.step_cache.get(&key) {
            self.step_cache_hits += 1;
            return cached.clone();
        }
        self.step_cache_misses += 1;
        self.ensure_env_index(arena, env);

        let mut out = Vec::new();
        // 1. O(1) right-key `hit` & `id` lookup
        {
            let idx = &self.env_indices[&env];
            if let Some(matches) = idx.by_right.get(&x) {
                let (d_opt, slot) = match arena.decode_var_slot(x) {
                    Some((d, s)) => (d, s),
                    None => (0, x),
                };
                for &(row_idx, l) in matches {
                    out.push(ParamTraceOut {
                        out: l,
                        events: vec![ParamHitEvent {
                            act: ActRef::Outer(d_opt),
                            env,
                            slot,
                            row_idx,
                        }],
                    });
                }
            }
            if mode != EvalMode::OpaqueLookup {
                for _ in 0..idx.id_count {
                    out.push(ParamTraceOut {
                        out: x,
                        events: vec![],
                    });
                }
            }
        }

        if mode == EvalMode::OpaqueLookup {
            self.step_cache.insert(key, out.clone());
            return out;
        }

        // 2. `chain` (only when `Workspace(d)` with `d > 0`)
        if let EvalMode::Workspace(depth) = mode {
            if depth > 0 {
                let sub_mode = if depth == 1 {
                    EvalMode::Structural
                } else {
                    EvalMode::Workspace(depth - 1)
                };
                let n_env = arena.rows(env).len();
                for i in 0..n_env {
                    let (head, proj) = arena.rows(env)[i];
                    let t1s = self.eval_step_param(arena, sub_mode, proj, x);
                    if t1s.is_empty() {
                        continue;
                    }
                    for t1 in t1s {
                        let t2s = self.eval_step_param(arena, sub_mode, head, t1.out);
                        for t2 in t2s {
                            let mut events = Vec::with_capacity(t1.events.len() + t2.events.len());
                            for e in &t1.events {
                                events.push(e.lift(ScopeStep::ChainProj(i), true));
                            }
                            for e in &t2.events {
                                events.push(e.lift(ScopeStep::ChainHead(i), true));
                            }
                            out.push(ParamTraceOut { out: t2.out, events });
                        }
                    }
                }
            }
        }

        // 3. Structural descent (`rowLeft` & `rowRight`)
        let n_x = arena.rows(x).len();
        for k in 0..n_x {
            let (l, r) = arena.rows(x)[k];
            let pushed = r == DAG_SCOPE_KEY;
            let tls = self.eval_step_param(arena, mode, env, l);
            for tl in tls {
                let mut next_rows = arena.rows(x).to_vec();
                next_rows[k] = (tl.out, r);
                let next_id = arena.mk_rows(next_rows);
                let events = tl
                    .events
                    .iter()
                    .map(|e| e.lift(ScopeStep::RowL(k), pushed))
                    .collect();
                out.push(ParamTraceOut {
                    out: next_id,
                    events,
                });
            }

            let trs = self.eval_step_param(arena, mode, env, r);
            for tr in trs {
                let mut next_rows = arena.rows(x).to_vec();
                next_rows[k] = (l, tr.out);
                let next_id = arena.mk_rows(next_rows);
                let events = tr
                    .events
                    .iter()
                    .map(|e| e.lift(ScopeStep::RowR(k), false))
                    .collect();
                out.push(ParamTraceOut {
                    out: next_id,
                    events,
                });
            }
        }

        self.step_cache.insert(key, out.clone());
        out
    }

    pub fn eval_step_instantiated(
        &mut self,
        arena: &mut DagArena,
        mode: EvalMode,
        outer_pfx: &[ScopeStep],
        outer_stack: &[ScopePath],
        env: DagId,
        x: DagId,
    ) -> Vec<TraceOut> {
        self.eval_step_param(arena, mode, env, x)
            .into_iter()
            .map(|pt| TraceOut {
                out: pt.out,
                events: pt
                    .events
                    .iter()
                    .map(|e| e.instantiate(outer_pfx, outer_stack))
                    .collect(),
            })
            .collect()
    }
}

fn eval_mode_opt_go(
    cache: &mut ParamEvalCache,
    arena: &mut DagArena,
    mode: EvalMode,
    pol: &LinearPolicyMap,
    env: DagId,
    fuel: usize,
    cur: DagId,
    acc_evs: &[HitEvent],
    visited: &mut FnvSet<(usize, DagId, Vec<HitEvent>)>,
    done: &mut Vec<TraceOut>,
    frontier: &mut Vec<TraceOut>,
) {
    // Trace-quotient memoization key: `(fuel, cur, sorted_events)`.
    // Exact modulo `FTraceEq` scheduling permutations (preserves all 5 statuses & canonical witness sigs!).
    let mut sorted_evs = acc_evs.to_vec();
    sorted_evs.sort();
    if !visited.insert((fuel, cur, sorted_evs)) {
        return;
    }

    if fuel == 0 {
        let steps = cache.eval_step_param(arena, mode, env, cur);
        let tr = TraceOut {
            out: cur,
            events: acc_evs.to_vec(),
        };
        if steps.is_empty() {
            done.push(tr);
        } else {
            frontier.push(tr);
        }
        return;
    }

    let param_steps = cache.eval_step_param(arena, mode, env, cur);
    if param_steps.is_empty() {
        done.push(TraceOut {
            out: cur,
            events: acc_evs.to_vec(),
        });
        return;
    }

    for pt in param_steps {
        let mut next_evs = Vec::with_capacity(acc_evs.len() + pt.events.len());
        next_evs.extend_from_slice(acc_evs);
        for pe in &pt.events {
            next_evs.push(pe.instantiate(&[], &[]));
        }
        if check_coherent(&next_evs) && check_upper_bounds(pol, &next_evs) {
            eval_mode_opt_go(
                cache,
                arena,
                mode,
                pol,
                env,
                fuel - 1,
                pt.out,
                &next_evs,
                visited,
                done,
                frontier,
            );
        }
    }
}

/// Optimized 5-way classifier with context-directed `EvalMode`, right-key `EnvIndex`,
/// parameterized single-step witness memoization (`ParamEvalCache`), and `FTraceEq`
/// trace-quotient deduplication during search.
pub fn eval_classified_mode_opt(
    cache: &mut ParamEvalCache,
    arena: &mut DagArena,
    mode: EvalMode,
    fuel: usize,
    pol: &LinearPolicyMap,
    obligations: &[(DagId, DagId)],
    functional_slots: &[DagId],
    env: DagId,
    x: DagId,
) -> EvalStatus {
    if is_inconsistent_workspace(arena, functional_slots, env) {
        return EvalStatus::InconsistentWorkspace;
    }
    let mut visited: FnvSet<(usize, DagId, Vec<HitEvent>)> = FnvSet::default();
    let mut done_upper = Vec::new();
    let mut frontier = Vec::new();
    eval_mode_opt_go(
        cache,
        arena,
        mode,
        pol,
        env,
        fuel,
        x,
        &[],
        &mut visited,
        &mut done_upper,
        &mut frontier,
    );
    let valid_done: Vec<TraceOut> = done_upper
        .into_iter()
        .filter(|w| check_lower_bounds(pol, obligations, &w.events))
        .collect();
    let mut resolved = Vec::new();
    let mut waiting = Vec::new();
    for w in valid_done {
        if arena.has_unresolved_var(w.out) {
            waiting.push(w);
        } else {
            resolved.push(w);
        }
    }
    if !resolved.is_empty() {
        EvalStatus::Terminated(resolved)
    } else if !waiting.is_empty() {
        EvalStatus::Suspended(waiting)
    } else if !frontier.is_empty() {
        EvalStatus::BudgetExhausted(frontier)
    } else {
        EvalStatus::RejectedByConstraints
    }
}

/// Drop-in optimized mirror of `eval_classified` (differentially verified against both
/// `FosFinite.evalClassified` and unoptimized `eval_classified`).
pub fn eval_classified_opt(
    cache: &mut ParamEvalCache,
    arena: &mut DagArena,
    depth: usize,
    fuel: usize,
    pol: &LinearPolicyMap,
    obligations: &[(DagId, DagId)],
    functional_slots: &[DagId],
    env: DagId,
    x: DagId,
) -> EvalStatus {
    let mode = if depth == 0 {
        EvalMode::Structural
    } else {
        EvalMode::Workspace(depth)
    };
    eval_classified_mode_opt(cache, arena, mode, fuel, pol, obligations, functional_slots, env, x)
}

pub fn eval_terminal_values_opt(
    cache: &mut ParamEvalCache,
    arena: &mut DagArena,
    depth: usize,
    fuel: usize,
    pol: &LinearPolicyMap,
    obligations: &[(DagId, DagId)],
    env: DagId,
    x: DagId,
) -> Vec<DagId> {
    let mode = if depth == 0 {
        EvalMode::Structural
    } else {
        EvalMode::Workspace(depth)
    };
    let mut visited: FnvSet<(usize, DagId, Vec<HitEvent>)> = FnvSet::default();
    let mut done_upper = Vec::new();
    let mut frontier = Vec::new();
    eval_mode_opt_go(
        cache,
        arena,
        mode,
        pol,
        env,
        fuel,
        x,
        &[],
        &mut visited,
        &mut done_upper,
        &mut frontier,
    );
    let mut seen = Vec::new();
    for w in done_upper {
        if check_lower_bounds(pol, obligations, &w.events) && !seen.contains(&w.out) {
            seen.push(w.out);
        }
    }
    seen
}

/// Native O(L) bitstring equality accelerator:
/// - **Preserves:** Extensional boolean equivalence (`true` iff 3-row `envBitsEq` terminates at `DAG_ZERO`).
/// - **Does NOT preserve:** `HitEvent` witness provenance or per-bit `LinearPolicy` resource counts.
/// See `bits_eq_fast_with_witness` for the O(L) provenance-preserving equivalent.
pub fn bits_eq_fast(
    arena: &DagArena,
    mut l: DagId,
    mut r: DagId,
    tag0_l: DagId,
    tag1_l: DagId,
    tag0_r: DagId,
    tag1_r: DagId,
) -> bool {
    loop {
        if l == DAG_ZERO && r == DAG_ZERO {
            return true;
        }
        let lr = arena.rows(l);
        let rr = arena.rows(r);
        if lr.len() != 1 || rr.len() != 1 {
            return false;
        }
        let (l_next, l_tag) = lr[0];
        let (r_next, r_tag) = rr[0];
        let matched = (l_tag == tag0_l && r_tag == tag0_r) || (l_tag == tag1_l && r_tag == tag1_r);
        if !matched {
            return false;
        }
        l = l_next;
        r = r_next;
    }
}

/// Witness-reconstructing O(L) bitstring equality accelerator:
/// preserves BOTH extensional output (`DAG_ZERO`) AND the EXACT `HitEvent` provenance multiset
/// and `LinearPolicy` resource admissibility of 3-row `envBitsEq`!
pub fn bits_eq_fast_with_witness(
    arena: &DagArena,
    env: DagId,
    l_init: DagId,
    r_init: DagId,
    tag0_l: DagId,
    tag1_l: DagId,
    tag0_r: DagId,
    tag1_r: DagId,
    pol: &LinearPolicyMap,
    obligations: &[(DagId, DagId)],
) -> Option<TraceOut> {
    let env_rows = arena.rows(env);
    if env_rows.len() != 3 {
        return None;
    }
    let (peel0_r, peel0_l) = env_rows[0];
    let (peel1_r, peel1_l) = env_rows[1];
    let (_, base_lp) = env_rows[2];

    // Collect matched bits from outermost to innermost in O(L)
    let mut bits_rev: Vec<bool> = Vec::new();
    let mut l = l_init;
    let mut r = r_init;
    loop {
        if l == DAG_ZERO && r == DAG_ZERO {
            break;
        }
        let lr = arena.rows(l);
        let rr = arena.rows(r);
        if lr.len() != 1 || rr.len() != 1 {
            return None;
        }
        let (l_next, l_tag) = lr[0];
        let (r_next, r_tag) = rr[0];
        if l_tag == tag0_l && r_tag == tag0_r {
            bits_rev.push(false);
        } else if l_tag == tag1_l && r_tag == tag1_r {
            bits_rev.push(true);
        } else {
            return None;
        }
        l = l_next;
        r = r_next;
    }

    // Reconstruct exact 3-row `envBitsEq` HitEvent sequence (innermost bit first, then base_lp hit)
    let mut events = Vec::with_capacity(bits_rev.len() * 2 + 1);
    for &b in bits_rev.iter().rev() {
        if !b {
            events.push(HitEvent {
                act_path: vec![ScopeStep::ChainProj(0)],
                env: peel0_l,
                slot: tag0_l,
                row_idx: 0,
            });
            events.push(HitEvent {
                act_path: vec![ScopeStep::ChainHead(0)],
                env: peel0_r,
                slot: tag0_r,
                row_idx: 0,
            });
        } else {
            events.push(HitEvent {
                act_path: vec![ScopeStep::ChainProj(1)],
                env: peel1_l,
                slot: tag1_l,
                row_idx: 0,
            });
            events.push(HitEvent {
                act_path: vec![ScopeStep::ChainHead(1)],
                env: peel1_r,
                slot: tag1_r,
                row_idx: 0,
            });
        }
    }
    events.push(HitEvent {
        act_path: vec![],
        env,
        slot: base_lp,
        row_idx: 2,
    });

    if !check_coherent(&events)
        || !check_upper_bounds(pol, &events)
        || !check_lower_bounds(pol, obligations, &events)
    {
        return None;
    }
    Some(TraceOut {
        out: DAG_ZERO,
        events,
    })
}

/// Decode pure-node modality selector (`FosFinite.decodeMode` 1-to-1 mirror):
/// `f_index(0) -> OpaqueLookup`, `f_index(1) -> Structural`, `f_index(d + 1) -> Workspace(d)`.
pub fn decode_mode(arena: &DagArena, mode_node: DagId) -> EvalMode {
    match arena.decode_f_index(mode_node) {
        Some(0) => EvalMode::OpaqueLookup,
        Some(1) => EvalMode::Structural,
        Some(d) => EvalMode::Workspace(d - 1),
        None => EvalMode::Structural,
    }
}

// ============================================================================
// Additive Opt-In WASM Exports (`fos_we_*`) — Completely Independent of `Kernel`
// ============================================================================

use std::sync::{Mutex, OnceLock};

struct WitnessEngine {
    arena: DagArena,
    cache: ParamEvalCache,
    policy: LinearPolicyMap,
    obligations: Vec<(DagId, DagId)>,
    functional_slots: Vec<DagId>,
    last_status: EvalStatus,
}

impl WitnessEngine {
    fn new() -> Self {
        Self {
            arena: DagArena::new(),
            cache: ParamEvalCache::new(),
            policy: LinearPolicyMap::new(),
            obligations: Vec::new(),
            functional_slots: Vec::new(),
            last_status: EvalStatus::Terminated(vec![]),
        }
    }

    fn last_traces(&self) -> &[TraceOut] {
        match &self.last_status {
            EvalStatus::Terminated(ws)
            | EvalStatus::Suspended(ws)
            | EvalStatus::BudgetExhausted(ws) => ws,
            EvalStatus::RejectedByConstraints | EvalStatus::InconsistentWorkspace => &[],
        }
    }
}

static WITNESS_ENGINE: OnceLock<Mutex<WitnessEngine>> = OnceLock::new();

fn with_we<F, R>(f: F) -> R
where
    F: FnOnce(&mut WitnessEngine) -> R,
{
    let m = WITNESS_ENGINE.get_or_init(|| Mutex::new(WitnessEngine::new()));
    let mut g = m.lock().unwrap();
    f(&mut g)
}

#[no_mangle]
pub extern "C" fn fos_we_reset() {
    with_we(|e| *e = WitnessEngine::new());
}

#[no_mangle]
pub extern "C" fn fos_we_zero() -> u32 {
    DAG_ZERO
}

#[no_mangle]
pub extern "C" fn fos_we_one() -> u32 {
    DAG_ONE
}

#[no_mangle]
pub extern "C" fn fos_we_scope_key() -> u32 {
    DAG_SCOPE_KEY
}

#[no_mangle]
pub extern "C" fn fos_we_row(l: u32, r: u32) -> u32 {
    with_we(|e| e.arena.row(l, r))
}

#[no_mangle]
pub extern "C" fn fos_we_attach(base: u32, l: u32, r: u32) -> u32 {
    with_we(|e| {
        let mut rows = e.arena.rows(base).to_vec();
        rows.push((l, r));
        e.arena.mk_rows(rows)
    })
}

#[no_mangle]
pub extern "C" fn fos_we_index(n: u32) -> u32 {
    with_we(|e| e.arena.f_index(n as usize))
}

#[no_mangle]
pub extern "C" fn fos_we_pair(a: u32, b: u32) -> u32 {
    with_we(|e| e.arena.f_pair(a, b))
}

#[no_mangle]
pub extern "C" fn fos_we_var_ref(depth: u32, slot: u32) -> u32 {
    with_we(|e| e.arena.f_var_ref(depth as usize, slot))
}

#[no_mangle]
pub extern "C" fn fos_we_scope(body: u32) -> u32 {
    with_we(|e| e.arena.scope_node(body))
}

#[no_mangle]
pub extern "C" fn fos_we_row_count(id: u32) -> u32 {
    with_we(|e| e.arena.rows(id).len() as u32)
}

#[no_mangle]
pub extern "C" fn fos_we_row_left(id: u32, idx: u32) -> i32 {
    with_we(|e| {
        e.arena
            .rows(id)
            .get(idx as usize)
            .map(|&(l, _)| l as i32)
            .unwrap_or(-1)
    })
}

#[no_mangle]
pub extern "C" fn fos_we_row_right(id: u32, idx: u32) -> i32 {
    with_we(|e| {
        e.arena
            .rows(id)
            .get(idx as usize)
            .map(|&(_, r)| r as i32)
            .unwrap_or(-1)
    })
}

#[no_mangle]
pub extern "C" fn fos_we_node_count() -> u32 {
    with_we(|e| e.arena.node_count() as u32)
}

#[no_mangle]
pub extern "C" fn fos_we_clear_constraints() {
    with_we(|e| {
        e.policy.clear();
        e.obligations.clear();
        e.functional_slots.clear();
    });
}

#[no_mangle]
pub extern "C" fn fos_we_add_policy(env: u32, slot: u32, min_use: u32, max_use: i32) {
    with_we(|e| {
        let cap = if max_use < 0 {
            None
        } else {
            Some(max_use as usize)
        };
        e.policy.insert(
            (env, slot),
            ResourceBounds {
                min_use: min_use as usize,
                max_use: cap,
            },
        );
        if !e.obligations.contains(&(env, slot)) {
            e.obligations.push((env, slot));
        }
    });
}

#[no_mangle]
pub extern "C" fn fos_we_add_functional_slot(slot: u32) {
    with_we(|e| {
        if !e.functional_slots.contains(&slot) {
            e.functional_slots.push(slot);
        }
    });
}

/// Evaluate `(env, expr)` under context-directed mode:
/// `mode = 0` (`OpaqueLookup`), `1` (`Structural`), `2` (`Workspace(depth)`).
/// Returns status tag: `0 = Terminated`, `1 = Suspended`, `2 = BudgetExhausted`,
/// `3 = RejectedByConstraints`, `4 = InconsistentWorkspace`.
#[no_mangle]
pub extern "C" fn fos_we_eval(mode: u32, depth: u32, fuel: u32, env: u32, expr: u32) -> u32 {
    with_we(|e| {
        let m = match mode {
            0 => EvalMode::OpaqueLookup,
            1 => EvalMode::Structural,
            _ => EvalMode::Workspace(depth as usize),
        };
        let st = eval_classified_mode_opt(
            &mut e.cache,
            &mut e.arena,
            m,
            fuel as usize,
            &e.policy,
            &e.obligations,
            &e.functional_slots,
            env,
            expr,
        );
        let code = match &st {
            EvalStatus::Terminated(_) => 0,
            EvalStatus::Suspended(_) => 1,
            EvalStatus::BudgetExhausted(_) => 2,
            EvalStatus::RejectedByConstraints => 3,
            EvalStatus::InconsistentWorkspace => 4,
        };
        e.last_status = st;
        code
    })
}

/// Evaluate `(env, expr)` with the modality selected by an ordinary pure node `mode_node`:
/// `f_index(0)` = OpaqueLookup, `f_index(1)` = Structural, `f_index(d + 1)` = Workspace(d).
#[no_mangle]
pub extern "C" fn fos_we_eval_mode_node(mode_node: u32, fuel: u32, env: u32, expr: u32) -> u32 {
    with_we(|e| {
        let m = decode_mode(&e.arena, mode_node);
        let st = eval_classified_mode_opt(
            &mut e.cache,
            &mut e.arena,
            m,
            fuel as usize,
            &e.policy,
            &e.obligations,
            &e.functional_slots,
            env,
            expr,
        );
        let code = match &st {
            EvalStatus::Terminated(_) => 0,
            EvalStatus::Suspended(_) => 1,
            EvalStatus::BudgetExhausted(_) => 2,
            EvalStatus::RejectedByConstraints => 3,
            EvalStatus::InconsistentWorkspace => 4,
        };
        e.last_status = st;
        code
    })
}

#[no_mangle]
pub extern "C" fn fos_we_result_count() -> u32 {
    with_we(|e| e.last_traces().len() as u32)
}

#[no_mangle]
pub extern "C" fn fos_we_result_node(trace_idx: u32) -> i32 {
    with_we(|e| {
        e.last_traces()
            .get(trace_idx as usize)
            .map(|t| t.out as i32)
            .unwrap_or(-1)
    })
}

#[no_mangle]
pub extern "C" fn fos_we_result_event_count(trace_idx: u32) -> u32 {
    with_we(|e| {
        e.last_traces()
            .get(trace_idx as usize)
            .map(|t| t.events.len() as u32)
            .unwrap_or(0)
    })
}

#[no_mangle]
pub extern "C" fn fos_we_result_event_env(trace_idx: u32, ev_idx: u32) -> i32 {
    with_we(|e| {
        e.last_traces()
            .get(trace_idx as usize)
            .and_then(|t| t.events.get(ev_idx as usize))
            .map(|ev| ev.env as i32)
            .unwrap_or(-1)
    })
}

#[no_mangle]
pub extern "C" fn fos_we_result_event_slot(trace_idx: u32, ev_idx: u32) -> i32 {
    with_we(|e| {
        e.last_traces()
            .get(trace_idx as usize)
            .and_then(|t| t.events.get(ev_idx as usize))
            .map(|ev| ev.slot as i32)
            .unwrap_or(-1)
    })
}

#[no_mangle]
pub extern "C" fn fos_we_result_event_row(trace_idx: u32, ev_idx: u32) -> i32 {
    with_we(|e| {
        e.last_traces()
            .get(trace_idx as usize)
            .and_then(|t| t.events.get(ev_idx as usize))
            .map(|ev| ev.row_idx as i32)
            .unwrap_or(-1)
    })
}

#[no_mangle]
pub extern "C" fn fos_we_result_usage(trace_idx: u32, env: u32, slot: u32) -> u32 {
    with_we(|e| {
        e.last_traces()
            .get(trace_idx as usize)
            .map(|t| count_env_slot(&t.events, env, slot) as u32)
            .unwrap_or(0)
    })
}

#[no_mangle]
pub extern "C" fn fos_we_cache_hits() -> u32 {
    with_we(|e| e.cache.step_cache_hits as u32)
}

#[no_mangle]
pub extern "C" fn fos_we_cache_misses() -> u32 {
    with_we(|e| e.cache.step_cache_misses as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ordinary_nodes_2_4_16_and_row_perm() {
        let mut a = DagArena::new();
        let run_tok = a.row(DAG_ONE, DAG_ONE);
        let val_a = a.f_index(3);
        let val_b = a.f_index(4);
        let i2 = a.f_index(2);
        let slot_x = a.row(DAG_ONE, i2);
        let var_x = a.f_var_ref(0, slot_x);

        let p_xx = a.f_pair(var_x, var_x);
        let p_xxxx = a.f_pair(p_xx, p_xx);
        let prog1 = a.scope_node(p_xxxx);

        let sc_xx = a.scope_node(p_xx);
        let prog2 = a.f_pair(sc_xx, sc_xx);

        let sc_x = a.scope_node(var_x);
        let p_scx = a.f_pair(sc_x, sc_x);
        let prog3 = a.f_pair(p_scx, p_scx);

        let ws1 = a.mk_rows(vec![(prog1, run_tok), (val_a, var_x), (val_b, var_x)]);
        let ws2 = a.mk_rows(vec![(prog2, run_tok), (val_a, var_x), (val_b, var_x)]);
        let ws3 = a.mk_rows(vec![(prog3, run_tok), (val_a, var_x), (val_b, var_x)]);
        let ws2_rev = a.mk_rows(vec![(val_b, var_x), (val_a, var_x), (prog2, run_tok)]);

        let pol = LinearPolicyMap::new();
        assert_eq!(eval_terminal_values(&mut a, 0, 5, &pol, &[], ws1, run_tok).len(), 2);
        let r2 = eval_terminal_values(&mut a, 0, 5, &pol, &[], ws2, run_tok);
        let r2_rev = eval_terminal_values(&mut a, 0, 5, &pol, &[], ws2_rev, run_tok);
        assert_eq!(r2.len(), 4);
        assert_eq!(r2_rev.len(), 4);
        for v in &r2_rev {
            assert!(r2.contains(v));
        }
        assert_eq!(eval_terminal_values(&mut a, 0, 5, &pol, &[], ws3, run_tok).len(), 16);
    }

    #[test]
    fn exact_linearity_and_all_five_statuses() {
        let mut a = DagArena::new();
        let i3 = a.f_index(3);
        let i4 = a.f_index(4);
        let i5 = a.f_index(5);
        let i6 = a.f_index(6);
        let auth_req = a.f_pair(DAG_ONE, i3);
        let auth_approved = a.f_pair(DAG_ONE, i4);
        let auth_token = a.f_pair(DAG_ONE, i5);
        let auth_mid1 = a.f_pair(DAG_ONE, i6);

        let p_t0 = a.f_pair(auth_token, DAG_ZERO);
        let p_tt = a.f_pair(auth_token, auth_token);
        let p_m0 = a.f_pair(auth_mid1, DAG_ZERO);
        let p_mm = a.f_pair(auth_mid1, auth_mid1);

        let exact_env = a.mk_rows(vec![
            (auth_approved, auth_req), // 0 uses
            (p_t0, auth_req),          // 1 use
            (p_tt, auth_req),          // 2 uses
            (auth_mid1, auth_token),
            (auth_approved, p_m0),
            (auth_approved, p_mm),
        ]);
        let env_0_only = a.mk_rows(vec![(auth_approved, auth_req)]);

        // 1. Terminated: exact linearity accepts ONLY the 1-use witness (rejecting 0 and 2)
        let mut pol = LinearPolicyMap::new();
        pol.insert((exact_env, auth_token), ResourceBounds::exact(1));
        match eval_classified(&mut a, 0, 4, &pol, &[(exact_env, auth_token)], &[], exact_env, auth_req) {
            EvalStatus::Terminated(ws) => {
                assert_eq!(ws.len(), 1);
                assert_eq!(ws[0].out, auth_approved);
                assert_eq!(count_env_slot(&ws[0].events, exact_env, auth_token), 1);
            }
            other => panic!("expected Terminated, got {:?}", other),
        }

        // 2. RejectedByConstraints: 0-use path violates min_use = 1 at completion
        let mut pol0 = LinearPolicyMap::new();
        pol0.insert((env_0_only, auth_token), ResourceBounds::exact(1));
        assert_eq!(
            eval_classified(&mut a, 0, 4, &pol0, &[(env_0_only, auth_token)], &[], env_0_only, auth_req),
            EvalStatus::RejectedByConstraints
        );

        // 3. Suspended: unresolved variable reference in empty workspace
        let i2 = a.f_index(2);
        let slot_x = a.row(DAG_ONE, i2);
        let var_x = a.f_var_ref(0, slot_x);
        let empty_pol = LinearPolicyMap::new();
        match eval_classified(&mut a, 0, 4, &empty_pol, &[], &[], DAG_ZERO, var_x) {
            EvalStatus::Suspended(ws) => assert_eq!(ws.len(), 1),
            other => panic!("expected Suspended, got {:?}", other),
        }

        // 4. BudgetExhausted: fuel = 1 on multi-step env
        let auth_env = a.mk_rows(vec![
            (p_t0, auth_req),
            (p_tt, auth_req),
            (auth_mid1, auth_token),
            (auth_approved, p_m0),
            (auth_approved, p_mm),
        ]);
        match eval_classified(&mut a, 0, 1, &empty_pol, &[], &[], auth_env, auth_req) {
            EvalStatus::BudgetExhausted(fr) => assert!(!fr.is_empty()),
            other => panic!("expected BudgetExhausted, got {:?}", other),
        }

        // 5. InconsistentWorkspace: two conflicting values for a functional slot
        let val_a = a.f_index(3);
        let val_b = a.f_index(4);
        let conflict_env = a.mk_rows(vec![(val_a, var_x), (val_b, var_x)]);
        assert_eq!(
            eval_classified(&mut a, 0, 4, &empty_pol, &[], &[var_x], conflict_env, var_x),
            EvalStatus::InconsistentWorkspace
        );
    }

    #[test]
    fn dag_sharing_and_ackermann_overflow_cliff() {
        let mut a = DagArena::new();
        // Depth-16 binary DAG: 65,536 logical leaves in only 19 interned DagIds!
        let mut cur = DAG_ONE;
        for _ in 0..16 {
            cur = a.row(cur, cur);
        }
        assert!(a.node_count() <= 20);
        // Ackermann u128 succeeds on tiny indices 0..2, overflows rapidly by index 4!
        let idx0 = a.f_index(0);
        let idx1 = a.f_index(1);
        let idx2 = a.f_index(2);
        let idx4 = a.f_index(4);
        assert_eq!(a.try_ackermann_encode(idx0), Some(0));
        assert_eq!(a.try_ackermann_encode(idx1), Some(1));
        assert!(a.try_ackermann_encode(idx2).is_some());
        assert_eq!(a.try_ackermann_encode(idx4), None);
    }

    #[test]
    fn structural_collisions_and_encoding_invariance() {
        let mut a = DagArena::new();
        let val_a = a.f_index(3);
        let i3 = a.f_index(3);
        let i5 = a.f_index(5);
        let peano_rel = a.row(val_a, i3);

        let enc_bin3 = |arena: &mut DagArena, n: usize| -> DagId {
            let b0 = if (n & 1) == 1 { DAG_ONE } else { DAG_ZERO };
            let b1 = if ((n >> 1) & 1) == 1 { DAG_ONE } else { DAG_ZERO };
            let b2 = if ((n >> 2) & 1) == 1 { DAG_ONE } else { DAG_ZERO };
            let i2 = arena.f_index(2);
            arena.mk_rows(vec![(b0, DAG_ZERO), (b1, DAG_ONE), (b2, i2)])
        };
        let b3 = enc_bin3(&mut a, 3);
        let b5 = enc_bin3(&mut a, 5);
        let bin_rel = a.row(val_a, b3);

        let mut cache = ParamEvalCache::new();
        // 1. Peano collides under Structural, shielded under OpaqueLookup
        assert!(!cache.eval_step_param(&mut a, EvalMode::Structural, peano_rel, i5).is_empty());
        assert!(cache.eval_step_param(&mut a, EvalMode::OpaqueLookup, peano_rel, i5).is_empty());
        // 2. OpaqueLookup is invariant across Peano and fixed-width binary encodings
        let p_hit: Vec<DagId> = cache
            .eval_step_param(&mut a, EvalMode::OpaqueLookup, peano_rel, i3)
            .into_iter()
            .map(|t| t.out)
            .collect();
        let b_hit: Vec<DagId> = cache
            .eval_step_param(&mut a, EvalMode::OpaqueLookup, bin_rel, b3)
            .into_iter()
            .map(|t| t.out)
            .collect();
        assert_eq!(p_hit, vec![val_a]);
        assert_eq!(b_hit, vec![val_a]);
        assert!(cache.eval_step_param(&mut a, EvalMode::OpaqueLookup, bin_rel, b5).is_empty());
        // 3. Fixed-width binary antichain avoids cross-key collision even under Structural
        assert!(cache.eval_step_param(&mut a, EvalMode::Structural, bin_rel, b5).is_empty());
        // 4. Passive tuple rule amplifies under Workspace(1), inert under Structural
        let i2 = a.f_index(2);
        let slot_x = a.row(DAG_ONE, i2);
        let var_x = a.f_var_ref(0, slot_x);
        let run_tok = a.row(DAG_ONE, DAG_ONE);
        let p_xv = a.f_pair(var_x, val_a);
        let amp_env = a.row(p_xv, run_tok);
        let p_01 = a.f_pair(DAG_ZERO, DAG_ONE);
        assert!(!cache.eval_step_param(&mut a, EvalMode::Workspace(1), amp_env, p_01).is_empty());
        assert!(cache.eval_step_param(&mut a, EvalMode::Structural, amp_env, p_01).is_empty());
    }

    #[test]
    fn parameterized_memoization_preserves_independent_activations_and_shadowing() {
        let mut a = DagArena::new();
        let run_tok = a.row(DAG_ONE, DAG_ONE);
        let val_a = a.f_index(3);
        let val_b = a.f_index(4);
        let i2 = a.f_index(2);
        let slot_x = a.row(DAG_ONE, i2);
        let var_x0 = a.f_var_ref(0, slot_x);
        let var_x1 = a.f_var_ref(1, slot_x);

        let p_xx = a.f_pair(var_x0, var_x0);
        let sc_xx = a.scope_node(p_xx);
        let prog2 = a.f_pair(sc_xx, sc_xx);
        let ws2 = a.mk_rows(vec![(prog2, run_tok), (val_a, var_x0), (val_b, var_x0)]);

        let p_shad = a.f_pair(var_x0, var_x1);
        let sc_shad_in = a.scope_node(p_shad);
        let sc_shad_out = a.scope_node(sc_shad_in);
        let env_shad = a.mk_rows(vec![
            (val_a, var_x0),
            (val_b, var_x0),
            (val_a, var_x1),
            (val_b, var_x1),
        ]);

        let pol = LinearPolicyMap::new();
        let mut cache = ParamEvalCache::new();

        for (env, expr, fuel) in [(ws2, run_tok, 5usize), (env_shad, sc_shad_out, 3)] {
            let ref_st = eval_classified(&mut a, 0, fuel, &pol, &[], &[], env, expr);
            let opt_st = eval_classified_opt(&mut cache, &mut a, 0, fuel, &pol, &[], &[], env, expr);
            assert_eq!(ref_st.tag(), opt_st.tag());
            match (ref_st, opt_st) {
                (EvalStatus::Terminated(r_ws), EvalStatus::Terminated(o_ws)) => {
                    assert_eq!(canonical_witness_sigs(&a, &r_ws), canonical_witness_sigs(&a, &o_ws));
                }
                _ => panic!("expected Terminated"),
            }
        }
        assert!(cache.step_cache_hits > 0, "expected parameterized cache hits across sibling scopes");
    }

    #[test]
    fn bits_eq_fast_observationally_equivalent_to_3_row_env() {
        let mut a = DagArena::new();
        let i2 = a.f_index(2);
        let i3 = a.f_index(3);
        let i4 = a.f_index(4);
        let i5 = a.f_index(5);
        let i6 = a.f_index(6);
        let i7 = a.f_index(7);
        let tag0l = a.row(DAG_ONE, i2);
        let tag1l = a.row(DAG_ONE, i3);
        let tag0r = a.row(DAG_ONE, i4);
        let tag1r = a.row(DAG_ONE, i5);
        let tag_ll = a.row(DAG_ONE, i6);
        let tag_lr = a.row(DAG_ONE, i7);
        let peel0l = { let x = a.row(DAG_ZERO, tag0l); a.row(DAG_ZERO, x) };
        let peel1l = { let x = a.row(DAG_ZERO, tag1l); a.row(DAG_ZERO, x) };
        let peel0r = { let x = a.row(DAG_ZERO, tag0r); a.row(DAG_ZERO, x) };
        let peel1r = { let x = a.row(DAG_ZERO, tag1r); a.row(DAG_ZERO, x) };
        let base_lp = a.mk_rows(vec![(DAG_ZERO, tag_ll), (DAG_ZERO, tag_lr)]);
        let env = a.mk_rows(vec![(peel0r, peel0l), (peel1r, peel1l), (DAG_ZERO, base_lp)]);

        let enc = |arena: &mut DagArena, bits: &[bool], t0: DagId, t1: DagId| -> DagId {
            let mut acc = DAG_ZERO;
            for &b in bits.iter().rev() {
                acc = arena.row(acc, if b { t1 } else { t0 });
            }
            acc
        };

        let mut cache = ParamEvalCache::new();
        let pol = LinearPolicyMap::new();
        let samples: &[(&[bool], &[bool])] = &[
            (&[], &[]),
            (&[true], &[true]),
            (&[true], &[false]),
            (&[false, true, true], &[false, true, true]),
            (&[false, true, true], &[false, false, true]),
            (&[false, true], &[false, true, false]),
        ];
        for &(bl, br) in samples {
            let l = enc(&mut a, bl, tag0l, tag1l);
            let r = enc(&mut a, br, tag0r, tag1r);
            let lp = a.mk_rows(vec![(l, tag_ll), (r, tag_lr)]);
            let via_3_rules = eval_terminal_values_opt(
                &mut cache,
                &mut a,
                1,
                bl.len().max(br.len()) + 2,
                &pol,
                &[],
                env,
                lp,
            ) == vec![DAG_ZERO];
            let via_fast = bits_eq_fast(&a, l, r, tag0l, tag1l, tag0r, tag1r);
            assert_eq!(via_fast, via_3_rules, "mismatch on {:?} vs {:?}", bl, br);
            assert_eq!(via_fast, bl == br);

            // Provenance-preserving fast path matches `eval_classified` BIT-FOR-BIT on HitEvents!
            let full_st = eval_classified(
                &mut a,
                1,
                bl.len().max(br.len()) + 2,
                &pol,
                &[],
                &[],
                env,
                lp,
            );
            let fast_wit = bits_eq_fast_with_witness(
                &a, env, l, r, tag0l, tag1l, tag0r, tag1r, &pol, &[],
            );
            match (&full_st, &fast_wit) {
                (EvalStatus::Terminated(ws), Some(fw)) => {
                    assert_eq!(
                        canonical_witness_sigs(&a, ws),
                        canonical_witness_sigs(&a, std::slice::from_ref(fw)),
                        "provenance mismatch on {:?}",
                        bl
                    );
                }
                (EvalStatus::Terminated(_), None) => panic!("fast_wit missed match on {:?}", bl),
                (_, Some(_)) => panic!("fast_wit false positive on {:?} vs {:?}", bl, br),
                _ => {}
            }
        }

        // Demonstrate exact observation boundary: under a resource budget capping `tag1l` <= 1,
        // `bits_eq_fast` (extensional-only) STILL returns true on [false, true, true] (two 1-bits),
        // whereas BOTH 3-row `envBitsEq` AND `bits_eq_fast_with_witness` reject it!
        let l2 = enc(&mut a, &[false, true, true], tag0l, tag1l);
        let r2 = enc(&mut a, &[false, true, true], tag0r, tag1r);
        let lp2 = a.mk_rows(vec![(l2, tag_ll), (r2, tag_lr)]);
        let mut cap1 = LinearPolicyMap::new();
        cap1.insert((peel1l, tag1l), ResourceBounds::at_most(1));
        assert!(bits_eq_fast(&a, l2, r2, tag0l, tag1l, tag0r, tag1r)); // extensional only!
        assert_eq!(
            eval_classified(&mut a, 1, 5, &cap1, &[(peel1l, tag1l)], &[], env, lp2),
            EvalStatus::RejectedByConstraints
        );
        assert!(bits_eq_fast_with_witness(
            &a, env, l2, r2, tag0l, tag1l, tag0r, tag1r, &cap1, &[(peel1l, tag1l)]
        )
        .is_none());
    }

    #[test]
    fn atom_slot_isolation_no_shared_budget_or_commitment() {
        let mut a = DagArena::new();
        let i10 = a.f_index(10);
        let i2 = a.f_index(2);
        let val_a = a.f_index(3);
        let val_b = a.f_index(4);
        let atom1 = a.row(DAG_ONE, i10);
        let atom2 = a.row(i2, i10);
        assert_ne!(atom1, atom2);
        assert_eq!(a.decode_var_slot(atom1), None);
        assert_eq!(a.decode_var_slot(atom2), None);

        let env = a.mk_rows(vec![(val_a, atom1), (val_b, atom2)]);
        let p = a.f_pair(atom1, atom2);
        let expr = a.scope_node(p);
        let mut pol = LinearPolicyMap::new();
        pol.insert((env, atom1), ResourceBounds::exact(1));

        let mut cache = ParamEvalCache::new();
        let st_ref = eval_classified(&mut a, 0, 4, &pol, &[(env, atom1)], &[], env, expr);
        let st_opt = eval_classified_opt(&mut cache, &mut a, 0, 4, &pol, &[(env, atom1)], &[], env, expr);
        match (st_ref, st_opt) {
            (EvalStatus::Terminated(rws), EvalStatus::Terminated(ows)) => {
                assert_eq!(canonical_witness_sigs(&a, &rws), canonical_witness_sigs(&a, &ows));
                for w in &ows {
                    assert_eq!(count_env_slot(&w.events, env, atom1), 1);
                    assert_eq!(count_env_slot(&w.events, env, atom2), 1);
                }
            }
            other => panic!("expected Terminated, got {:?}", other),
        }
    }

    #[test]
    fn generalized_projection_and_modal_node_selector() {
        let mut a = DagArena::new();
        let i11 = a.f_index(11);
        let i12 = a.f_index(12);
        let i13 = a.f_index(13);
        let i14 = a.f_index(14);
        let i15 = a.f_index(15);
        let ent_bob = a.f_pair(DAG_ONE, i11);
        let rec_emp3 = a.f_pair(DAG_ONE, i12);
        let attr_role = a.f_pair(DAG_ONE, i13);
        let col_dept = a.f_pair(DAG_ONE, i14);
        let slot_auth = a.f_pair(DAG_ONE, i15);
        let i2 = a.f_index(2);
        let slot_x = a.row(DAG_ONE, i2);
        let val_a = a.f_index(3);
        let val_eng = a.f_index(6);
        let val_infra = a.f_index(7);
        let val_sig = a.f_index(8);

        let p_role = a.f_proj(ent_bob, attr_role);
        let p_dept = a.f_proj(rec_emp3, col_dept);
        let p_var = a.f_proj(DAG_ZERO, slot_x);
        let p_auth = a.f_proj(DAG_ZERO, slot_auth);
        assert_eq!(a.decode_var_slot(p_role), None);
        assert_eq!(a.decode_var_slot(p_dept), None);
        assert_eq!(a.decode_var_slot(p_var), Some((0, slot_x)));
        assert_eq!(a.decode_var_slot(p_auth), Some((0, slot_auth)));

        let env = a.mk_rows(vec![
            (val_eng, p_role),
            (val_infra, p_dept),
            (val_a, p_var),
            (val_sig, p_auth),
        ]);
        let q1 = a.f_pair(p_role, p_dept);
        let q2 = a.f_pair(p_var, p_auth);
        let q12 = a.f_pair(q1, q2);
        let q = a.scope_node(q12);

        let mut pol = LinearPolicyMap::new();
        pol.insert((env, slot_auth), ResourceBounds::exact(1));
        let mut cache = ParamEvalCache::new();
        let mode_structural = a.f_index(1);
        let mode = decode_mode(&a, mode_structural);
        assert_eq!(mode, EvalMode::Structural);
        let st = eval_classified_mode_opt(
            &mut cache,
            &mut a,
            mode,
            6,
            &pol,
            &[(env, slot_auth)],
            &[],
            env,
            q,
        );
        match st {
            EvalStatus::Terminated(ws) => {
                assert_eq!(ws.len(), 1);
                assert_eq!(count_env_slot(&ws[0].events, env, slot_auth), 1);
            }
            other => panic!("expected Terminated, got {:?}", other),
        }
    }
}
