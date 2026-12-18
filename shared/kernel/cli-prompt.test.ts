import { describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import { PassThrough } from 'node:stream'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { KernelRuntime } from './kernel.ts'
import { runPromptCli } from './cli-prompt.ts'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../..')

describe('WASM kernel capability registration & user-prompt CLI', () => {
  it('spawns the TypeScript CLI, prompts on stdin/stdout, and queries back the entered string from WASM', async () => {
    const cliScript = resolve(here, 'cli-prompt.ts')
    const tsxBin = resolve(repoRoot, 'node_modules/tsx/dist/cli.mjs')

    const { code, stdout, stderr } = await new Promise<{
      code: number | null
      stdout: string
      stderr: string
    }>((resolveProc, rejectProc) => {
      const child = spawn(process.execPath, [tsxBin, cliScript], {
        cwd: repoRoot,
        env: { ...process.env, NODE_OPTIONS: '--no-deprecation' },
        stdio: ['pipe', 'pipe', 'pipe'],
      })

      let out = ''
      let err = ''
      let sent = false

      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')

      child.stdout.on('data', (chunk: string) => {
        out += chunk
        if (!sent && out.includes('Enter a string: ')) {
          sent = true
          child.stdin.write('hello homotopy!\n')
          child.stdin.end()
        }
      })
      child.stderr.on('data', (chunk: string) => {
        err += chunk
      })
      child.on('error', rejectProc)
      child.on('close', (exitCode) => resolveProc({ code: exitCode, stdout: out, stderr: err }))
    })

    expect(stderr).toBe('')
    expect(code).toBe(0)
    expect(stdout).toContain('Enter a string: ')
    expect(stdout).toMatch(/Queried from kernel \(node #\d+, derivation #\d+\): hello homotopy!/)
  })

  it('round-trips empty and unicode strings purely through (Node, Node) pairs in WASM', async () => {
    for (const sample of ['', 'fos-kernel', 'λx. Π(A, B) ↦ 𝕀']) {
      const input = new PassThrough()
      const output = new PassThrough()
      let captured = ''
      let sent = false
      output.setEncoding('utf8')
      output.on('data', (chunk: string) => {
        captured += chunk
        if (!sent && captured.includes('Enter a string: ')) {
          sent = true
          input.end(`${sample}\n`)
        }
      })

      const res = await runPromptCli({ input, output })
      expect(res.entered).toBe(sample)
      expect(res.queried).toBe(sample)
      expect(res.derivationNodeId).toBeGreaterThanOrEqual(0)
    }
  })

  it('enforces sub-modality coercions on registered capabilities in the WASM kernel', async () => {
    const runtime = await KernelRuntime.create()
    const root = runtime.root()
    const strNode = runtime.encodeString('checked-value')
    runtime.introduceAssumption(runtime.TYPE_STRING, strNode)

    // `MOD_PURE` checks, `MOD_EVAL` is rejected because `eval ⇏ pure`
    expect(root.checkRow(runtime.TYPE_STRING, strNode, runtime.MOD_PURE)).toBeDefined()
    expect(root.checkRow(runtime.TYPE_STRING, strNode, runtime.MOD_EVAL)).toBeUndefined()

    // Register a custom sub-modality of `MOD_PURE`; coercion `customPure ⇒ pure` succeeds
    const customPure = root.registerCapability(
      'mod/custom-pure',
      { receive: async () => {} },
      { subModalityOf: runtime.MOD_PURE },
    )
    expect(root.canCoerce(customPure, runtime.MOD_PURE)).toBeDefined()
    expect(root.canCoerce(customPure, runtime.MOD_EVAL)).toBeDefined() // transitive: customPure ⇒ pure ⇒ eval
    expect(root.checkRow(runtime.TYPE_STRING, strNode, customPure)).toBeDefined()
  })

  it('supports parallel Yoneda bits, naturality, dependent elimination (indBit), and parallel↔nested string translation', async () => {
    const runtime = await KernelRuntime.create()
    const root = runtime.root()
    const a = runtime.nat(3)
    const b = runtime.nat(2)
    const branches = runtime.parBranches(a, b)

    // Primary parallel Yoneda bits select directly from `{(a, 0), (b, 1)}`
    expect(runtime.normPure(root.single(runtime.BIT0, branches)).id).toBe(a.id)
    expect(runtime.normPure(root.single(runtime.BIT1, branches)).id).toBe(b.id)

    // Naturality witness & dependent elimination (`indBit`) via Awodey–Frey–Speight + Cubical `coe`
    expect(runtime.checkBitNaturality(runtime.BIT0)).toBeDefined()
    expect(runtime.checkBitNaturality(runtime.BIT1)).toBeDefined()
    const motive = runtime.handle(runtime.wasm.fos_native(300))
    expect(runtime.indBit(motive, a, b, runtime.BIT0)?.id).toBe(a.id)
    expect(runtime.indBit(motive, a, b, runtime.BIT1)?.id).toBe(b.id)

    // Sequential ↔ parallel bit translators round-trip identically
    const s2p = runtime.seqToPar(runtime.BIT0_SEQ)
    expect(runtime.normPure(root.single(s2p, branches)).id).toBe(a.id)
    const p2s = runtime.parToSeq(runtime.BIT1)
    expect(runtime.normPure(root.single(root.single(p2s, a), b)).id).toBe(b.id)

    // Parallel string allows O(1) character & bit projection via `normPure`
    const hello = runtime.encodeString('hello')
    const char1 = runtime.normPure(root.single(hello, runtime.nat(1)))
    expect(String.fromCharCode(runtime.decodeUint(char1))).toBe('e')

    // Bit 0 of 'e' (101 = 0b1100101) is an executable Yoneda `BIT1`
    const bit0OfE = runtime.normPure(root.single(char1, runtime.nat(0)))
    expect(bit0OfE.id).toBe(runtime.BIT1.id)
    expect(runtime.normPure(root.single(bit0OfE, branches)).id).toBe(b.id)

    // Lossless parallel ↔ nested string translation produces the exact same canonical NodeId
    const nested = runtime.stringToNested(hello)
    const backToParallel = runtime.stringToParallel(nested)
    expect(backToParallel.id).toBe(hello.id)
    expect(runtime.decodeString(backToParallel)).toBe('hello')
  })

  it('preserves a superposition / choice of witnessed answers when multiple resolvers match (including lazy CID fetching)', async () => {
    const runtime = await KernelRuntime.create()
    const root = runtime.root()

    // Mock content-addressed CID store: parent CID references two child CIDs (`greeting` & `unused`)
    const cidGreeting = runtime.encodeString('cid:greeting')
    const cidUnused = runtime.encodeString('cid:unused')
    const cidRoot = runtime.encodeString('cid:root')
    const keyGreeting = runtime.encodeString('greeting')
    const keyUnused = runtime.encodeString('unused')

    const greetingRef = root.single(runtime.CAP_CID, cidGreeting)
    const unusedRef = root.single(runtime.CAP_CID, cidUnused)
    const rootRef = root.single(runtime.CAP_CID, cidRoot)

    const cidStore = new Map<number, typeof root>([
      [cidRoot.id, root.attach(keyGreeting, greetingRef).attach(keyUnused, unusedRef)],
      [cidGreeting.id, runtime.encodeString('lazy-fetched-from-cid')],
      [cidUnused.id, runtime.encodeString('should-never-be-fetched')],
    ])
    const fetchedCids: string[] = []

    // Register TWO overlapping resolvers: a wildcard handler AND a lazy CID-fetching modality.
    // Both match `rootRef` -> querying produces a superposition of two witnessed alternatives!
    const vWild = runtime.patternVar(900)
    const vCid = runtime.patternVar(901)
    const cidPattern = root.single(runtime.CAP_CID, vCid)

    const wildCap = runtime.registerPatternHandler('fallback/wildcard', vWild, {
      receive: async (query) => {
        await root.replyTo(query, runtime.encodeString('wildcard-alternative'))
      },
    })

    const cidCap = runtime.registerPatternHandler(
      'mod/cid-fetch',
      cidPattern,
      {
        receive: async (query) => {
          const bindings = query.field(runtime.KEY_BINDINGS)
          const cidNode = bindings?.rows().find(([, v]) => v.id === vCid.id)?.[0]
          if (!cidNode) throw new Error('CID binding missing')
          const stored = cidStore.get(cidNode.id)
          if (!stored) throw new Error(`Missing CID #${cidNode.id}`)
          fetchedCids.push(runtime.decodeString(cidNode))

          // If query carries a sub-key argument, project that row and lazily fetch child CIDs on demand
          const subKey = query.field(runtime.KEY_ARG)
          if (subKey && subKey.id !== runtime.ZERO.id) {
            const child = stored.field(subKey)
            if (!child) throw new Error(`Key not found in CID node`)
            // If child is a CID reference, request its superposition and select the CID-fetched branch
            if (child.rows().some(([l]) => l.id === runtime.CAP_CID.id)) {
              const childAnswers = await root.requestSuperposition(child, runtime.ZERO, {
                modality: runtime.MOD_EVAL,
              })
              const fromCid = childAnswers.find(
                (msg) => msg.field(runtime.KEY_ARG)?.field(runtime.KEY_PRODUCER)?.id === cidCap.id,
              )
              const childVal = fromCid?.field(runtime.KEY_ARG)?.field(runtime.KEY_VALUE)
              if (!childVal) throw new Error('Child CID reply missing value')
              await root.replyTo(query, childVal, root.single(child, cidNode))
              return
            }
            await root.replyTo(query, child, root.single(child, cidNode))
            return
          }
          await root.replyTo(query, stored, cidNode)
        },
      },
      { subModalityOf: runtime.MOD_EVAL },
    )

    // Querying `rootRef` fires BOTH overlapping resolvers -> superposition of 2 witnessed answers
    const answers = await root.requestSuperposition(rootRef, keyGreeting, {
      modality: runtime.MOD_EVAL,
    })
    expect(answers.length).toBe(2)

    // Each alternative retains its distinct producer & value (never collapsed into equality!)
    const byProducer = new Map<number, string>()
    for (const msg of answers) {
      const payload = msg.field(runtime.KEY_ARG)
      const prod = payload?.field(runtime.KEY_PRODUCER)
      const val = payload?.field(runtime.KEY_VALUE)
      if (prod && val) {
        byProducer.set(prod.id, runtime.decodeString(val))
      }
    }
    expect(byProducer.get(cidCap.id)).toBe('lazy-fetched-from-cid')
    expect(byProducer.get(wildCap.id)).toBe('wildcard-alternative')

    // Lazy CID traversal only ever fetched `cid:root` and `cid:greeting` (never `cid:unused`)
    expect(fetchedCids).toEqual(['cid:root', 'cid:greeting'])

    // Querying a non-CID node matches only the wildcard -> 1-element result
    const singleAnswers = await root.requestSuperposition(runtime.nat(5), runtime.ZERO, {
      modality: runtime.MOD_EVAL,
    })
    expect(singleAnswers.length).toBe(1)
    expect(
      runtime.decodeString(singleAnswers[0]!.field(runtime.KEY_ARG)!.field(runtime.KEY_VALUE)!),
    ).toBe('wildcard-alternative')
  })
})
