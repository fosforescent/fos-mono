/**
 * FOS Kernel Host Runtime (TypeScript boundary over `fos_kernel_wasm.wasm`)
 *
 * Aligns with:
 *   - `docs/language-design.md`: single `CapabilityHandler.receive(query: Handle)` delivery boundary,
 *     scoped handles, pluggable modalities & coercions (`μ ⇒ ν`), pure `(Node, Node)` literals.
 *   - `shared/kernel.lean` & `shared/kernel-wasm/src/lib.rs`: hash-consed `Node := Set(Expr)` /
 *     `Expr := (Node, Node)` core with `ZERO = 0`, `ONE = 1`, rigid `intro`s, `checkRow`, `coe`, `hcomp`.
 */
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type NodeId = number

/** Raw WASM exports produced by `shared/kernel-wasm/src/lib.rs`. */
export interface WasmKernelExports {
  fos_init(): void
  fos_zero(): number
  fos_one(): number
  fos_attach(node: number, left: number, right: number): number
  fos_single(left: number, right: number): number
  fos_proj_fst(node: number): number
  fos_proj_snd(node: number): number
  fos_inl(a: number): number
  fos_inr(b: number): number
  fos_nat(n: number): number
  fos_nat_value(node: number): number
  fos_bit0(): number
  fos_bit1(): number
  fos_bit0_seq(): number
  fos_bit1_seq(): number
  fos_par_branches(a: number, b: number): number
  fos_seq_to_par(bSeq: number): number
  fos_par_to_seq(bPar: number): number
  fos_check_bit_naturality(scope: number, modNode: number, b: number): number
  fos_ind_bit(
    scope: number,
    modNode: number,
    motive: number,
    p0: number,
    p1: number,
    b: number,
  ): number
  fos_match_pattern(pat: number, target: number): number
  fos_strictly_more_specific(p1: number, p2: number): number
  fos_resolve_all(tree: number, target: number): number
  fos_intro(id: number, kind: number, ty: number): number
  fos_native(capId: number): number
  fos_can_case_split(node: number): number
  fos_rank(node: number): number
  fos_subst(varId: number, val: number, target: number): number
  fos_path_at_zero(dimId: number, body: number): number
  fos_path_at_one(dimId: number, body: number): number
  fos_root_scope(): number
  fos_can_coerce(scope: number, fromMod: number, toMod: number): number
  fos_norm_pure(node: number, fuel: number): number
  fos_conv_pure(scope: number, modNode: number, a: number, b: number): number
  fos_check_row(scope: number, ctx: number, modNode: number, ty: number, term: number): number
  fos_check_path(
    scope: number,
    ctx: number,
    modNode: number,
    dimId: number,
    tyLine: number,
    a: number,
    b: number,
    body: number,
  ): number
  fos_coe(dimId: number, typeLine: number, r: number, s: number, val: number): number
  fos_hcomp(dimId: number, ty: number, base: number, walls: number): number
  fos_row_count(node: number): number
  fos_row_left(node: number, idx: number): number
  fos_row_right(node: number, idx: number): number
  fos_kernel_self_test(): number
}

// Bootstrap capability IDs — must stay in sync with `shared/kernel.lean` and `shared/kernel-wasm/src/lib.rs`
export const CAP = {
  MOD_SHOW: 0,
  MOD_PURE: 1,
  MOD_CHECK: 2,
  MOD_EVAL: 3,
  MOD_LINEAR_EVAL: 4,
  INTERVAL: 5,
  COE: 6,
  HCOMP: 7,
  SUCC: 8,
  CID: 9,
  // Vocabulary keys (ordinary native nodes in root scope, not privileged opcodes)
  KEY_TARGET: 10,
  KEY_MODALITY: 11,
  KEY_ARG: 12,
  KEY_CONT: 13,
  KEY_VALUE: 14,
  KEY_DERIVATION: 15,
  KEY_OFFER: 16,
  KEY_BINDINGS: 17,
  KEY_PRODUCER: 18,
  TYPE_STRING: 20,
} as const

/**
 * Uniform capability boundary from `docs/language-design.md`:
 * resolving `receive(query)` acknowledges delivery admission (not synchronous completion).
 * Answers are submitted as expressions to the continuation capability carried in `query`.
 */
export interface CapabilityHandler {
  receive(query: Handle): Promise<void>
}

export interface RegisterOptions {
  /** Optional parent modality `ν` so this capability/modality registers coercion `(ν, this)`. */
  subModalityOf?: Handle
}

export interface RequestOptions {
  modality?: Handle
  timeoutMs?: number
}

export interface ResolvedMatch {
  handler: Handle
  bindings: Handle
}

/**
 * Scoped attachment runtime owning the WASM kernel arena and local capability table.
 * Native handlers remain private to the attachment and are only reached through `Handle`s.
 */
export class KernelRuntime {
  readonly wasm: WasmKernelExports
  private scopeId: NodeId
  private ctxId: NodeId
  private resolverTreeId: NodeId
  private nextCapId = 1000
  private readonly handlers = new Map<NodeId, CapabilityHandler>()
  private readonly capNames = new Map<NodeId, string>()
  private readonly capsByName = new Map<string, NodeId>()

  readonly ZERO: Handle
  readonly ONE: Handle
  readonly BIT0: Handle
  readonly BIT1: Handle
  readonly BIT0_SEQ: Handle
  readonly BIT1_SEQ: Handle
  readonly CAP_CID: Handle
  readonly MOD_SHOW: Handle
  readonly MOD_PURE: Handle
  readonly MOD_CHECK: Handle
  readonly MOD_EVAL: Handle
  readonly MOD_LINEAR_EVAL: Handle
  readonly KEY_TARGET: Handle
  readonly KEY_MODALITY: Handle
  readonly KEY_ARG: Handle
  readonly KEY_CONT: Handle
  readonly KEY_VALUE: Handle
  readonly KEY_DERIVATION: Handle
  readonly KEY_OFFER: Handle
  readonly KEY_BINDINGS: Handle
  readonly KEY_PRODUCER: Handle
  readonly TYPE_STRING: Handle

  private constructor(wasm: WasmKernelExports) {
    this.wasm = wasm
    this.wasm.fos_init()
    this.scopeId = this.wasm.fos_root_scope()
    this.ctxId = this.wasm.fos_zero()
    this.resolverTreeId = this.wasm.fos_zero()

    this.ZERO = this.handle(this.wasm.fos_zero())
    this.ONE = this.handle(this.wasm.fos_one())
    this.BIT0 = this.handle(this.wasm.fos_bit0())
    this.BIT1 = this.handle(this.wasm.fos_bit1())
    this.BIT0_SEQ = this.handle(this.wasm.fos_bit0_seq())
    this.BIT1_SEQ = this.handle(this.wasm.fos_bit1_seq())
    this.CAP_CID = this.handle(this.wasm.fos_native(CAP.CID))
    this.MOD_SHOW = this.handle(this.wasm.fos_native(CAP.MOD_SHOW))
    this.MOD_PURE = this.handle(this.wasm.fos_native(CAP.MOD_PURE))
    this.MOD_CHECK = this.handle(this.wasm.fos_native(CAP.MOD_CHECK))
    this.MOD_EVAL = this.handle(this.wasm.fos_native(CAP.MOD_EVAL))
    this.MOD_LINEAR_EVAL = this.handle(this.wasm.fos_native(CAP.MOD_LINEAR_EVAL))
    this.KEY_TARGET = this.handle(this.wasm.fos_native(CAP.KEY_TARGET))
    this.KEY_MODALITY = this.handle(this.wasm.fos_native(CAP.KEY_MODALITY))
    this.KEY_ARG = this.handle(this.wasm.fos_native(CAP.KEY_ARG))
    this.KEY_CONT = this.handle(this.wasm.fos_native(CAP.KEY_CONT))
    this.KEY_VALUE = this.handle(this.wasm.fos_native(CAP.KEY_VALUE))
    this.KEY_DERIVATION = this.handle(this.wasm.fos_native(CAP.KEY_DERIVATION))
    this.KEY_OFFER = this.handle(this.wasm.fos_native(CAP.KEY_OFFER))
    this.KEY_BINDINGS = this.handle(this.wasm.fos_native(CAP.KEY_BINDINGS))
    this.KEY_PRODUCER = this.handle(this.wasm.fos_native(CAP.KEY_PRODUCER))
    this.TYPE_STRING = this.handle(this.wasm.fos_native(CAP.TYPE_STRING))
  }

  /** Boot a fresh WASM kernel instance (defaults to the compiled `fos_kernel_wasm.wasm`). */
  static async create(wasmBytes?: Uint8Array): Promise<KernelRuntime> {
    let bytes = wasmBytes
    if (!bytes) {
      const here = dirname(fileURLToPath(import.meta.url))
      const wasmPath = join(here, '../target/wasm32-unknown-unknown/release/fos_kernel_wasm.wasm')
      bytes = new Uint8Array(await readFile(wasmPath))
    }
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
    const { instance } = await WebAssembly.instantiate(buf, {})
    return new KernelRuntime(instance.exports as unknown as WasmKernelExports)
  }

  /** Root handle for this attachment (initially empty node `0`). */
  root(): Handle {
    return this.ZERO
  }

  /** Current scope node (contains modality coercions and capability offers). */
  scope(): Handle {
    return this.handle(this.scopeId)
  }

  /** Current context node (contains introduced `(Type, Proof)` assumptions). */
  context(): Handle {
    return this.handle(this.ctxId)
  }

  /** Record an explicit assumption `(ty, term)` in this attachment's context. */
  introduceAssumption(ty: Handle, term: Handle): Handle {
    this.ctxId = this.wasm.fos_attach(this.ctxId, ty.id, term.id)
    return this.context()
  }

  handle(id: NodeId): Handle {
    return new Handle(this, id)
  }

  /** Register a capability handler in this attachment's scope and return its scoped Handle. */
  registerCapability(name: string, handler: CapabilityHandler, opts?: RegisterOptions): Handle {
    const capNumeric = this.nextCapId++
    const capId = this.wasm.fos_native(capNumeric)
    const offerId = this.wasm.fos_single(this.KEY_OFFER.id, capId)
    this.scopeId = this.wasm.fos_attach(this.scopeId, capId, offerId)
    if (opts?.subModalityOf) {
      this.scopeId = this.wasm.fos_attach(this.scopeId, opts.subModalityOf.id, capId)
    }
    this.handlers.set(capId, handler)
    this.capNames.set(capId, name)
    this.capsByName.set(name, capId)
    return this.handle(capId)
  }

  /** Look up a previously registered capability handle by local registration name. */
  lookupCapability(name: string): Handle | undefined {
    const id = this.capsByName.get(name)
    return id === undefined ? undefined : this.handle(id)
  }

  /** Name of a locally registered capability, if known. */
  capabilityName(cap: Handle): string | undefined {
    return this.capNames.get(cap.id)
  }

  /** Create a pattern wildcard / capture variable `intro(varId, Term, ZERO)`. */
  patternVar(varId: number): Handle {
    return this.handle(this.wasm.fos_intro(varId, 0, this.ZERO.id))
  }

  /** Current deterministic resolver tree `Node` (set of `(handlerCap, pattern)` rows in WASM). */
  resolverTree(): Handle {
    return this.handle(this.resolverTreeId)
  }

  /**
   * Register a dynamic handler / modality against a structural `pattern` in the WASM resolver `Node`.
   * Multiple matching resolvers form a superposition / choice of witnessed alternatives.
   */
  registerPatternHandler(
    name: string,
    pattern: Handle,
    handler: CapabilityHandler,
    opts?: RegisterOptions,
  ): Handle {
    const cap = this.registerCapability(name, handler, opts)
    this.resolverTreeId = this.wasm.fos_attach(this.resolverTreeId, cap.id, pattern.id)
    return cap
  }

  /**
   * Return the canonical superposition `Node` of ALL matching `(handler, bindings)` rows
   * for `target` in `tree` (`ZERO` if none, 1 row if unique, `k` rows for a superposition).
   */
  resolveAllNode(target: Handle, tree: Handle = this.resolverTree()): Handle {
    return this.handle(this.wasm.fos_resolve_all(tree.id, target.id))
  }

  /** Convenience view of `resolveAllNode` as `{ handler, bindings }[]`. */
  resolveAll(target: Handle, tree: Handle = this.resolverTree()): ResolvedMatch[] {
    return this.resolveAllNode(target, tree)
      .rows()
      .map(([handler, bindings]) => ({ handler, bindings }))
  }

  /**
   * Deliver a query graph to a target capability or to ALL pattern-matched resolvers
   * (forming a superposition of witnessed answers on the continuation).
   */
  async deliver(targetCap: Handle, query: Handle): Promise<void> {
    const direct = this.handlers.get(targetCap.id)
    if (direct) {
      await direct.receive(query.attach(this.KEY_PRODUCER, targetCap))
      return
    }
    const matches = this.resolveAll(targetCap)
    if (matches.length === 0) {
      throw new Error(`No handler or resolver pattern matched target #${targetCap.id}`)
    }
    await Promise.all(
      matches.map(async ({ handler: handlerCap, bindings }) => {
        const handler = this.handlers.get(handlerCap.id)
        if (!handler) {
          throw new Error(`Matched handler #${handlerCap.id} has no local implementation`)
        }
        const boundQuery = query
          .attach(this.KEY_BINDINGS, bindings)
          .attach(this.KEY_PRODUCER, handlerCap)
        await handler.receive(boundQuery)
      }),
    )
  }

  /** Build a canonical natural number node (`0 = ZERO`, `1 = ONE`, `n+2 = (cap/succ, nat(n+1))`). */
  nat(n: number): Handle {
    return this.handle(this.wasm.fos_nat(n))
  }

  /** Decode a canonical `nat` node back to a JS integer. */
  natValue(node: Handle): number | undefined {
    const v = this.wasm.fos_nat_value(node.id)
    return v >= 0 ? v : undefined
  }

  /** Build a parallel branch table `{(a, 0), (b, 1)}`. */
  parBranches(a: Handle, b: Handle): Handle {
    return this.handle(this.wasm.fos_par_branches(a.id, b.id))
  }

  /** Translate a sequential Church bit to parallel Yoneda form. */
  seqToPar(bSeq: Handle): Handle {
    return this.handle(this.wasm.fos_seq_to_par(bSeq.id))
  }

  /** Translate a parallel Yoneda bit to sequential Church form. */
  parToSeq(bPar: Handle): Handle {
    return this.handle(this.wasm.fos_par_to_seq(bPar.id))
  }

  /** Witness Yoneda naturality `g (b f) ≡ b (g ∘ f)` in the WASM kernel. */
  checkBitNaturality(b: Handle, modality: Handle = this.MOD_PURE): Handle | undefined {
    const w = this.wasm.fos_check_bit_naturality(this.scopeId, modality.id, b.id)
    return w >= 0 ? this.handle(w) : undefined
  }

  /** Full dependent elimination (`indBit`) via Yoneda + naturality + Cubical `coe`. */
  indBit(
    motive: Handle,
    p0: Handle,
    p1: Handle,
    b: Handle,
    modality: Handle = this.MOD_PURE,
  ): Handle | undefined {
    const res = this.wasm.fos_ind_bit(this.scopeId, modality.id, motive.id, p0.id, p1.id, b.id)
    return res >= 0 ? this.handle(res) : undefined
  }

  /** Pure normalization (`normPure`) in the WASM kernel. */
  normPure(node: Handle, fuel = 32): Handle {
    return this.handle(this.wasm.fos_norm_pure(node.id, fuel))
  }

  /**
   * Primary (parallel) unsigned integer encoding:
   *   0 -> ZERO
   *   n -> unordered Node of rows `(BIT0 | BIT1, nat(bitPos))` for `0 <= bitPos < bitLen(n)`
   *
   * Every bit position is directly addressable in parallel via `(uintNode, nat(k)) -> BIT0 | BIT1`,
   * and each bit is an executable Yoneda selector over `{(a, 0), (b, 1)}`.
   */
  encodeUint(n: number): Handle {
    if (!Number.isInteger(n) || n < 0) {
      throw new Error(`encodeUint expects a non-negative integer, got ${n}`)
    }
    if (n === 0) return this.ZERO
    let acc = this.ZERO.id
    let v = n
    let pos = 0
    while (v > 0) {
      const bitId = (v & 1) === 1 ? this.BIT1.id : this.BIT0.id
      const posId = this.wasm.fos_nat(pos)
      acc = this.wasm.fos_attach(acc, bitId, posId)
      v >>>= 1
      pos += 1
    }
    return this.handle(acc)
  }

  /** Decode a parallel `(BIT0 | BIT1, nat(pos))` unsigned integer back to a JS number. */
  decodeUint(node: Handle): number {
    if (node.id === this.ZERO.id) return 0
    let result = 0
    for (const [bitNode, posNode] of node.rows()) {
      const pos = this.natValue(posNode)
      if (pos === undefined) {
        throw new Error(`Invalid bit position node #${posNode.id} inside parallel uint`)
      }
      if (bitNode.id === this.BIT1.id) {
        result |= 1 << pos
      } else if (bitNode.id !== this.BIT0.id) {
        throw new Error(`Invalid Yoneda bit node #${bitNode.id} inside parallel uint`)
      }
    }
    return result
  }

  /** Sequential/nested binary uint encoding: `0 -> ZERO`, `n -> single(BIT0|BIT1, rest)`. */
  encodeUintNested(n: number): Handle {
    if (!Number.isInteger(n) || n < 0) {
      throw new Error(`encodeUintNested expects a non-negative integer, got ${n}`)
    }
    if (n === 0) return this.ZERO
    const bit = (n & 1) === 1 ? this.BIT1.id : this.BIT0.id
    const rest = this.encodeUintNested(n >>> 1).id
    return this.handle(this.wasm.fos_single(bit, rest))
  }

  /** Decode a sequential/nested binary uint node back to a JS number. */
  decodeUintNested(node: Handle): number {
    let cur = node.id
    let result = 0
    let shift = 0
    while (cur !== this.ZERO.id) {
      const bitId = this.wasm.fos_proj_snd(cur)
      const restId = this.wasm.fos_proj_fst(cur)
      if (bitId < 0 || restId < 0) {
        throw new Error(`Node #${cur} is not a nested binary uint`)
      }
      if (bitId === this.BIT1.id) {
        result |= 1 << shift
      } else if (bitId !== this.BIT0.id) {
        throw new Error(`Invalid bit node #${bitId} inside nested uint`)
      }
      cur = restId
      shift += 1
    }
    return result
  }

  /**
   * Primary (parallel) string encoding:
   *   ""   -> ZERO
   *   text -> unordered Node of positional rows `(encodeUint(charCode(i)), nat(i))`
   *
   * Every character position is directly addressable in O(1) via `normPure((str, nat(i)))`,
   * with zero external string payload attached to nodes.
   */
  encodeString(text: string): Handle {
    let acc = this.ZERO.id
    for (let i = 0; i < text.length; i += 1) {
      const ch = this.encodeUint(text.charCodeAt(i)).id
      const pos = this.wasm.fos_nat(i)
      acc = this.wasm.fos_attach(acc, ch, pos)
    }
    return this.handle(acc)
  }

  /** Decode a parallel positional `(charNode, nat(i))` string node back to a JS string. */
  decodeString(node: Handle): string {
    if (node.id === this.ZERO.id) return ''
    const entries: Array<[number, string]> = []
    for (const [chNode, posNode] of node.rows()) {
      const pos = this.natValue(posNode)
      if (pos === undefined) {
        throw new Error(`Invalid char position node #${posNode.id} inside parallel string`)
      }
      entries.push([pos, String.fromCharCode(this.decodeUint(chNode))])
    }
    entries.sort((a, b) => a[0] - b[0])
    return entries.map(([, ch]) => ch).join('')
  }

  /** Translate a parallel positional string node into its nested sequential `(char, tail)` form. */
  stringToNested(parStr: Handle): Handle {
    const entries: Array<[number, Handle]> = []
    for (const [chNode, posNode] of parStr.rows()) {
      const pos = this.natValue(posNode)
      if (pos === undefined) {
        throw new Error(`Invalid position node #${posNode.id} in stringToNested`)
      }
      const nestedChar = this.encodeUintNested(this.decodeUint(chNode))
      entries.push([pos, nestedChar])
    }
    entries.sort((a, b) => a[0] - b[0])
    let acc = this.ZERO.id
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i]
      if (entry) {
        acc = this.wasm.fos_single(entry[1].id, acc)
      }
    }
    return this.handle(acc)
  }

  /** Translate a nested sequential `(char, tail)` string node into its primary parallel positional form. */
  stringToParallel(nestedStr: Handle): Handle {
    let acc = this.ZERO.id
    let cur = nestedStr.id
    let pos = 0
    while (cur !== this.ZERO.id) {
      const chId = this.wasm.fos_proj_snd(cur)
      const tailId = this.wasm.fos_proj_fst(cur)
      if (chId < 0 || tailId < 0) {
        throw new Error(`Node #${cur} is not a nested string`)
      }
      const parChar = this.encodeUint(this.decodeUintNested(this.handle(chId))).id
      const posId = this.wasm.fos_nat(pos)
      acc = this.wasm.fos_attach(acc, parChar, posId)
      cur = tailId
      pos += 1
    }
    return this.handle(acc)
  }
}

/**
 * Scoped handle to an immutable node inside a `KernelRuntime`.
 * All graph construction, inspection (`show`), capability registration, and querying cross this boundary.
 */
export class Handle {
  readonly runtime: KernelRuntime
  readonly id: NodeId

  constructor(runtime: KernelRuntime, id: NodeId) {
    this.runtime = runtime
    this.id = id
  }

  /** Immutable row extension returning a new `Handle`. */
  attach(left: Handle, right: Handle): Handle {
    return this.runtime.handle(this.runtime.wasm.fos_attach(this.id, left.id, right.id))
  }

  /** Build a singleton `(left, right)` node. */
  single(left: Handle, right: Handle): Handle {
    return this.runtime.handle(this.runtime.wasm.fos_single(left.id, right.id))
  }

  /** Inspect finite stored rows (`show` modality — never fires evaluation). */
  rows(): Array<[Handle, Handle]> {
    const count = this.runtime.wasm.fos_row_count(this.id)
    const out: Array<[Handle, Handle]> = []
    for (let i = 0; i < count; i += 1) {
      const l = this.runtime.wasm.fos_row_left(this.id, i)
      const r = this.runtime.wasm.fos_row_right(this.id, i)
      if (l >= 0 && r >= 0) {
        out.push([this.runtime.handle(l), this.runtime.handle(r)])
      }
    }
    return out
  }

  /** Return all values paired under `(key, value)` in this node (preserves alternatives). */
  fields(key: Handle): Handle[] {
    const values: Handle[] = []
    for (const [l, r] of this.rows()) {
      if (l.id === key.id) values.push(r)
    }
    return values
  }

  /** Return the single value paired under `(key, value)` if present. */
  field(key: Handle): Handle | undefined {
    return this.fields(key)[0]
  }

  /** Check whether modality `fromMod` coerces to `toMod` in the current scope. */
  canCoerce(fromMod: Handle, toMod: Handle): Handle | undefined {
    const witness = this.runtime.wasm.fos_can_coerce(this.runtime.scope().id, fromMod.id, toMod.id)
    return witness >= 0 ? this.runtime.handle(witness) : undefined
  }

  /** Check judgment `Γ ⊢ (ty, term)` in the WASM kernel under `modality`. */
  checkRow(ty: Handle, term: Handle, modality: Handle = this.runtime.MOD_PURE): Handle | undefined {
    const deriv = this.runtime.wasm.fos_check_row(
      this.runtime.scope().id,
      this.runtime.context().id,
      modality.id,
      ty.id,
      term.id,
    )
    return deriv >= 0 ? this.runtime.handle(deriv) : undefined
  }

  /** Pure conversion check (`convPure`) in the WASM kernel. */
  convPure(a: Handle, b: Handle, modality: Handle = this.runtime.MOD_PURE): boolean {
    return (
      this.runtime.wasm.fos_conv_pure(this.runtime.scope().id, modality.id, a.id, b.id) === 1
    )
  }

  /** Register a capability in this handle's attachment scope. */
  registerCapability(name: string, handler: CapabilityHandler, opts?: RegisterOptions): Handle {
    return this.runtime.registerCapability(name, handler, opts)
  }

  /**
   * Build a query graph node and deliver it to `targetCap` (async admission).
   * The query carries `(KEY_TARGET, targetCap)`, `(KEY_MODALITY, modality)`,
   * `(KEY_ARG, arg)`, and `(KEY_CONT, contCap)` as ordinary `(Node, Node)` rows.
   */
  async submit(
    targetCap: Handle,
    arg: Handle,
    contCap: Handle,
    modality: Handle = this.runtime.MOD_EVAL,
  ): Promise<Handle> {
    const query = this.runtime.ZERO
      .attach(this.runtime.KEY_TARGET, targetCap)
      .attach(this.runtime.KEY_MODALITY, modality)
      .attach(this.runtime.KEY_ARG, arg)
      .attach(this.runtime.KEY_CONT, contCap)
    await this.runtime.deliver(targetCap, query)
    return query
  }

  /**
   * Convenience request helper built strictly over `registerCapability` + `submit`:
   * installs a one-shot continuation capability, submits the query, and resolves when
   * the target capability delivers an answer to that continuation.
   */
  request(targetCap: Handle, arg: Handle, opts?: RequestOptions): Promise<Handle> {
    const modality = opts?.modality ?? this.runtime.MOD_EVAL
    const timeoutMs = opts?.timeoutMs ?? 30_000
    return new Promise<Handle>((resolve, reject) => {
      let settled = false
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true
          reject(new Error(`Timed out waiting for continuation answer from capability #${targetCap.id}`))
        }
      }, timeoutMs)

      const contCap = this.registerCapability(`cont/${Date.now()}/${Math.random()}`, {
        receive: async (answerQuery: Handle) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          resolve(answerQuery)
        },
      })

      this.submit(targetCap, arg, contCap, modality).catch((err) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          reject(err)
        }
      })
    })
  }

  /**
   * Submit a query to ALL matching resolvers and collect every witnessed alternative
   * delivered to the continuation (a superposition / choice preserving each producer & derivation).
   */
  requestSuperposition(
    targetCap: Handle,
    arg: Handle,
    opts?: RequestOptions,
  ): Promise<Handle[]> {
    const modality = opts?.modality ?? this.runtime.MOD_EVAL
    const expected = this.runtime.resolveAll(targetCap).length || 1
    const timeoutMs = opts?.timeoutMs ?? 30_000
    return new Promise<Handle[]>((resolve, reject) => {
      const answers: Handle[] = []
      let settled = false
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true
          resolve(answers)
        }
      }, timeoutMs)

      const contCap = this.registerCapability(`cont-sup/${Date.now()}/${Math.random()}`, {
        receive: async (answerQuery: Handle) => {
          answers.push(answerQuery)
          if (!settled && answers.length >= expected) {
            settled = true
            clearTimeout(timer)
            resolve(answers)
          }
        },
      })

      this.submit(targetCap, arg, contCap, modality).catch((err) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          reject(err)
        }
      })
    })
  }

  /** Reply to a received `query` by submitting `(KEY_VALUE, value)` + `(KEY_DERIVATION, derivation)` + `(KEY_PRODUCER, producer)` to its continuation. */
  async replyTo(query: Handle, value: Handle, derivation: Handle = this.runtime.ONE): Promise<void> {
    const contCap = query.field(this.runtime.KEY_CONT)
    if (!contCap) {
      throw new Error(`Query #${query.id} has no continuation capability`)
    }
    const modality = query.field(this.runtime.KEY_MODALITY) ?? this.runtime.MOD_EVAL
    const producer = query.field(this.runtime.KEY_PRODUCER)
    let payload = this.runtime.ZERO
      .attach(this.runtime.KEY_VALUE, value)
      .attach(this.runtime.KEY_DERIVATION, derivation)
    if (producer) {
      payload = payload.attach(this.runtime.KEY_PRODUCER, producer)
    }
    const replyQuery = this.runtime.ZERO
      .attach(this.runtime.KEY_TARGET, contCap)
      .attach(this.runtime.KEY_MODALITY, modality)
      .attach(this.runtime.KEY_ARG, payload)
    await this.runtime.deliver(contCap, replyQuery)
  }
}
