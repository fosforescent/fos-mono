/**
 * TypeScript CLI exercising the WASM FOS kernel capability & handle flow:
 *   1. Boot the WASM kernel (`KernelRuntime.create()`).
 *   2. Register a `"user-prompt"` capability (`CapabilityHandler.receive(query)`).
 *   3. Obtain a handle for `"user-prompt"` and invoke it to prompt the user.
 *   4. Attach the entered string (encoded purely as `(Node, Node)` pairs in WASM) into a graph handle.
 *   5. Query for the string just entered through a scoped `"lookup"` capability, verify it via
 *      `checkRow` in the WASM kernel under `MOD_PURE`, and print the decoded result.
 *
 * Run interactively:
 *   npx tsx shared/kernel/cli-prompt.ts
 */
import { createInterface } from 'node:readline/promises'
import type { Readable, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { Handle, KernelRuntime } from './kernel.ts'

export interface PromptCliResult {
  entered: string
  queried: string
  valueNodeId: number
  derivationNodeId: number
}

export async function runPromptCli(io?: {
  input?: Readable
  output?: Writable
  promptText?: string
}): Promise<PromptCliResult> {
  const input: Readable = io?.input ?? process.stdin
  const output: Writable = io?.output ?? process.stdout
  const promptText = io?.promptText ?? 'Enter a string: '

  // 1. Boot the WASM kernel and obtain root handle
  const runtime = await KernelRuntime.create()
  let workspace: Handle = runtime.root()

  // Key node naming the user-entered string in the workspace graph
  const USER_INPUT_KEY = runtime.encodeString('user-input')

  // 2. Register the "user-prompt" capability via the uniform `receive(query)` boundary
  const promptCap = workspace.registerCapability('user-prompt', {
    receive: async (query: Handle) => {
      const arg = query.field(runtime.KEY_ARG)
      const label = arg ? runtime.decodeString(arg) : promptText

      // Schedule interactive read asynchronously after admitting delivery
      queueMicrotask(async () => {
        const rl = createInterface({ input, output })
        try {
          const line = await rl.question(label)
          // Encode the entered string purely as `(Node, Node)` binary pairs inside WASM
          const encodedStr = runtime.encodeString(line)
          // Record explicit user-originated introduction assumption `(TYPE_STRING, encodedStr)`
          runtime.introduceAssumption(runtime.TYPE_STRING, encodedStr)
          // Validate witness in WASM under pure checking
          const deriv = workspace.checkRow(runtime.TYPE_STRING, encodedStr, runtime.MOD_PURE)
          if (!deriv) {
            throw new Error('WASM kernel failed to verify introduced string witness')
          }
          await workspace.replyTo(query, encodedStr, deriv)
        } finally {
          rl.close()
        }
      })
    },
  })

  // 3. Get the registered handle and trigger the prompt through capability dispatch
  const promptHandle = runtime.lookupCapability('user-prompt')
  if (!promptHandle || promptHandle.id !== promptCap.id) {
    throw new Error('Failed to retrieve registered "user-prompt" capability handle')
  }

  const promptArg = runtime.encodeString(promptText)
  const answerMsg = await workspace.request(promptHandle, promptArg, {
    modality: runtime.MOD_EVAL,
  })
  const answerPayload = answerMsg.field(runtime.KEY_ARG)
  const enteredNode = answerPayload?.field(runtime.KEY_VALUE)
  if (!enteredNode) {
    throw new Error('Prompt capability reply did not contain a value node')
  }
  const entered = runtime.decodeString(enteredNode)

  // 4. Attach the witnessed string node into our immutable workspace graph handle
  workspace = workspace.attach(USER_INPUT_KEY, enteredNode)

  // 5. Register a scoped "lookup" capability over `workspace` and query for the string just entered
  const lookupCap = workspace.registerCapability('lookup', {
    receive: async (query: Handle) => {
      const key = query.field(runtime.KEY_ARG)
      const modality = query.field(runtime.KEY_MODALITY) ?? runtime.MOD_PURE
      if (!key) {
        throw new Error('Lookup query missing key argument')
      }
      const found = workspace.field(key)
      if (!found) {
        throw new Error(`No row found for queried key #${key.id}`)
      }
      // Verify the queried value in the WASM kernel under the requested modality
      const deriv = workspace.checkRow(runtime.TYPE_STRING, found, modality)
      if (!deriv) {
        throw new Error(`WASM kernel rejected queried value #${found.id} under modality #${modality.id}`)
      }
      await workspace.replyTo(query, found, deriv)
    },
  })

  const queryReply = await workspace.request(lookupCap, USER_INPUT_KEY, {
    modality: runtime.MOD_PURE,
  })
  const queryPayload = queryReply.field(runtime.KEY_ARG)
  const queriedNode = queryPayload?.field(runtime.KEY_VALUE)
  const derivationNode = queryPayload?.field(runtime.KEY_DERIVATION)
  if (!queriedNode || !derivationNode) {
    throw new Error('Lookup reply missing value or derivation node')
  }

  // Confirm pure definitional equality in WASM between entered and queried nodes
  if (!workspace.convPure(enteredNode, queriedNode, runtime.MOD_PURE)) {
    throw new Error('Queried node did not match entered node under pure conversion')
  }

  const queried = runtime.decodeString(queriedNode)
  output.write(
    `Queried from kernel (node #${queriedNode.id}, derivation #${derivationNode.id}): ${queried}\n`,
  )

  return {
    entered,
    queried,
    valueNodeId: queriedNode.id,
    derivationNodeId: derivationNode.id,
  }
}

// Run when invoked directly via `tsx shared/kernel/cli-prompt.ts`
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  runPromptCli().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
    process.exitCode = 1
  })
}
