//! Rust Differential CLI Runner for `fos_kernel_wasm::witness_eval`
//! Reads the exact same tab-separated stdin specs as `shared/kernel/diff-oracle.lean`.

use fos_kernel_wasm::witness_eval::*;
use std::io::{self, Read};

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).expect("read stdin");

    for line in input.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let cols: Vec<&str> = line.split('\t').collect();
        assert_eq!(cols.len(), 7, "malformed line: {}", line);
        let name = cols[0];
        let depth: usize = cols[1].parse().expect("depth");
        let fuel: usize = cols[2].parse().expect("fuel");

        let mut arena = DagArena::new();
        let env = arena.parse_sexp(cols[3]).expect("parse env");
        let expr = arena.parse_sexp(cols[4]).expect("parse expr");

        let mut pol = LinearPolicyMap::new();
        let mut obligations = Vec::new();
        if !cols[5].is_empty() && cols[5] != "-" {
            for part in cols[5].split('|') {
                let fs: Vec<&str> = part.split(':').collect();
                assert_eq!(fs.len(), 3, "bad policy entry: {}", part);
                let slot = arena.parse_sexp(fs[0]).expect("parse policy slot");
                let min_use: usize = fs[1].parse().expect("min_use");
                let max_use: Option<usize> = if fs[2] == "-" {
                    None
                } else {
                    Some(fs[2].parse().expect("max_use"))
                };
                pol.insert((env, slot), ResourceBounds { min_use, max_use });
                obligations.push((env, slot));
            }
        }

        let mut func_slots = Vec::new();
        if !cols[6].is_empty() && cols[6] != "-" {
            for part in cols[6].split('|') {
                func_slots.push(arena.parse_sexp(part).expect("parse func slot"));
            }
        }

        let st_ref = eval_classified(
            &mut arena,
            depth,
            fuel,
            &pol,
            &obligations,
            &func_slots,
            env,
            expr,
        );
        let mut cache = ParamEvalCache::new();
        let st_opt = eval_classified_opt(
            &mut cache,
            &mut arena,
            depth,
            fuel,
            &pol,
            &obligations,
            &func_slots,
            env,
            expr,
        );

        let extract_sigs = |arena: &DagArena, st: &EvalStatus| -> String {
            match st {
                EvalStatus::Terminated(ws)
                | EvalStatus::Suspended(ws)
                | EvalStatus::BudgetExhausted(ws) => canonical_witness_sigs(arena, ws).join("|"),
                EvalStatus::RejectedByConstraints | EvalStatus::InconsistentWorkspace => {
                    String::new()
                }
            }
        };

        let sigs_ref = extract_sigs(&arena, &st_ref);
        let sigs_opt = extract_sigs(&arena, &st_opt);
        assert_eq!(
            st_ref.tag(),
            st_opt.tag(),
            "Rust ref-vs-opt status mismatch on {}: ref={} opt={}",
            name,
            st_ref.tag(),
            st_opt.tag()
        );
        assert_eq!(
            sigs_ref, sigs_opt,
            "Rust ref-vs-opt witness provenance mismatch on {}",
            name
        );
        println!("{}\t{}\t{}", name, st_opt.tag(), sigs_opt);
    }
}
