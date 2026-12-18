import type { GraphSnapshot } from './graph-inspection'

/** Complete overview plus searchable inventory and exact ordered-pair navigation. */
export function showGraph(container: HTMLElement, graph: GraphSnapshot) {
  container.innerHTML = `<div class="graph-tools"><label>Find nodes <input type="search" placeholder="Text, type, or node number" aria-label="Find graph nodes"></label><button data-fit>Fit graph</button><button data-root>Root</button><span data-count></span></div>
    <p class="hint">All reachable nodes, including evidence, history and literal structure. Drag to pan; scroll to zoom; click a node. Blue = left operand, amber = right.</p>
    <canvas class="graph-canvas" aria-label="Graph overview; use the node list below for keyboard navigation"></canvas>
    <div class="graph-browser"><section><div data-list class="graph-list"></div><button data-more>Show more nodes</button></section><section data-detail class="graph-detail" aria-live="polite"></section></div>`
  const canvas = container.querySelector('canvas')!, ctx = canvas.getContext('2d')!
  const search = container.querySelector<HTMLInputElement>('input')!
  const list = container.querySelector<HTMLElement>('[data-list]')!, detail = container.querySelector<HTMLElement>('[data-detail]')!
  const more = container.querySelector<HTMLButtonElement>('[data-more]')!
  const points: { x: number; y: number }[] = []
  const depths = new Map([[graph.root, 0]]), counts = new Map<number, number>()
  const queue = [graph.root]
  for (let i = 0; i < queue.length; i++) for (const child of graph.nodes[queue[i]!]!.rows.flat()) {
    if (!depths.has(child)) { depths.set(child, depths.get(queue[i]!)! + 1); queue.push(child) }
  }
  for (const n of graph.nodes) {
    const depth = depths.get(n.id) ?? 0, row = counts.get(depth) ?? 0
    points[n.id] = { x: depth * 200 + 40, y: row * 28 + 40 }; counts.set(depth, row + 1)
  }
  let selected = graph.root, scale = 1, ox = 0, oy = 0, limit = 60
  let filtered = graph.nodes
  const caption = (id: number) => `#${id} ${graph.nodes[id]!.label}`
  container.querySelector('[data-count]')!.textContent = `${graph.nodes.length} nodes · ${graph.nodes.reduce((sum, n) => sum + n.rows.length, 0)} pairs`
  function draw() {
    const width = canvas.clientWidth, height = canvas.clientHeight, ratio = window.devicePixelRatio || 1
    if (canvas.width !== width * ratio || canvas.height !== height * ratio) { canvas.width = width * ratio; canvas.height = height * ratio }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, width, height)
    ctx.translate(ox, oy); ctx.scale(scale, scale)
    for (const n of graph.nodes) for (const row of n.rows) for (const side of [0, 1] as const) {
      const a = points[n.id]!, b = points[row[side]]!
      ctx.strokeStyle = side ? '#bd782a' : '#497baa'; ctx.globalAlpha = n.id === selected ? .9 : .08
      ctx.lineWidth = (n.id === selected ? 1.5 : .6) / scale
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke()
    }
    ctx.globalAlpha = 1
    for (const n of graph.nodes) {
      const p = points[n.id]!
      ctx.fillStyle = n.id === selected ? '#cb622b' : n.available ? '#315f4b' : '#b13232'
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(3, 2 / scale), 0, Math.PI * 2); ctx.fill()
      if (scale > .65 || n.id === selected) {
        ctx.font = `${12 / Math.max(scale, .8)}px system-ui`; ctx.fillText(caption(n.id).slice(0, 30), p.x + 7, p.y + 4)
      }
    }
  }
  function fit() {
    const width = points.reduce((max, p) => Math.max(max, p.x), 0) + 90, height = points.reduce((max, p) => Math.max(max, p.y), 0) + 50
    scale = Math.min(canvas.clientWidth / width, canvas.clientHeight / height, 1)
    ox = (canvas.clientWidth - width * scale) / 2; oy = (canvas.clientHeight - height * scale) / 2; draw()
  }
  function link(id: number) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = caption(id)
    button.addEventListener('click', () => select(id, true)); return button
  }
  function select(id: number, focus = false) {
    selected = id; const n = graph.nodes[id]!
    detail.replaceChildren()
    const title = document.createElement('h3'); title.textContent = caption(id); detail.append(title)
    const state = document.createElement('p'); state.textContent = `${id === graph.root ? 'Attachment root · ' : ''}${n.available ? `${n.rows.length} ordered pairs` : 'Content unavailable'}`; detail.append(state)
    const table = document.createElement('table')
    table.innerHTML = '<thead><tr><th>Left</th><th>Right</th></tr></thead>'
    const body = document.createElement('tbody')
    for (const row of n.rows) { const tr = document.createElement('tr'); for (const child of row) { const td = document.createElement('td'); td.append(link(child)); tr.append(td) } body.append(tr) }
    table.append(body); detail.append(table)
    const parents = graph.nodes.filter(parent => parent.rows.some(row => row.includes(id)))
    const heading = document.createElement('h4'); heading.textContent = `Referenced by ${parents.length} nodes`; detail.append(heading)
    const incoming = document.createElement('div'); incoming.className = 'graph-incoming'
    parents.forEach(parent => incoming.append(link(parent.id))); detail.append(incoming)
    if (focus) { scale = 1; ox = canvas.clientWidth / 2 - points[id]!.x; oy = canvas.clientHeight / 2 - points[id]!.y }
    draw()
  }
  function renderList() {
    list.replaceChildren(...filtered.slice(0, limit).map(n => link(n.id)))
    more.hidden = limit >= filtered.length
    more.textContent = `Show more (${Math.min(limit, filtered.length)} of ${filtered.length})`
  }
  search.addEventListener('input', () => {
    const query = search.value.toLowerCase().replace(/^#/, '')
    filtered = graph.nodes.filter(n => n.label.toLowerCase().includes(query) || String(n.id) === query)
    limit = 60; renderList()
  })
  more.addEventListener('click', () => { limit += 60; renderList() })
  container.querySelector('[data-fit]')!.addEventListener('click', fit)
  container.querySelector('[data-root]')!.addEventListener('click', () => select(graph.root, true))
  let drag: { x: number; y: number; moved: boolean } | undefined
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, moved: false }; canvas.setPointerCapture(e.pointerId) })
  canvas.addEventListener('pointermove', e => {
    if (!drag) return
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y
    if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true
    ox += dx; oy += dy; drag.x = e.clientX; drag.y = e.clientY; draw()
  })
  canvas.addEventListener('pointerup', e => {
    if (!drag?.moved) {
      const bounds = canvas.getBoundingClientRect(), x = (e.clientX - bounds.left - ox) / scale, y = (e.clientY - bounds.top - oy) / scale
      let nearest = selected, distance = 12 / scale
      for (const n of graph.nodes) { const p = points[n.id]!, d = Math.hypot(p.x - x, p.y - y); if (d < distance) { nearest = n.id; distance = d } }
      select(nearest)
    }
    drag = undefined
  })
  canvas.addEventListener('pointercancel', () => { drag = undefined })
  canvas.addEventListener('wheel', e => {
    e.preventDefault(); const bounds = canvas.getBoundingClientRect(), x = e.clientX - bounds.left, y = e.clientY - bounds.top
    const next = Math.max(.002, Math.min(4, scale * Math.exp(-e.deltaY * .002)))
    ox = x - (x - ox) * next / scale; oy = y - (y - oy) * next / scale; scale = next; draw()
  }, { passive: false })
  renderList(); fit(); select(graph.root)
  // Removed with the panel on refresh; no global event listeners to leak between snapshots.
  const resize = new ResizeObserver(() => { if (!container.isConnected || !canvas.isConnected) resize.disconnect(); else draw() })
  resize.observe(canvas)
}
