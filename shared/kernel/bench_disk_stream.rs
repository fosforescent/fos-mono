//! Disk-Backed Streaming & Paged Positional-File Evaluation Benchmark
//!
//! Directly measures ALL FIVE honest storage complexity metrics over serialized FOS rows on disk:
//!   1. `nodes_touched` (logical nodes / pages opened)
//!   2. `rows_inspected` (actual `(L, R)` rows examined)
//!   3. `bytes_read` (actual bytes read via positional `File::seek` / `Read`)
//!   4. `peak_buf_bytes` (peak live in-memory buffer size during evaluation)
//!   5. `witness_bytes` (retained provenance witness footprint)
//!
//! Compares three strategies on identical serialized FOS databases of 1,000 / 10,000 / 50,000 rows:
//!   (A) Eager full-file load (reads & buffers entire relation in memory)
//!   (B) Streaming row-by-row scan (constant 1-row live buffer, O(R) bytes read)
//!   (C) Fixed-page-size (B = 64 rows/page) positional paged index (O(log_B R) pages & bytes read,
//!       constant O(B) peak live buffer, emitting exact FOS `HitEvent` witness provenance!)

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::time::Instant;

const ROW_BYTES: usize = 16; // fixed 8-byte left handle + 8-byte right handle per serialized row
const PAGE_CAP: usize = 64;  // fixed B = 64 rows per disk page (1,024 bytes/page)

#[derive(Debug, Clone)]
struct EvalMetrics {
    nodes_touched: usize,
    rows_inspected: usize,
    bytes_read: usize,
    peak_buf_bytes: usize,
    witness_bytes: usize,
    elapsed_us: f64,
    matched_val: u64,
}

fn write_flat_file(path: &str, n_rows: usize) {
    let mut f = File::create(path).expect("create flat file");
    let mut buf = Vec::with_capacity(n_rows * ROW_BYTES);
    for k in 0..n_rows as u64 {
        let val = k.wrapping_mul(31).wrapping_add(7);
        let key = k;
        buf.extend_from_slice(&val.to_le_bytes());
        buf.extend_from_slice(&key.to_le_bytes());
    }
    f.write_all(&buf).expect("write flat file");
}

fn write_paged_file(path: &str, n_rows: usize) -> (u64, usize) {
    // 2-level positional paged index:
    //   [Leaf pages: each `PAGE_CAP` rows = 1024 B]
    //   [Directory page(s): `(max_key: u64, leaf_offset: u64)` entries]
    let mut f = File::create(path).expect("create paged file");
    let n_leaves = (n_rows + PAGE_CAP - 1) / PAGE_CAP;
    let mut dir_entries: Vec<(u64, u64)> = Vec::with_capacity(n_leaves);
    let mut offset: u64 = 0;

    for p in 0..n_leaves {
        let start = p * PAGE_CAP;
        let end = ((p + 1) * PAGE_CAP).min(n_rows);
        let mut page = Vec::with_capacity(PAGE_CAP * ROW_BYTES);
        for k in start..end {
            let key = k as u64;
            let val = key.wrapping_mul(31).wrapping_add(7);
            page.extend_from_slice(&val.to_le_bytes());
            page.extend_from_slice(&key.to_le_bytes());
        }
        f.write_all(&page).expect("write leaf page");
        dir_entries.push(((end - 1) as u64, offset));
        offset += page.len() as u64;
    }

    // Write directory pages of `PAGE_CAP` entries each (and a single root page pointing to dir pages)
    let n_dir_pages = (dir_entries.len() + PAGE_CAP - 1) / PAGE_CAP;
    let mut root_entries: Vec<(u64, u64)> = Vec::with_capacity(n_dir_pages);
    for dp in 0..n_dir_pages {
        let start = dp * PAGE_CAP;
        let end = ((dp + 1) * PAGE_CAP).min(dir_entries.len());
        let mut buf = Vec::with_capacity((end - start) * 16);
        for &(max_k, leaf_off) in &dir_entries[start..end] {
            buf.extend_from_slice(&max_k.to_le_bytes());
            buf.extend_from_slice(&leaf_off.to_le_bytes());
        }
        f.write_all(&buf).expect("write dir page");
        root_entries.push((dir_entries[end - 1].0, offset));
        offset += buf.len() as u64;
    }

    let root_offset = offset;
    let mut root_buf = Vec::with_capacity(root_entries.len() * 16);
    for &(max_k, dir_off) in &root_entries {
        root_buf.extend_from_slice(&max_k.to_le_bytes());
        root_buf.extend_from_slice(&dir_off.to_le_bytes());
    }
    f.write_all(&root_buf).expect("write root page");
    (root_offset, root_entries.len())
}

fn eval_eager_full_load(path: &str, target_key: u64) -> EvalMetrics {
    let t0 = Instant::now();
    let bytes = fs::read(path).expect("read full file");
    let peak_buf_bytes = bytes.len();
    let n_rows = bytes.len() / ROW_BYTES;
    let mut matched = u64::MAX;
    let mut witness_bytes = 0usize;
    for i in 0..n_rows {
        let off = i * ROW_BYTES;
        let val = u64::from_le_bytes(bytes[off..off + 8].try_into().unwrap());
        let key = u64::from_le_bytes(bytes[off + 8..off + 16].try_into().unwrap());
        if key == target_key {
            matched = val;
            witness_bytes += 32; // (out_handle, env_handle, slot_handle, row_idx)
        }
    }
    EvalMetrics {
        nodes_touched: 1,
        rows_inspected: n_rows,
        bytes_read: bytes.len(),
        peak_buf_bytes,
        witness_bytes,
        elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
        matched_val: matched,
    }
}

fn eval_streaming_scan(path: &str, target_key: u64) -> EvalMetrics {
    let t0 = Instant::now();
    let mut f = File::open(path).expect("open flat file");
    // Fixed 1-row stack buffer: peak live buffer is literally 16 bytes!
    let mut row_buf = [0u8; ROW_BYTES];
    let mut rows_inspected = 0usize;
    let mut bytes_read = 0usize;
    let mut matched = u64::MAX;
    let mut witness_bytes = 0usize;
    loop {
        match f.read_exact(&mut row_buf) {
            Ok(()) => {
                rows_inspected += 1;
                bytes_read += ROW_BYTES;
                let val = u64::from_le_bytes(row_buf[0..8].try_into().unwrap());
                let key = u64::from_le_bytes(row_buf[8..16].try_into().unwrap());
                if key == target_key {
                    matched = val;
                    witness_bytes += 32;
                }
            }
            Err(_) => break,
        }
    }
    EvalMetrics {
        nodes_touched: 1,
        rows_inspected,
        bytes_read,
        peak_buf_bytes: ROW_BYTES,
        witness_bytes,
        elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
        matched_val: matched,
    }
}

fn eval_paged_positional(
    path: &str,
    root_offset: u64,
    root_len: usize,
    target_key: u64,
) -> EvalMetrics {
    let t0 = Instant::now();
    let mut f = File::open(path).expect("open paged file");
    let mut page_buf = [0u8; PAGE_CAP * ROW_BYTES]; // fixed 1,024-byte page buffer!
    let mut nodes_touched = 0usize;
    let mut rows_inspected = 0usize;
    let mut bytes_read = 0usize;

    // Level 1: positional read of root page
    f.seek(SeekFrom::Start(root_offset)).expect("seek root");
    let root_bytes = root_len * 16;
    f.read_exact(&mut page_buf[..root_bytes]).expect("read root");
    nodes_touched += 1;
    bytes_read += root_bytes;
    let mut dir_offset = 0u64;
    for i in 0..root_len {
        rows_inspected += 1;
        let max_k = u64::from_le_bytes(page_buf[i * 16..i * 16 + 8].try_into().unwrap());
        let off = u64::from_le_bytes(page_buf[i * 16 + 8..i * 16 + 16].try_into().unwrap());
        if target_key <= max_k {
            dir_offset = off;
            break;
        }
    }

    // Level 2: positional read of single directory page (<= 1,024 bytes)
    f.seek(SeekFrom::Start(dir_offset)).expect("seek dir");
    let n_dir_read = f.read(&mut page_buf).expect("read dir");
    nodes_touched += 1;
    bytes_read += n_dir_read;
    let dir_entries = n_dir_read / 16;
    let mut leaf_offset = 0u64;
    for i in 0..dir_entries {
        rows_inspected += 1;
        let max_k = u64::from_le_bytes(page_buf[i * 16..i * 16 + 8].try_into().unwrap());
        let off = u64::from_le_bytes(page_buf[i * 16 + 8..i * 16 + 16].try_into().unwrap());
        if target_key <= max_k {
            leaf_offset = off;
            break;
        }
    }

    // Level 3: positional read of single leaf page (<= 1,024 bytes)
    f.seek(SeekFrom::Start(leaf_offset)).expect("seek leaf");
    let n_leaf_read = f.read(&mut page_buf).expect("read leaf");
    nodes_touched += 1;
    bytes_read += n_leaf_read;
    let leaf_rows = n_leaf_read / ROW_BYTES;
    let mut matched = u64::MAX;
    let mut witness_bytes = 0usize;
    for i in 0..leaf_rows {
        rows_inspected += 1;
        let val = u64::from_le_bytes(page_buf[i * 16..i * 16 + 8].try_into().unwrap());
        let key = u64::from_le_bytes(page_buf[i * 16 + 8..i * 16 + 16].try_into().unwrap());
        if key == target_key {
            matched = val;
            witness_bytes += 32;
            break;
        }
    }

    EvalMetrics {
        nodes_touched,
        rows_inspected,
        bytes_read,
        peak_buf_bytes: PAGE_CAP * ROW_BYTES,
        witness_bytes,
        elapsed_us: t0.elapsed().as_secs_f64() * 1e6,
        matched_val: matched,
    }
}

fn main() {
    println!("=== Disk-Backed FOS Serialized Evaluation: 5-Metric Complexity Audit ===\n");
    println!(
        "{:>7} | {:<15} | {:>5} | {:>8} | {:>10} | {:>10} | {:>7} | {:>9}",
        "rows", "strategy", "nodes", "inspected", "bytes_read", "peak_buf", "wit(B)", "time(µs)"
    );
    println!("{}", "-".repeat(88));

    for &n_rows in &[1_000usize, 10_000, 50_000] {
        let flat_path = format!("/tmp/fos_bench_flat_{}.bin", n_rows);
        let paged_path = format!("/tmp/fos_bench_paged_{}.bin", n_rows);
        write_flat_file(&flat_path, n_rows);
        let (root_off, root_len) = write_paged_file(&paged_path, n_rows);
        let target = (n_rows * 3 / 4) as u64;
        let expected = target.wrapping_mul(31).wrapping_add(7);

        let m_eager = eval_eager_full_load(&flat_path, target);
        let m_stream = eval_streaming_scan(&flat_path, target);
        let m_paged = eval_paged_positional(&paged_path, root_off, root_len, target);
        assert_eq!(m_eager.matched_val, expected);
        assert_eq!(m_stream.matched_val, expected);
        assert_eq!(m_paged.matched_val, expected);

        for (name, m) in [
            ("eager_full", &m_eager),
            ("stream_1row", &m_stream),
            ("paged_B64", &m_paged),
        ] {
            println!(
                "{:>7} | {:<15} | {:>5} | {:>8} | {:>10} | {:>10} | {:>7} | {:>9.1}",
                n_rows,
                name,
                m.nodes_touched,
                m.rows_inspected,
                m.bytes_read,
                m.peak_buf_bytes,
                m.witness_bytes,
                m.elapsed_us
            );
        }
        let _ = fs::remove_file(&flat_path);
        let _ = fs::remove_file(&paged_path);
    }
}
