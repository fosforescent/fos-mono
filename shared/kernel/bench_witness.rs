//! Stage 3 Empirical Benchmarks for `fos_kernel_wasm::witness_eval`:
//!   1. Ackermann bitmask encoding overflow cliff vs. hash-consed `DagArena`
//!   2. Deep recursive structures (bitstring matching & deep spines)
//!   3. Wide coproducts (16, 64, 256 alternatives)
//!   4. Repeated identical subgraphs (structural sharing: 2^16 leaves in 19 DagIds)
//!   5. Large relational joins via 5-rule `chain` (50, 100, 200 tuples)
//!   6. Correlated nondeterministic branching & witness growth (unfiltered vs. incremental pruning)

use fos_kernel_wasm::witness_eval::*;
use std::time::Instant;

fn main() {
    println!("=== FOS Stage 3 Witness-Evaluator Benchmarks ===\n");

    // 1. Ackermann bitmask vs. hash-consed DAG
    println!("1) Ackermann Bitmask Encoding vs. Hash-Consed DagArena:");
    {
        let mut a = DagArena::new();
        for n in 0..=5 {
            let idx = a.f_index(n);
            let ack = a.try_ackermann_encode(idx);
            println!("   f_index({}) -> ackermann_u128={:?}, dag_nodes={}", n, ack, a.node_count());
        }
        let t0 = Instant::now();
        let deep = a.f_index(1000);
        let dt = t0.elapsed();
        println!(
            "   f_index(1000) -> ackermann_u128={:?}, dag_nodes={}, build={:?}\n",
            a.try_ackermann_encode(deep),
            a.node_count(),
            dt
        );
    }

    // 2. Deep recursive bitstring matching (`envBitsEq` via 3-row 5-rule `chain`):
    //    Side-by-side Unoptimized Reference vs. Optimized (`ParamEvalCache` + `EnvIndex`) vs. Native `bits_eq_fast`
    println!("2) Deep Recursive Structural Matching (3-row `envBitsEq`, Unopt vs. Opt vs. Native):");
    for &len in &[8usize, 24, 64] {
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

        let mut a_ref = a.clone();
        let t_ref = Instant::now();
        let res_ref = eval_terminal_values(&mut a_ref, 1, len + 1, &pol, &[], env, lp);
        let dt_ref = t_ref.elapsed();

        let mut a_opt = a.clone();
        let mut cache = ParamEvalCache::new();
        let t_opt = Instant::now();
        let res_opt = eval_terminal_values_opt(&mut cache, &mut a_opt, 1, len + 1, &pol, &[], env, lp);
        let dt_opt = t_opt.elapsed();

        let t_nat = Instant::now();
        let res_nat = bits_eq_fast(&a, l, r, tag0l, tag1l, tag0r, tag1r);
        let dt_nat = t_nat.elapsed();

        let t_wit = Instant::now();
        let res_wit = bits_eq_fast_with_witness(
            &a, env, l, r, tag0l, tag1l, tag0r, tag1r, &pol, &[],
        );
        let dt_wit = t_wit.elapsed();

        assert_eq!(res_ref, vec![DAG_ZERO]);
        assert_eq!(res_opt, vec![DAG_ZERO]);
        assert!(res_nat);
        assert!(res_wit.is_some());
        println!(
            "   len={:2} bits -> unopt={:>8.3}ms, opt={:>6.3}ms ({:>5.1}x, hits={}/{}), fast_wit={:?}, fast_bool={:?}",
            len,
            dt_ref.as_secs_f64() * 1000.0,
            dt_opt.as_secs_f64() * 1000.0,
            dt_ref.as_secs_f64() / dt_opt.as_secs_f64().max(1e-9),
            cache.step_cache_hits,
            cache.step_cache_hits + cache.step_cache_misses,
            dt_wit,
            dt_nat
        );
    }
    println!();

    // 3. Wide coproducts (16, 64, 256 alternatives): Unopt vs. Opt (`EnvIndex`)
    println!("3) Wide Coproducts (single-step selection + coherence, Unopt vs. Opt):");
    for &width in &[16usize, 64, 256] {
        let mut a = DagArena::new();
        let i2 = a.f_index(2);
        let slot_x = a.row(DAG_ONE, i2);
        let var_x = a.f_var_ref(0, slot_x);
        let mut rows = Vec::with_capacity(width);
        for k in 0..width {
            let v = a.f_index(k + 3);
            rows.push((v, var_x));
        }
        let env = a.mk_rows(rows);
        let expr = a.scope_node(var_x);
        let pol = LinearPolicyMap::new();

        let mut a_ref = a.clone();
        let t_ref = Instant::now();
        let res_ref = eval_terminal_values(&mut a_ref, 0, 2, &pol, &[], env, expr);
        let dt_ref = t_ref.elapsed();

        let mut a_opt = a.clone();
        let mut cache = ParamEvalCache::new();
        let t_opt = Instant::now();
        let res_opt = eval_terminal_values_opt(&mut cache, &mut a_opt, 0, 2, &pol, &[], env, expr);
        let dt_opt = t_opt.elapsed();
        assert_eq!(res_ref.len(), width);
        assert_eq!(res_opt.len(), width);
        println!(
            "   width={:3} -> unopt={:>8.3}ms, opt={:>7.3}ms ({:>5.1}x)",
            width,
            dt_ref.as_secs_f64() * 1000.0,
            dt_opt.as_secs_f64() * 1000.0,
            dt_ref.as_secs_f64() / dt_opt.as_secs_f64().max(1e-9),
        );
    }
    println!();

    // 4. Repeated identical subgraphs (structural sharing)
    println!("4) Repeated Identical Subgraphs (Hash-Consed DAG Sharing):");
    for &depth in &[8u32, 16, 24] {
        let mut a = DagArena::new();
        let t0 = Instant::now();
        let mut cur = DAG_ONE;
        for _ in 0..depth {
            cur = a.row(cur, cur);
        }
        let dt = t0.elapsed();
        let logical_leaves: u64 = 1u64 << depth;
        println!(
            "   depth={:2} -> logical_leaves={:8}, interned_dag_nodes={:2}, build={:?}",
            depth,
            logical_leaves,
            a.node_count(),
            dt
        );
    }
    println!();

    // 5. Large relational equi-join via 5-rule `chain` (`DeptMgr ∘ EmpDept`) — Unopt vs. Opt vs. OpaqueLookup
    println!("5) Relational Equi-Join (50, 100, 200 tuples — Unopt `chain` vs. Opt `chain` vs. 2-Stage `OpaqueLookup`):");
    for &n in &[50usize, 100, 200] {
        let mut a = DagArena::new();
        let i2 = a.f_index(2);
        let i3 = a.f_index(3);
        let i4 = a.f_index(4);
        let i5 = a.f_index(5);
        let i6 = a.f_index(6);
        let tag_emp = a.row(DAG_ONE, i2);
        let tag_dept = a.row(DAG_ONE, i3);
        let tag_mgr = a.row(DAG_ONE, i4);
        let bit0 = a.row(DAG_ONE, i5);
        let bit1 = a.row(DAG_ONE, i6);
        let mk_key = |arena: &mut DagArena, domain: DagId, mut val: usize| -> DagId {
            let mut acc = DAG_ZERO;
            for _ in 0..8 {
                let b = if (val & 1) == 1 { bit1 } else { bit0 };
                acc = arena.row(acc, b);
                val >>= 1;
            }
            arena.row(domain, acc)
        };
        let mut emp_dept = Vec::with_capacity(n);
        let mut dept_mgr = Vec::with_capacity(10);
        let mut q_emp = DAG_ZERO;
        for k in 0..n {
            let emp = mk_key(&mut a, tag_emp, k);
            let dept = mk_key(&mut a, tag_dept, k % 10);
            emp_dept.push((dept, emp));
            if k == n / 2 {
                q_emp = emp;
            }
        }
        for d in 0..10 {
            let dept = mk_key(&mut a, tag_dept, d);
            let mgr = mk_key(&mut a, tag_mgr, d);
            dept_mgr.push((mgr, dept));
        }
        let rel1 = a.mk_rows(emp_dept);
        let rel2 = a.mk_rows(dept_mgr);
        let join_env = a.row(rel2, rel1);
        let pol = LinearPolicyMap::new();

        let mut a_ref = a.clone();
        let t_ref = Instant::now();
        let res_ref = eval_terminal_values(&mut a_ref, 1, 1, &pol, &[], join_env, q_emp);
        let dt_ref = t_ref.elapsed();

        let mut a_opt = a.clone();
        let mut cache = ParamEvalCache::new();
        let t_opt = Instant::now();
        let res_opt = eval_terminal_values_opt(&mut cache, &mut a_opt, 1, 1, &pol, &[], join_env, q_emp);
        let dt_opt = t_opt.elapsed();

        // 2-stage OpaqueLookup (encoding-invariant, works even on Peano keys!)
        let mut cache_op = ParamEvalCache::new();
        let t_op = Instant::now();
        let d_hits = cache_op.eval_step_param(&mut a, EvalMode::OpaqueLookup, rel1, q_emp);
        let mut op_res = Vec::new();
        for dh in d_hits {
            for mh in cache_op.eval_step_param(&mut a, EvalMode::OpaqueLookup, rel2, dh.out) {
                op_res.push(mh.out);
            }
        }
        let dt_op = t_op.elapsed();

        assert_eq!(res_ref, res_opt);
        assert_eq!(res_ref, op_res);
        println!(
            "   tuples={:3} -> unopt={:>7.3}ms, opt={:>7.3}ms ({:>4.1}x), opaque={:?}",
            n,
            dt_ref.as_secs_f64() * 1000.0,
            dt_opt.as_secs_f64() * 1000.0,
            dt_ref.as_secs_f64() / dt_opt.as_secs_f64().max(1e-9),
            dt_op
        );
    }
    println!();

    // 6. Correlated nondeterministic branching: Unfiltered vs. Incremental vs. Opt (Trace-Quotient + ParamMemo)
    println!("6) Correlated Branching (`let x = choose_k in (x, x, x, x)`) — Unfiltered vs. Inc vs. Opt:");
    for &choices in &[2usize, 3, 4] {
        let mut a = DagArena::new();
        let i2 = a.f_index(2);
        let slot_x = a.row(DAG_ONE, i2);
        let var_x = a.f_var_ref(0, slot_x);
        let mut rows = Vec::with_capacity(choices);
        for k in 0..choices {
            let v = a.f_index(k + 3);
            rows.push((v, var_x));
        }
        let env = a.mk_rows(rows);
        let p2 = a.f_pair(var_x, var_x);
        let p4 = a.f_pair(p2, p2);
        let expr = a.scope_node(p4);
        let pol = LinearPolicyMap::new();

        let t_unfilt = Instant::now();
        let all_traces = eval_reach_all(&mut a, 0, 4, env, expr);
        let dt_unfilt = t_unfilt.elapsed();

        let t_inc = Instant::now();
        let st_inc = eval_classified(&mut a, 0, 4, &pol, &[], &[], env, expr);
        let dt_inc = t_inc.elapsed();
        let kept_inc = match &st_inc {
            EvalStatus::Terminated(ws) => ws.len(),
            _ => 0,
        };

        let mut cache = ParamEvalCache::new();
        let t_opt = Instant::now();
        let st_opt = eval_classified_opt(&mut cache, &mut a, 0, 4, &pol, &[], &[], env, expr);
        let dt_opt = t_opt.elapsed();
        let kept_opt = match &st_opt {
            EvalStatus::Terminated(ws) => ws.len(),
            _ => 0,
        };
        println!(
            "   choices={} -> unfilt={:5} ({:>6.2}ms), inc={:3} ({:>5.2}ms), opt_quot={:2} ({:>5.3}ms, {:>5.1}x vs unfilt)",
            choices,
            all_traces.len(),
            dt_unfilt.as_secs_f64() * 1000.0,
            kept_inc,
            dt_inc.as_secs_f64() * 1000.0,
            kept_opt,
            dt_opt.as_secs_f64() * 1000.0,
            dt_unfilt.as_secs_f64() / dt_opt.as_secs_f64().max(1e-9),
        );
    }
}
