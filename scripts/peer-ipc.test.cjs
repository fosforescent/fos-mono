const { test } = require('node:test')
const assert = require('node:assert/strict')
const { fork } = require('node:child_process')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

test('independent interpreter handles exchange signed capability requests and disclose only requested, granted nodes', { timeout: 60000 }, async t => {
  const root = path.resolve(__dirname, '..'), workers = [], waiters = new Map(), deliveries = new Map(), packets = []
  let tamperResponse = false
  function spawn(role) {
    const child = fork(path.join(__dirname, 'peer-ipc-worker.ts'), [role], { cwd: root, execArgv: ['--import', 'tsx'], stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
    workers.push(child)
    let errors = ''
    child.stderr.on('data', b => { errors += b })
    const ready = new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', code => reject(new Error(`Worker exited ${code}: ${errors}`)))
      child.on('message', m => {
        if (m.kind === 'ready') resolve(m)
        if (m.kind === 'result') {
          const w = waiters.get(m.id)
          if (w) { clearTimeout(w.timer); waiters.delete(m.id); m.error ? w.reject(new Error(m.error)) : w.resolve(m.result) }
        }
        if (m.kind === 'wire') {
          packets.push({ from: role, packet: m.packet })
          deliveries.set(m.id, child)
          workers.find(w => w !== child).send({ kind: 'deliver', id: m.id, packet: m.packet })
        }
        if (m.kind === 'delivered') {
          const target = deliveries.get(m.id)
          deliveries.delete(m.id)
          if (target) {
            if (tamperResponse && m.packet) { tamperResponse = false; m.packet.body += ' ' }
            target.send({ ...m, kind: 'wireResult' })
          } else {
            const w = waiters.get(m.id)
            if (w) { clearTimeout(w.timer); waiters.delete(m.id); m.error ? w.reject(new Error(m.error)) : w.resolve(m.packet) }
          }
        }
      })
    })
    return { child, ready }
  }
  function request(child, message) {
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { waiters.delete(id); reject(new Error('Test command timeout')) }, 15000)
      waiters.set(id, { resolve, reject, timer }); child.send({ ...message, id })
    })
  }
  const command = (w, command, extra = {}) => request(w.child, { kind: 'command', command, ...extra })
  t.after(async () => {
    for (const w of waiters.values()) clearTimeout(w.timer)
    await Promise.all(workers.map(w => new Promise(resolve => { if (w.exitCode !== null) return resolve(); w.once('exit', resolve); w.kill() })))
  })
  const a = spawn('caller'), b = spawn('provider')
  const [ai, bi] = await Promise.all([a.ready, b.ready])
  assert.notEqual(a.child.pid, b.child.pid)
  await Promise.all([command(a, 'connect', { remote: bi }), command(b, 'connect', { remote: ai })])
  assert.equal(await command(b, 'cached', { cid: ai.input }), null)
  assert.equal(await command(b, 'cached', { cid: ai.secret }), null)
  assert.equal(await command(a, 'cached', { cid: bi.input }), null)
  const result = await command(a, 'run')
  assert.equal(result.status, 'answered')
  assert.equal(result.rows.length, 1)
  assert.equal((await command(b, 'read', { cid: ai.input })).length, 1)
  assert.equal(await command(b, 'cached', { cid: ai.secret }), null, 'input child was not eagerly fetched')
  assert.equal(await command(b, 'read', { cid: ai.secret }), null, 'knowing a referenced CID gives no access')
  assert.equal(await command(a, 'read', { cid: bi.secret }), null, 'private provider data remains private')
  assert.equal((await command(a, 'unauthorized')).status, 'denied', 'a valid signature is not a capability grant')
  assert.equal((await command(a, 'callOn', { cid: bi.secret })).status, 'denied', 'a caller cannot invoke on guessed private input')
  const call = packets.find(p => p.from === 'caller' && JSON.parse(p.packet.body).payload.kind === 'call')
  const replay = await request(b.child, { kind: 'deliver', packet: call.packet })
  assert.equal(JSON.parse(replay.body).payload.status, 'answer')
  assert.equal((await command(b, 'stats')).calls, 1, 'same signed call is not executed twice')
  await command(b, 'privateAnswer')
  assert.equal((await command(a, 'run')).status, 'refused', 'a local answer does not implicitly authorize disclosure')
  const forged = { ...call.packet, body: call.packet.body.replace(ai.input, bi.secret) }
  await assert.rejects(request(b.child, { kind: 'deliver', packet: forged }), /signature/)
  const changed = await command(a, 'resign', { body: forged.body })
  await assert.rejects(request(b.child, { kind: 'deliver', packet: changed }), /identity reused/)
  await assert.rejects(request(a.child, { kind: 'deliver', packet: call.packet }), /signature|envelope/)
  tamperResponse = true
  await assert.rejects(command(a, 'fetch', { cid: bi.input }), /signature/)
  for (const [fault, reason] of [['content', /CID/], ['request', /match request/], ['session', /envelope/]]) {
    await command(b, 'fault', { fault })
    await assert.rejects(command(a, 'fetch', { cid: bi.input }), reason, 'even signed responses must match content, request and session')
  }
  await command(a, 'revoke', { cid: ai.input })
  assert.equal(await command(b, 'fetch', { cid: ai.input }), null, 'provider rechecks grants on later requests')
  // Revocation cannot erase content already legitimately disclosed to the other process.
  assert.equal((await command(b, 'read', { cid: ai.input })).length, 1)
})
