import './graph-workbench.css'
import { GraphWorkbench, type Sources } from './graph-workbench'
import { browserAttachment } from './handle-storage'
import { showGraph } from './graph-explorer'

const root = document.querySelector<HTMLElement>('#graph-app')!
root.innerHTML = `
  <header><span class="eyebrow">FOS / GRAPH WORKBENCH</span><h1>Documents that compute.</h1><p>Write a Markdown template. Supply YAML values. Follow the evidence.</p></header>
  <section class="editors" aria-label="Sources">
    <label>Markdown <textarea id="markdown" spellcheck="false" aria-label="Markdown source"></textarea></label>
    <label>YAML <span class="hint">defaults; frontmatter overrides matching fields</span><textarea id="yaml" spellcheck="false" aria-label="YAML source"></textarea></label>
  </section>
  <nav aria-label="Actions"><button id="run" class="primary">Approve edits & run</button><button id="undo">Undo edit</button><button id="redo">Redo edit</button><button id="evidence">Inspect history</button><button id="view-graph">View / refresh graph</button></nav>
  <p id="status" role="status" aria-live="polite"></p>
  <section id="redo-options" aria-label="Redo choices"></section>
  <section id="outputs" aria-label="Results"></section>
  <details id="peer-panel" open><summary>Peers & routing</summary><p class="hint">Attachment host → each peer's own handle. Policies apply to new calls; completed calls keep their recorded route.</p><div id="peer-connections"></div><div id="peer-routes"></div></details>
  <section id="graph-panel" aria-label="Graph explorer" hidden><h2>Graph explorer</h2><div id="graph-view"></div></section>
  <footer>Local UI peer · Sources and evidence stay in this browser. No background graph synchronization.</footer>`

const markdown = root.querySelector<HTMLTextAreaElement>('#markdown')!
const yaml = root.querySelector<HTMLTextAreaElement>('#yaml')!
const status = root.querySelector<HTMLElement>('#status')!
const outputs = root.querySelector<HTMLElement>('#outputs')!
const redoOptions = root.querySelector<HTMLElement>('#redo-options')!
const workbench = new GraphWorkbench(browserAttachment(localStorage))
const graphPanel = root.querySelector<HTMLElement>('#graph-panel')!
const graphView = root.querySelector<HTMLElement>('#graph-view')!
const connections = root.querySelector<HTMLElement>('#peer-connections')!
const routes = root.querySelector<HTMLElement>('#peer-routes')!
const setSources = (source: Sources) => { markdown.value = source.markdown; yaml.value = source.yaml }
async function refreshGraph() {
  if (graphPanel.hidden) return
  const snapshot = await workbench.graph(count => { status.textContent = `Reading graph: ${count} nodes…` })
  showGraph(graphView, snapshot)
}
async function refreshPeers() {
  const state = await workbench.routing()
  connections.replaceChildren()
  for (const peer of state.peers) {
    const card = document.createElement('div'), title = document.createElement('strong'), counts = document.createElement('p'), capabilities = document.createElement('p')
    card.className = 'peer-card'; title.textContent = peer.name
    counts.textContent = `${peer.outbox} sent · ${peer.inbox} received`
    capabilities.textContent = peer.capabilities.join(', ')
    card.append(title, counts, capabilities); connections.append(card)
  }
  routes.replaceChildren()
  for (const route of state.routes) {
    const label = document.createElement('label'), select = document.createElement('select')
    label.textContent = route.name; select.setAttribute('aria-label', `Handler for ${route.name}`)
    const automatic = document.createElement('option'); automatic.value = ''; automatic.textContent = 'Automatic — only eligible offer'; select.append(automatic)
    for (const offer of route.offers) {
      const option = document.createElement('option'); option.value = offer.id; option.textContent = `${offer.provider} / ${offer.name}`; select.append(option)
    }
    select.value = route.selected ?? ''
    select.addEventListener('change', () => void action(async () => {
      await workbench.chooseRoute(route.capability, select.value || undefined)
      await refreshPeers(); await refreshGraph(); status.textContent = 'Routing policy recorded with UI introduction evidence.'
    }))
    label.append(select); routes.append(label)
  }
}

async function action(work: () => Promise<void>) {
  const controls = [...root.querySelectorAll<HTMLButtonElement | HTMLTextAreaElement | HTMLSelectElement>('button, textarea, select')]
  controls.forEach(control => { control.disabled = true })
  status.textContent = 'Working…'
  try { await work() } catch (error) { status.textContent = error instanceof Error ? error.message : String(error) }
  finally { controls.forEach(control => { control.disabled = false }) }
}
root.querySelector('#run')!.addEventListener('click', () => void action(async () => {
  const results = await workbench.run({ markdown: markdown.value, yaml: yaml.value })
  await refreshPeers()
  await refreshGraph()
  outputs.replaceChildren(); redoOptions.replaceChildren()
  for (const [i, result] of results.entries()) {
    const article = document.createElement('article'), title = document.createElement('h2')
    title.textContent = `Document ${i + 1}`; article.append(title)
    const body = document.createElement('pre')
    body.textContent = result.state === 'answered' ? result.text : result.state === 'waiting' ? 'Waiting for an input or capability.' : 'This handler declined the request.'
    article.append(body); outputs.append(article)
  }
  status.textContent = `${results.length} document${results.length === 1 ? '' : 's'} · ${results.filter(r => r.state === 'answered').length} answered`
}))
root.querySelector('#undo')!.addEventListener('click', () => void action(async () => {
  setSources(await workbench.undo()); await refreshGraph(); outputs.replaceChildren(); status.textContent = 'Prior committed sources selected. Evidence retained.'
}))
root.querySelector('#redo')!.addEventListener('click', () => void action(async () => {
  const choices = await workbench.redoOptions()
  redoOptions.replaceChildren()
  if (choices.length === 1) { setSources(await workbench.redo(choices[0]!.commit)); await refreshGraph(); outputs.replaceChildren(); status.textContent = 'Recorded sources restored.'; return }
  status.textContent = choices.length ? 'Choose a recorded successor.' : 'No redo available.'
  for (const [i, choice] of choices.entries()) {
    const button = document.createElement('button')
    button.textContent = `Restore ${i + 1}: ${choice.sources.markdown.slice(0, 60)}`
    button.addEventListener('click', () => void action(async () => {
      setSources(await workbench.redo(choice.commit)); await refreshGraph(); redoOptions.replaceChildren(); outputs.replaceChildren(); status.textContent = 'Recorded sources restored.'
    }))
    redoOptions.append(button)
  }
}))
root.querySelector('#evidence')!.addEventListener('click', () => void action(async () => {
  const counts = await workbench.evidenceCounts()
  status.textContent = `${counts.proposals} proposals · ${counts.approvals} approvals · ${counts.commits} committed states`
}))
root.querySelector('#view-graph')!.addEventListener('click', () => void action(async () => {
  graphPanel.hidden = false
  await refreshGraph()
  status.textContent = 'Graph loaded. Select a node to inspect its left/right pairs and incoming references.'
}))
void action(async () => { setSources(await workbench.load()); await refreshPeers(); status.textContent = 'Ready. Use {name} to request a YAML field.' })
