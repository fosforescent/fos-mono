/** @jest-environment jsdom */
import { showGraph } from '../../web/src/graph-explorer'
import type { GraphSnapshot } from '../../web/src/graph-inspection'

test('explorer searches the entire inventory and follows left/right and incoming links', () => {
  const context = Object.fromEntries(['setTransform', 'clearRect', 'translate', 'scale', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'arc', 'fill', 'fillText'].map(name => [name, jest.fn()]))
  const canvas = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
  const previousResize = globalThis.ResizeObserver
  globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver
  const container = document.createElement('div'); document.body.append(container)
  const graph: GraphSnapshot = { root: 0, nodes: Array.from({ length: 85 }, (_, id) => ({ id, label: `node ${id}`, available: true, rows: id === 0 ? [[1, 84]] : [] })) }
  try {
    showGraph(container, graph)
    expect(container.querySelector('[data-count]')!.textContent).toBe('85 nodes · 1 pairs')
    expect(container.querySelectorAll('[data-list] button')).toHaveLength(60)
    const search = container.querySelector('input')!
    search.value = '#84'; search.dispatchEvent(new Event('input'))
    expect(container.querySelectorAll('[data-list] button')).toHaveLength(1)
    ;(container.querySelector('[data-list] button') as HTMLButtonElement).click()
    expect(container.querySelector('[data-detail] h3')!.textContent).toBe('#84 node 84')
    ;(container.querySelector('.graph-incoming button') as HTMLButtonElement).click()
    expect(container.querySelector('[data-detail] h3')!.textContent).toBe('#0 node 0')
    const cells = container.querySelectorAll('[data-detail] tbody td')
    expect(cells[0]!.textContent).toBe('#1 node 1')
    expect(cells[1]!.textContent).toBe('#84 node 84')
    search.value = ''; search.dispatchEvent(new Event('input'))
    ;(container.querySelector('[data-more]') as HTMLButtonElement).click()
    expect(container.querySelectorAll('[data-list] button')).toHaveLength(85)
  } finally {
    canvas.mockRestore(); globalThis.ResizeObserver = previousResize; container.remove()
  }
})
