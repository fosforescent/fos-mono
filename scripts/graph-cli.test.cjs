const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createHash } = require('node:crypto')
const root = path.resolve(__dirname, '..')
const cli = (...args) => spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/run-graph.ts', ...args], { cwd: root, encoding: 'utf8', timeout: 60000 })
const input = ['--markdown', 'examples/documents/hello.md', '--yaml', 'examples/documents/people.yaml']

test('CLI keeps multiple outputs pending until a layout is supplied', () => {
  const pending = cli(...input)
  assert.equal(pending.status, 2, pending.stderr)
  assert.equal(pending.stdout, '')
  assert.match(pending.stderr, /Output choice required/)
  const answered = cli(...input, '--layout', 'stdout')
  assert.equal(answered.status, 0, answered.stderr)
  assert.match(answered.stdout, /Hello Ada/)
  assert.match(answered.stdout, /Hello Grace/)
})

test('file output journals graph evidence and refuses to overwrite existing results', () => {
  const tempParent = path.resolve(os.tmpdir())
  const temp = fs.mkdtempSync(path.join(tempParent, 'fos-graph-cli-'))
  try {
    const evidence = path.join(temp, 'evidence.json')
    const output = path.join(temp, 'results')
    const first = cli(...input, '--layout', 'files', '--out', output, '--evidence', evidence)
    assert.equal(first.status, 0, first.stderr)
    assert.match(fs.readFileSync(path.join(output, 'result-1.md'), 'utf8'), /Hello Ada/)
    assert.match(fs.readFileSync(path.join(output, 'result-2.md'), 'utf8'), /Hello Grace/)
    const graph = JSON.parse(fs.readFileSync(evidence, 'utf8'))
    assert.ok(graph.nodes[graph.root], 'journal retains the attachment head')
    assert.ok(Object.keys(graph.nodes).length > 0)
    const prefix = graph.root.slice(0, graph.root.indexOf('-') + 1)
    const address = children => prefix + createHash('sha3-256').update(JSON.stringify([...children].sort(([a, b], [c, d]) => a < c ? -1 : a > c ? 1 : b < d ? -1 : b > d ? 1 : 0))).digest('hex')
    const empty = address([]), unit = address([[empty, empty]]), base = new Set([empty, unit])
    let previous = unit
    for (let i = 0; i < 6; i++) { previous = address([[previous, unit]]); base.add(previous) }
    for (const [cid, node] of Object.entries(graph.nodes)) {
      assert.equal(address(node.children), cid, 'exported content verifies')
      for (const child of node.children.flat()) assert.ok(base.has(child) || graph.nodes[child], 'evidence contains its referenced nodes')
    }
    const refusedJournal = path.join(temp, 'refused.json')
    const second = cli(...input, '--layout', 'files', '--out', output, '--evidence', refusedJournal)
    assert.equal(second.status, 1)
    assert.match(second.stderr, /Refusing to overwrite/)
    assert.ok(fs.existsSync(refusedJournal), 'proposal was journaled before output dispatch')
    assert.equal(fs.readFileSync(path.join(output, 'result-1.md'), 'utf8'), '# Hello Ada\n\nYour project is **Graph computation**.\n')
  } finally {
    assert.equal(path.dirname(path.resolve(temp)), tempParent)
    assert.ok(path.basename(temp).startsWith('fos-graph-cli-'))
    fs.rmSync(temp, { recursive: true, force: true })
  }
})

test('new client import graphs do not depend on the retired runtime modules', () => {
  const ts = require('typescript')
  const forbidden = new Set(['shared/dag-implementation/store.ts', ...['replica', 'primitives', 'node-sync'].map(name => `shared/sync/${name}.ts`)])
  const visited = new Set()
  function visit(file) {
    const relative = path.relative(root, file).replaceAll('\\', '/')
    assert.ok(!forbidden.has(relative), `Retired runtime dependency: ${relative}`)
    if (visited.has(file) || !file.endsWith('.ts')) return
    visited.add(file)
    for (const imported of ts.preProcessFile(fs.readFileSync(file, 'utf8')).importedFiles) {
      if (!imported.fileName.startsWith('.')) continue
      const stem = path.resolve(path.dirname(file), imported.fileName)
      const dependency = [stem, `${stem}.ts`, path.join(stem, 'index.ts')].find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile())
      assert.ok(dependency, `Unresolved import ${imported.fileName} in ${relative}`)
      visit(dependency)
    }
  }
  visit(path.join(root, 'scripts/run-graph.ts'))
  visit(path.join(root, 'web/src/graph-main.ts'))
})
