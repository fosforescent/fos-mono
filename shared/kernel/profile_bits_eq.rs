//! Fine-grained profiler for 3-row `envBitsEq` BEFORE optimization.
//! Measures separately across bit lengths 4, 8, 16, 24, 32, 48, 64:
//!   1. Candidate rule lookup (`hit`/`id`/`chain` dispatch)
//!   2. Structural traversal (`rowLeft`/`rowRight` visits & row clones)
//!   3. Node reconstruction (`DagArena::mk_rows`)
//!   4. Witness construction (`HitEvent` / `ScopePath` cloning & merging)
//!   5. Trace enumeration (total steps, `eval_step` calls, trace count, `is_normal` calls)
//!   6. Constraint checking (`check_coherent` / `check_upper_bounds` / `check_lower_bounds`)

use fos_kernel_wasm::witness_eval::*;
use std::time::{Duration, Instant};

#[derive(Default, Debug)]
struct ProfStats {
    eval_step_calls: u64,
    rule_lookup_ns: u128,
    traversal_ns: u128,
    node_recon_ns: u128,
    witness_build_ns: u128,
    constraint_ns: u128,
    hit_matches: u64,
    chain_pairs: u64,
    mk_rows_calls: u64,
    traces_emitted: u64,
    is_normal_calls: u64,
}

fn eval_step_prof(
    arena: &mut DagArena,
    depth: usize,
    pfx: &ScopePath,
    stack: &[ScopePath],
    env: DagId,
    x: DagId,
    st: &mut ProfStats,
) -> Vec<TraceOut> {
    st.eval_step_calls += 1;
    let mut out = Vec::new();

    // 1. Candidate rule lookup (`hit` & `id`)
    let t_lut = Instant::now();
    let env_rows: Vec<(DagId, DagId)> = arena.rows(env).to_vec();
    for (i, &(l, r)) in env_rows.iter().enumerate() {
        if r == x {
            st.hit_matches += 1;
            let t_w = Instant::now();
            let (act_path, slot) = match arena.decode_f_var_ref(x) {
                Some((d, s)) => (stack.get(d).cloned().unwrap_or_default(), s),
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
            st.witness_build_ns += t_w.elapsed().as_nanos();
        }
        if l == DAG_ZERO && r == DAG_ZERO {
            out.push(TraceOut {
                out: x,
                events: vec![],
            });
        }
    }
    st.rule_lookup_ns += t_lut.elapsed().as_nanos();

    // 2. `chain`
    if depth > 0 {
        for (i, &(head, proj)) in env_rows.iter().enumerate() {
            let t_w = Instant::now();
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
            st.witness_build_ns += t_w.elapsed().as_nanos();

            for t1 in eval_step_prof(arena, depth - 1, &p1, &st1, proj, x, st) {
                for t2 in eval_step_prof(arena, depth - 1, &p2, &st2, head, t1.out, st) {
                    st.chain_pairs += 1;
                    let t_w2 = Instant::now();
                    let mut events = t1.events.clone();
                    events.extend(t2.events);
                    out.push(TraceOut {
                        out: t2.out,
                        events,
                    });
                    st.witness_build_ns += t_w2.elapsed().as_nanos();
                }
            }
        }
    }

    // 3. Structural traversal (`rowLeft` & `rowRight`) + Node reconstruction
    let t_tr = Instant::now();
    let x_rows: Vec<(DagId, DagId)> = arena.rows(x).to_vec();
    st.traversal_ns += t_tr.elapsed().as_nanos();

    for (k, &(l, r)) in x_rows.iter().enumerate() {
        let t_w = Instant::now();
        let mut p_l = pfx.clone();
        p_l.push(ScopeStep::RowL(k));
        let st_l = if r == DAG_SCOPE_KEY {
            let mut s = Vec::with_capacity(stack.len() + 1);
            s.push(p_l.clone());
            s.extend_from_slice(stack);
            s
        } else {
            stack.to_vec()
        };
        st.witness_build_ns += t_w.elapsed().as_nanos();

        for tl in eval_step_prof(arena, depth, &p_l, &st_l, env, l, st) {
            let t_rec = Instant::now();
            let mut next_rows = x_rows.clone();
            next_rows[k] = (tl.out, r);
            let next_id = arena.mk_rows(next_rows);
            st.mk_rows_calls += 1;
            st.node_recon_ns += t_rec.elapsed().as_nanos();
            out.push(TraceOut {
                out: next_id,
                events: tl.events,
            });
        }

        let t_w2 = Instant::now();
        let mut p_r = pfx.clone();
        p_r.push(ScopeStep::RowR(k));
        st.witness_build_ns += t_w2.elapsed().as_nanos();

        for tr in eval_step_prof(arena, depth, &p_r, stack, env, r, st) {
            let t_rec = Instant::now();
            let mut next_rows = x_rows.clone();
            next_rows[k] = (l, tr.out);
            let next_id = arena.mk_rows(next_rows);
            st.mk_rows_calls += 1;
            st.node_recon_ns += t_rec.elapsed().as_nanos();
            out.push(TraceOut {
                out: next_id,
                events: tr.events,
            });
        }
    }
    st.traces_emitted += out.len() as u64;
    out
}

fn eval_go_prof(
    arena: &mut DagArena,
    depth: usize,
    pol: &LinearPolicyMap,
    env: DagId,
    fuel: usize,
    cur: DagId,
    acc_evs: &[HitEvent],
    st: &mut ProfStats,
) -> (Vec<TraceOut>, Vec<TraceOut>) {
    let t_c = Instant::now();
    let ok = check_coherent(acc_evs) && check_upper_bounds(pol, acc_evs);
    st.constraint_ns += t_c.elapsed().as_nanos();
    if !ok {
        return (vec![], vec![]);
    }
    if fuel == 0 {
        st.is_normal_calls += 1;
        let normal = eval_step_prof(arena, depth, &vec![], &vec![], env, cur, st).is_empty();
        let tr = TraceOut {
            out: cur,
            events: acc_evs.to_vec(),
        };
        return if normal {
            (vec![tr], vec![])
        } else {
            (vec![], vec![tr])
        };
    }
    let steps = eval_step_prof(arena, depth, &vec![], &vec![], env, cur, st);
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
    for step in steps {
        let t_w = Instant::now();
        let mut next_evs = acc_evs.to_vec();
        next_evs.extend(step.events);
        st.witness_build_ns += t_w.elapsed().as_nanos();

        let t_c2 = Instant::now();
        let ok2 = check_coherent(&next_evs) && check_upper_bounds(pol, &next_evs);
        st.constraint_ns += t_c2.elapsed().as_nanos();
        if ok2 {
            let (d, f) = eval_go_prof(arena, depth, pol, env, fuel - 1, step.out, &next_evs, st);
            done.extend(d);
            frontier.extend(f);
        }
    }
    (done, frontier)
}

fn main() {
    println!("=== `envBitsEq` Component Profiler (Unoptimized Reference) ===");
    println!(
        "{:>4} | {:>9} | {:>10} | {:>8} | {:>8} | {:>8} | {:>8} | {:>8} | {:>6} | {:>6}",
        "bits",
        "wall(ms)",
        "step_calls",
        "lut(%)",
        "trav(%)",
        "recon(%)",
        "wit(%)",
        "chk(%)",
        "mk_row",
        "chains"
    );
    println!("{}", "-".repeat(104));

    for &len in &[4usize, 8, 16, 24, 32, 48, 64] {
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

        let mut l = DAG_ZERO;
        let mut r = DAG_ZERO;
        for k in 0..len {
            let bit = (k % 3) == 0;
            l = a.row(l, if bit { tag1l } else { tag0l });
            r = a.row(r, if bit { tag1r } else { tag0r });
        }
        let lp = a.mk_rows(vec![(l, tag_ll), (r, tag_lr)]);
        let pol = LinearPolicyMap::new();

        // Pure uninstrumented wall time first
        let mut a_clean = a.clone();
        let t_clean = Instant::now();
        let clean_res = eval_terminal_values(&mut a_clean, 1, len + 1, &pol, &[], env, lp);
        let wall_clean: Duration = t_clean.elapsed();
        assert_eq!(clean_res, vec![DAG_ZERO]);

        // Instrumented breakdown
        let mut st = ProfStats::default();
        let (done, _) = eval_go_prof(&mut a, 1, &pol, env, len + 1, lp, &[], &mut st);
        assert_eq!(done.len(), 1);
        let sum_ns = (st.rule_lookup_ns
            + st.traversal_ns
            + st.node_recon_ns
            + st.witness_build_ns
            + st.constraint_ns)
            .max(1) as f64;
        println!(
            "{:>4} | {:>9.3} | {:>10} | {:>7.1}% | {:>7.1}% | {:>7.1}% | {:>7.1}% | {:>7.1}% | {:>6} | {:>6}",
            len,
            wall_clean.as_secs_f64() * 1000.0,
            st.eval_step_calls,
            100.0 * (st.rule_lookup_ns as f64) / sum_ns,
            100.0 * (st.traversal_ns as f64) / sum_ns,
            100.0 * (st.node_recon_ns as f64) / sum_ns,
            100.0 * (st.witness_build_ns as f64) / sum_ns,
            100.0 * (st.constraint_ns as f64) / sum_ns,
            st.mk_rows_calls,
            st.chain_pairs
        );
    }
}
