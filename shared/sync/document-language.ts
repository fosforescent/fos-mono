/** Markdown/YAML is one front end for projection/composition, with all primitives behind scoped handles. */
import type { FosPathElem } from '../types'
import { encodeComputation, readComputation } from './computation'
import {
  add, atRow, cd, draft, into, literals, make, mark, pairOf, peer, replace, rows, tags, under, value, type Handle,
} from './graph'
import { read, stepFetching, derivationOf } from './structural'
import { elements, field, hasType, key, record, sequence, text } from './graph-records'
import { inputOf, install, introduce, introduced, invoke, occurrence, providerContent, type Primitive, type Invocation } from './invocation'
import { parseMarkdown, parseYaml, splitFrontmatter } from './document-syntax'

/** Empty-left definitions are inert capability identities, not a global opcode table. */
export const capability = (h: Handle, name: string) => make(h, [[key(h, `capability/${name}`), tags.unit]])
const witness = (h: Handle, operation: string, input: string, output: string) => record(h, 'primitive-witness', {
  operation: capability(h, operation), input, output, request: h.at,
})
const answer = (h: Handle, operation: string, input: string, output: string) => ({ value: output, evidence: witness(h, operation, input, output) })

/** A generic path lookup over graph maps/sequences; neither Markdown nor YAML is consulted here. */
const lookup: Primitive = async request => {
  const input = await inputOf(request)
  const provider = (await field(input, 'provider')).at
  let current = [{ node: await providerContent(request, provider), proofs: [] as string[] }]
  const path = await field(input, 'path')
  for (const part of await elements(path)) {
    const name = await text(part)
    const next: typeof current = []
    for (const { node, proofs } of current) {
      const index = await hasType(node, 'sequence') && /^\d+$/.test(name)
      const projection = index ? draft(node, literals.number(request, BigInt(name))) : part
      const found = await read(node, projection)
      if (found.missing.length || found.unknown.length) return { waiting: [input.at] }
      for (const v of found.values) {
        const proof = record(request, 'projection-witness', { source: node.at, projection: projection.at, value: v })
        next.push({ node: into(node, [projection.at, v], 1), proofs: [...proofs, proof] })
      }
    }
    current = next
    if (!current.length) return { waiting: [input.at] }
  }
  const introduction = (await field(await introduced(request, provider), 'verification')).at
  const candidates = current.map(({ node, proofs }, i) => encodeComputation(request, {
    kind: 'candidate', identity: occurrence(request, input.at, `match/${i}`), value: node.at,
    evidence: record(request, 'lookup-witness', {
      provider, path: path.at, value: node.at, projections: sequence(request, proofs),
      introduction,
    }),
  }))
  return answer(request, 'lookup', input.at, sequence(request, candidates))
}

const scalarText: Primitive = async request => {
  const input = await inputOf(request)
  const scalar = await value(input)
  let rendered: string
  if (typeof scalar === 'string' || typeof scalar === 'bigint') rendered = String(scalar)
  else if (await hasType(input, 'true')) rendered = 'true'
  else if (await hasType(input, 'false')) rendered = 'false'
  else if (await hasType(input, 'null')) rendered = 'null'
  else if (await hasType(input, 'decimal')) rendered = await text(await field(input, 'text'))
  else return { waiting: [record(request, 'format-request', { value: input.at })] }
  return answer(request, 'format-text', input.at, literals.text(request, rendered))
}

const concatenate: Primitive = async request => {
  const input = await inputOf(request)
  const parts = await Promise.all((await elements(input)).map(text))
  return answer(request, 'concatenate', input.at, literals.text(request, parts.join('')))
}

/** Right-hand mapping overrides matching keys recursively; sequences/scalars replace whole values. */
const overlayMappings: Primitive = async request => {
  const input = await inputOf(request)
  const basePeer = (await field(input, 'base')).at, overridePeer = (await field(input, 'override')).at
  const base = await providerContent(request, basePeer), override = await providerContent(request, overridePeer)
  if (!await hasType(base, 'mapping') || !await hasType(override, 'mapping')) throw new Error('Frontmatter and YAML defaults must be mappings')
  const merge = async (a: Handle, b: Handle, depth = 0): Promise<string> => {
    if (depth > 80) throw new Error('Mapping overlay exceeds the depth limit')
    if (!await hasType(a, 'mapping') || !await hasType(b, 'mapping')) return b.at
    const left = await rows(a), right = await rows(b)
    if (!left || !right) throw new Error('Mapping overlay input is unavailable')
    const merged = new Map(left)
    if (merged.size !== left.length || new Map(right).size !== right.length) throw new Error('Mapping overlay requires a choice for multi-valued keys')
    for (const [k, v] of right) {
      const previous = merged.get(k)
      merged.set(k, previous === undefined || k === key(request, 'mapping') ? v
        : await merge(into(a, [k, previous], 1), into(b, [k, v], 1), depth + 1))
    }
    return make(request, [...merged])
  }
  return answer(request, 'overlay-mappings', input.at, await merge(base, override))
}

/** Install standard local adapters. Hosts may replace any one with a scoped implementation. */
export async function installDocumentLanguage(h: Handle, provide: typeof install = install): Promise<Handle> {
  h = await provide(h, capability(h, 'parse-markdown'), 'parse-markdown', async request => {
    const input = await inputOf(request)
    return answer(request, 'parse-markdown', input.at, parseMarkdown(request, await text(input)))
  })
  h = await provide(h, capability(h, 'parse-yaml'), 'parse-yaml', async request => {
    const input = await inputOf(request)
    return answer(request, 'parse-yaml', input.at, parseYaml(request, await text(input)))
  })
  h = await provide(h, capability(h, 'lookup'), 'lookup', lookup)
  h = await provide(h, capability(h, 'format-text'), 'format-text', scalarText)
  h = await provide(h, capability(h, 'concatenate'), 'concatenate', concatenate)
  h = await provide(h, capability(h, 'overlay-mappings'), 'overlay-mappings', overlayMappings)
  return provide(h, capability(h, 'evaluate-template'), 'evaluate-template', evaluateTemplate)
}

async function requireAnswer(call: Promise<Invocation>): Promise<Extract<Invocation, { status: 'answered' }>> {
  const result = await call
  if (result.status !== 'answered') throw new Error(`Source parsing ${result.status}`)
  return result
}

/** Evaluates a compiled projection node. Formatting/concatenation are explicit dependencies of the final output. */
const evaluateTemplate: Primitive = async request => {
  const input = await inputOf(request)
  const templatePeer = (await field(input, 'template')).at
  const template = await providerContent(request, templatePeer)
  if (!await hasType(template, 'markdown-template')) throw new Error('Expected a compiled template')
  const provider = (await field(input, 'provider')).at
  const segments = await elements(await field(template, 'segments'))
  const program = await field(template, 'program')
  const queries = new Map<string, Promise<Invocation>>()
  for (const segment of segments) if (await hasType(segment, 'query-segment')) {
    const path = (await field(segment, 'path')).at
    if (!queries.has(path)) queries.set(path, invoke(request, capability(request, 'lookup'),
      record(request, 'lookup-input', { provider, path }), occurrence(request, request.at, path)))
  }
  const entries: FosPathElem[] = []
  const receipts: string[] = []
  const pending: string[] = []
  for (const [path, task] of queries) {
    const result = await task
    if (result.status === 'refused') return { refusal: result.outcome.at }
    if (result.status === 'waiting') { pending.push(result.state.at); continue }
    receipts.push(result.outcome.at)
    const candidates = await elements(result.value)
    if (candidates.length !== 1) {
      pending.push(encodeComputation(request, { kind: 'choice', candidates: candidates.map(c => c.at), requirement: key(request, 'one-value') }))
      continue
    }
    // Candidate is a computation record: its value field uses the contract vocabulary.
    const candidate = await readComputation(candidates[0]!)
    if (candidate.status !== 'read' || candidate.record.kind !== 'candidate') throw new Error('Invalid lookup candidate')
    entries.push([path, candidate.record.value], [key(request, 'receipt'), result.outcome.at])
  }
  if (pending.length) return { waiting: pending }
  const argument = make(request, entries)
  await rows(program)
  const application: FosPathElem = [mark(request, program.at), argument]
  // The application is a row beside the call being answered, so evaluation reaches the program through it.
  const beside = (await cd(request, literals.number(request, -1)))[0] as Handle
  const placed = await add(beside, [application])
  const evaluated = await stepFetching(atRow(placed, application))
  if (evaluated.pending.length || evaluated.missing.length) return { waiting: [make(request, [application])] }
  const settled = await replace(placed, new Map([[pairOf(application), evaluated.row]]))
  const evaluatedHandle = atRow(settled, evaluated.row)
  const derivation = await derivationOf(evaluatedHandle)
  const parts: string[] = []
  for (const [i, segment] of segments.entries()) {
    if (await hasType(segment, 'literal-segment')) { parts.push((await field(segment, 'text')).at); continue }
    const values = await under(evaluatedHandle, literals.number(request, i))
    if (values?.length !== 1) return { waiting: [segment.at] }
    const formatted = await invoke(request, capability(request, 'format-text'), values[0]!, occurrence(request, request.at, `format/${i}`))
    if (formatted.status === 'refused') return { refusal: formatted.outcome.at }
    if (formatted.status === 'waiting') return { waiting: [formatted.state.at] }
    parts.push(formatted.value.at); receipts.push(formatted.outcome.at)
  }
  const result = await invoke(request, capability(request, 'concatenate'), sequence(request, parts), occurrence(request, request.at, 'concat'))
  if (result.status === 'refused') return { refusal: result.outcome.at }
  if (result.status === 'waiting') return { waiting: [result.state.at] }
  return {
    value: result.value.at,
    evidence: record(request, 'template-witness', {
      template: templatePeer, provider, input: argument, application: make(request, [application]),
      result: make(request, [evaluated.row]), derivation: derivation?.at ?? tags.empty,
      calls: sequence(request, [...receipts, result.outcome.at]),
    }),
  }
}

export type DocumentRun = { scope: Handle; executions: Invocation[]; record: string }

/**
 * Host entry after an attachment is made. All parsing and evaluation dispatch through that handle.
 * Each document gets an isolated scope; no graph traversal/push occurs to discover other peers' content.
 */
export async function runDocuments(h: Handle, markdown: string, yaml: string | undefined, identity: string): Promise<DocumentRun> {
  const split = splitFrontmatter(markdown)
  const runScope = make(h, [[key(h, 'scope'), identity]])
  h = into(await add(h, [[identity, runScope]]), [identity, runScope], 1)
  const parsedTemplate = await requireAnswer(invoke(h, capability(h, 'parse-markdown'), literals.text(h, split.markdown), occurrence(h, identity, 'parse/template')))
  const parsedData = await requireAnswer(invoke(h, capability(h, 'parse-yaml'), literals.text(h, yaml ?? '{}'), occurrence(h, identity, 'parse/data')))
  const parsedFrontmatter = split.yaml === undefined ? undefined : await requireAnswer(invoke(h, capability(h, 'parse-yaml'),
    literals.text(h, split.yaml.trim() ? split.yaml : '{}'), occurrence(h, identity, 'parse/frontmatter')))
  const overrides = parsedFrontmatter ? await elements(parsedFrontmatter.value) : []
  if (parsedFrontmatter && (overrides.length !== 1 || !await hasType(overrides[0]!, 'mapping'))) throw new Error('Frontmatter must contain one YAML mapping')
  const documents = await elements(parsedData.value)
  const executions: Invocation[] = []
  const completed: string[] = []
  for (const [i, document] of documents.entries()) {
    const scopeIdentity = occurrence(h, identity, `document/${i}`)
    const localNode = make(h, [[key(h, 'scope'), scopeIdentity]])
    h = await add(h, [[scopeIdentity, localNode]])
    let local = into(h, [scopeIdentity, localNode], 1)
    const template = await introduce(local, parsedTemplate.outcome.at, parsedTemplate.value.at, 'template')
    let data = await introduce(template.scope, parsedData.outcome.at, document.at, 'values')
    if (parsedFrontmatter) {
      const frontmatter = await introduce(data.scope, parsedFrontmatter.outcome.at, overrides[0]!.at, 'values')
      const merged = await requireAnswer(invoke(frontmatter.scope, capability(h, 'overlay-mappings'),
        record(h, 'overlay-input', { base: data.provider, override: frontmatter.provider }), occurrence(h, scopeIdentity, 'overlay')))
      data = await introduce(frontmatter.scope, merged.outcome.at, merged.value.at, 'values')
    }
    local = data.scope
    const evaluated = await invoke(local, capability(local, 'evaluate-template'), record(local, 'evaluation-input', {
      template: template.provider, provider: data.provider,
    }), occurrence(local, scopeIdentity, 'evaluate'))
    executions.push(evaluated)
    const outcome = evaluated.status === 'waiting' ? evaluated.state.at : evaluated.outcome.at
    completed.push(record(local, 'document-execution', { scope: local.at, template: template.provider, provider: data.provider, outcome }))
    h = (await cd(local, literals.number(local, -1)))[0]!
  }
  const result = record(h, 'document-run', { identity, template: parsedTemplate.outcome.at, data: parsedData.outcome.at,
    ...(parsedFrontmatter ? { frontmatter: parsedFrontmatter.outcome.at } : {}), executions: sequence(h, completed) })
  h = await add(h, [[peer(h), result]])
  return { scope: h, executions, record: result }
}
