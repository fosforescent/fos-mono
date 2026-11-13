/** Source adapters: compile text into graph structure. Evaluation never consults the original JS parse tree. */
import { isAlias, parseAllDocuments, visit } from 'yaml'
import type { FosPathElem } from '../types'
import { literals, make, tags, type Handle } from './graph'
import { key, record, sequence } from './graph-records'

const LIMIT = 1_000_000
function bounded(source: string) { if (source.length > LIMIT) throw new Error('Source exceeds the document limit') }

/** YAML strings, integers, booleans, nulls, finite decimals, maps and sequences stay distinct graph values. */
export function parseYaml(h: Handle, source: string): string {
  bounded(source)
  const docs = parseAllDocuments(source, { uniqueKeys: true, intAsBigInt: true, version: '1.2' })
  let count = 0
  const encode = (v: unknown, depth = 0): string => {
    if (++count > 20_000 || depth > 80) throw new Error('YAML structure exceeds the document limit')
    if (typeof v === 'string') return literals.text(h, v)
    if (typeof v === 'bigint') return literals.number(h, v)
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new Error('Non-finite YAML numbers are not supported')
      return record(h, 'decimal', { text: literals.text(h, String(v)) })
    }
    if (typeof v === 'boolean') return record(h, v ? 'true' : 'false', {})
    if (v === null) return record(h, 'null', {})
    if (Array.isArray(v)) return sequence(h, v.map(x => encode(x, depth + 1)))
    if (v instanceof Map) {
      const entries: FosPathElem[] = [[key(h, 'mapping'), tags.unit]]
      for (const [k, x] of v) {
        if (typeof k !== 'string') throw new Error('YAML mapping keys must be strings')
        entries.push([literals.text(h, k), encode(x, depth + 1)])
      }
      return make(h, entries)
    }
    throw new Error('Unsupported YAML value')
  }
  return sequence(h, docs.map(doc => {
    if (doc.errors.length) throw new Error(doc.errors.map(error => error.message).join('\n'))
    if (doc.warnings.length) throw new Error(doc.warnings.map(error => error.message).join('\n'))
    visit(doc, (_key, node, path) => {
      if (path.length > 160) throw new Error('YAML structure exceeds the document limit')
      if (isAlias(node)) throw new Error('YAML aliases are not supported')
    })
    return encode(doc.toJS({ mapAsMap: true, maxAliasCount: 0 }))
  }))
}

/** Frontmatter uses a leading --- and a closing ---; external YAML may contain any number of documents. */
export function splitFrontmatter(source: string): { markdown: string; yaml?: string } {
  bounded(source)
  const normalized = source.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) return { markdown: source }
  const end = /^---[ \t]*$/gm
  end.lastIndex = 4
  const match = end.exec(normalized)
  if (!match) throw new Error('Unclosed YAML frontmatter')
  return { yaml: normalized.slice(4, match.index), markdown: normalized.slice(match.index + match[0].length).replace(/^\n/, '') }
}

/**
 * Template grammar: {name}, {object.field}, {list.0}; backslash escapes a literal opening brace.
 * The rest is Markdown text, preserved for the renderer. Positions encode order, never row enumeration.
 */
export function parseMarkdown(h: Handle, source: string): string {
  bounded(source)
  const segments: string[] = []
  const rules: FosPathElem[] = []
  let literal = ''
  const flush = () => { if (literal) { segments.push(record(h, 'literal-segment', { text: literals.text(h, literal) })); literal = '' } }
  for (let i = 0; i < source.length;) {
    if (source[i] === '\\' && source[i + 1] === '{') { literal += '{'; i += 2; continue }
    if (source[i] === '{') {
      const match = /^\{\s*([\p{L}_][\p{L}\p{N}_-]*(?:\.(?:[\p{L}_][\p{L}\p{N}_-]*|\d+))*)\s*\}/u.exec(source.slice(i))
      if (match) {
        flush()
        const path = sequence(h, match[1]!.split('.').map(part => literals.text(h, part)))
        const position = literals.number(h, segments.length)
        segments.push(record(h, 'query-segment', { path }))
        rules.push([position, path])
        i += match[0].length
        continue
      }
    }
    literal += source[i++]
  }
  flush()
  return record(h, 'markdown-template', {
    segments: sequence(h, segments), program: make(h, rules), source: literals.text(h, source),
  })
}
