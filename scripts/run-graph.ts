/** Desktop/CLI source adapter. Native filesystem/stdout code gets graph input exclusively through handles. */
import { readFile, writeFile, mkdir, access } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { add, head, literals, peer, persist, tags, type Handle } from '../shared/sync/graph'
import { PersistencePeer, memoryPersistence } from '../shared/sync/demand-persistence'
import { encodeComputation, readComputation } from '../shared/sync/computation'
import { open } from '../shared/sync/structural'
import { capability, installDocumentLanguage, runDocuments } from '../shared/sync/document-language'
import { elements, field, key, record, sequence, text } from '../shared/sync/graph-records'
import { inputOf, install, invoke, occurrence } from '../shared/sync/invocation'

async function main() {
  const options = new Map<string, string>()
  const args = process.argv.slice(2)
  if (args.includes('--help') || !args.length) {
    process.stdout.write('Usage: npm run graph -- --markdown template.md [--yaml values.yaml] [--layout stdout|files --out directory] [--evidence graph.json]\n')
    return
  }
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i]!, value = args[i + 1]
    if (!['--markdown', '--yaml', '--layout', '--out', '--evidence'].includes(name) || !value || value.startsWith('--') || options.has(name)) throw new Error(`Invalid option ${name}`)
    options.set(name, value)
  }
  const markdownFile = options.get('--markdown')
  if (!markdownFile) throw new Error('--markdown is required')
  const yamlFile = options.get('--yaml')
  const selectedLayout = options.get('--layout')
  if (selectedLayout && !['stdout', 'files'].includes(selectedLayout)) throw new Error('Layout must be stdout or files')
  if (selectedLayout === 'files' && !options.has('--out')) throw new Error('--layout files requires --out')
  if (selectedLayout === 'files' && !options.has('--evidence')) throw new Error('--layout files requires --evidence to journal the proposed write before dispatch')
  if (options.has('--out') && selectedLayout !== 'files') throw new Error('--out requires --layout files')

  // This is an attachment adapter, not a second graph entrance for primitives. It records only writes from handles.
  const nodes: Record<string, { children: [string, string][] }> = {}
  const memory = memoryPersistence()
  const persistence = { ...memory, put: async (more: typeof nodes) => { await memory.put(more); Object.assign(nodes, more) } }
  const store = await PersistencePeer.open(persistence)
  let h = await installDocumentLanguage(await open(store.link, tags.empty, 'cli'))
  const identity = literals.text(h, randomUUID())
  h = await add(h, [[key(h, 'scope'), identity]])
  const inputs = new Set([markdownFile, ...yamlFile ? [yamlFile] : []].map(path => resolve(path)))
  if (options.has('--evidence') && inputs.has(resolve(options.get('--evidence')!))) throw new Error('Evidence output must not replace an input file')
  let evidenceCreated = false
  h = await install(h, capability(h, 'read-file'), 'filesystem/read', async request => {
    const input = await inputOf(request)
    const path = resolve(await text(input))
    if (!inputs.has(path)) return { refusal: literals.text(request, 'File is outside this invocation’s inputs') }
    const content = literals.text(request, await readFile(path, 'utf8'))
    return { value: content, evidence: record(request, 'file-read', { path: input.at, content, request: request.at }) }
  })
  const load = async (path: string) => {
    const answer = await invoke(h, capability(h, 'read-file'), literals.text(h, resolve(path)), occurrence(h, identity, path))
    if (answer.status !== 'answered') throw new Error(`File read ${answer.status}`)
    return answer
  }
  const markdown = await load(markdownFile)
  const yaml = yamlFile ? await load(yamlFile) : undefined
  h = await add(h, [[key(h, 'source'), markdown.outcome.at], ...yaml ? [[key(h, 'source'), yaml.outcome.at] as [string, string]] : []])
  h = await install(h, capability(h, 'choose-output'), 'cli/output-choice', async request => {
    const input = await inputOf(request)
    const count = (await elements(input)).length
    if (!selectedLayout && count !== 1) return { waiting: [record(request, 'output-choice', {
      results: input.at, candidates: sequence(request, [literals.text(request, 'stdout'), literals.text(request, 'files')]),
    })] }
    const layout = record(request, 'output-layout', {
      mode: literals.text(request, selectedLayout ?? 'stdout'), directory: literals.text(request, options.get('--out') ?? ''),
    })
    const decoded = await readComputation(request)
    if (decoded.status !== 'read' || decoded.record.kind !== 'request') throw new Error('Expected output-choice request')
    return { value: layout, evidence: encodeComputation(request, {
      kind: 'intro', actor: peer(request), scope: decoded.record.scope, subject: layout,
      source: literals.text(request, 'command line'), previous: tags.empty,
    }) }
  })
  h = await install(h, capability(h, 'emit-text'), 'filesystem/output', async request => {
    const input = await inputOf(request), layout = await field(input, 'layout')
    const mode = await text(await field(layout, 'mode'))
    const documents = await elements(await field(input, 'documents'))
    const texts = await Promise.all(documents.map(text))
    if (mode === 'stdout') process.stdout.write(texts.join('\n\n---\n\n') + '\n')
    else if (mode === 'files' && selectedLayout === 'files') {
      const directory = resolve(await text(await field(layout, 'directory')))
      if (directory !== resolve(options.get('--out')!)) throw new Error('Output directory differs from the selected target')
      await mkdir(directory, { recursive: true })
      const paths = texts.map((_, i) => join(directory, `result-${i + 1}.md`))
      for (const path of paths) {
        try { await access(path) } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; throw error }
        throw new Error(`Refusing to overwrite ${path}`)
      }
      for (const [i, path] of paths.entries()) await writeFile(path, texts[i]!, { encoding: 'utf8', flag: 'wx' })
    } else throw new Error('Output layout is not authorized by this invocation')
    return { value: input.at, evidence: record(request, 'output-receipt', { input: input.at, request: request.at }) }
  })
  const run = await runDocuments(h, await text(markdown.value), yaml ? await text(yaml.value) : undefined, occurrence(h, identity, 'computation'))
  h = run.scope
  const output: string[] = []
  for (const execution of run.executions) {
    if (execution.status !== 'answered') {
      process.stderr.write(`Computation ${execution.status}; no output was dispatched.\n`)
      process.exitCode = 2
      await saveEvidence(h)
      return
    }
    output.push(execution.value.at)
  }
  const choice = await invoke(h, capability(h, 'choose-output'), sequence(h, output), occurrence(h, identity, 'output-choice'))
  if (choice.status !== 'answered') {
    h = await add(h, [[key(h, 'output-choice'), choice.status === 'waiting' ? choice.state.at : choice.outcome.at]])
    process.stderr.write('Output choice required: pass --layout stdout or --layout files --out DIRECTORY.\n')
    process.exitCode = 2
    await saveEvidence(h)
    return
  }
  // Record the exact proposal before any effect. Nothing here retries a failed/uncertain output operation.
  const proposed = record(h, 'output-proposal', { layout: choice.value.at, documents: sequence(h, output), choice: choice.outcome.at })
  h = await add(h, [[key(h, 'output-proposed'), proposed]])
  await saveEvidence(h)
  const emitted = await invoke(h, capability(h, 'emit-text'), proposed, occurrence(h, identity, 'output'))
  if (emitted.status !== 'answered') throw new Error(`Output ${emitted.status}`)
  h = await add(h, [[key(h, 'output-committed'), emitted.outcome.at]])
  await saveEvidence(h)

  async function saveEvidence(handle: Handle) {
    await persist(handle)
    const path = options.get('--evidence')
    if (path) {
      await writeFile(resolve(path), JSON.stringify({ root: head(handle), nodes }, null, 2) + '\n', { encoding: 'utf8', flag: evidenceCreated ? 'w' : 'wx' })
      evidenceCreated = true
    }
  }
}

main().catch(error => { process.stderr.write(`${error instanceof Error ? error.message : error}\n`); process.exitCode = 1 })
