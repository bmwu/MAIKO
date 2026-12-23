/** Adapted from SoloMD 55e996f mermaid-lazy.ts and cm-live-blocks.ts (MIT, see LICENSE.SoloMD). */
import type { MarkdownPreviewKey } from './locales.ts'
import css from './MarkdownBody.module.css'

type Picture = { src: string; width: number }
type Diagram = Picture | { error: string }
type Theme = 'dark' | 'default'
type Labels = (key: MarkdownPreviewKey) => string
type Open = (image: { src: string; alt: string }) => void

// Serialize initialization with rendering. Mermaid shares its configuration across diagrams.
let tail = Promise.resolve()
let sequence = 0
const labelSize = 16
const cache = new Map<string, Promise<Diagram>>()

// Mermaid emits HTML labels with void elements such as <br>. Serialize the inert
// template as XML so the SVG also decodes as a standalone image in the lightbox.
function diagramImage(svg: string): Picture {
  const template = document.createElement('template')
  template.innerHTML = svg
  const root = template.content.querySelector('svg')
  if (!root) throw new Error('Invalid SVG')
  const width = Number(root.getAttribute('viewBox')?.trim().split(/[ ,]+/)[2])
  if (root.hasAttribute('viewBox')) {
    root.setAttribute('width', '1600')
    root.removeAttribute('height')
    root.style.removeProperty('max-width')
  }
  const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(root))
  return { src, width: width > 0 ? Math.ceil(width) : 800 }
}

function renderDiagram(source: string, theme: Theme): Promise<Diagram> {
  const key = theme + '\0' + source
  const cached = cache.get(key)
  if (cached) return cached
  const job = tail.then(async (): Promise<Diagram> => {
    try {
      const { default: mermaid } = await import('mermaid')
      mermaid.initialize({
        startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme,
        themeVariables: { fontSize: String(labelSize) + 'px' },
      })
      const { svg } = await mermaid.render('maiko-diagram-' + String(++sequence), source)
      // Use a non-interactive image in both views. Never insert document SVG into the workbench.
      return diagramImage(svg)
    } catch (error) {
      cache.delete(key)
      return { error: error instanceof Error ? error.message : String(error) }
    }
  })
  tail = job.then(() => new Promise<void>(resolve => setTimeout(resolve, 0)))
  cache.set(key, job)
  if (cache.size > 64) {
    const oldest = cache.keys().next()
    if (!oldest.done) cache.delete(oldest.value)
  }
  return job
}

/**
 * Draw a visible diagram, reusing the result across editor and reader.
 * @param host - Exclusive diagram container.
 * @param source - Original fence body, retained on failure.
 * @param t - Document labels.
 * @param open - Open the image viewer without editing source.
 * @param editing - Delay renders during typing while the source is expanded.
 * @returns Disconnect observers and discard pending results.
 */
export function mountDiagram(host: HTMLElement, source: string, t: Labels, open: Open, editing = false): () => void {
  const doc = host.ownerDocument
  host.className = css.diagram ?? ''
  host.dataset.mermaid = ''
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let visible = false
  function draw() {
    if (!visible) return
    const ticket = ++generation
    const theme = doc.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'default'
    clearTimeout(timer)
    const run = async () => {
      const result = await renderDiagram(source.trim(), theme)
      if (ticket !== generation) return
      const fail = (detail: string) => {
        if (ticket !== generation) return
        const failure = doc.createElement('div')
        failure.setAttribute('role', 'status')
        failure.textContent = t('diagram.failed')
        const message = doc.createElement('pre')
        message.textContent = detail + (editing ? '' : '\n' + source)
        host.replaceChildren(failure, message)
      }
      if ('error' in result) {
        fail(result.error)
        return
      }
      const button = doc.createElement('button')
      button.type = 'button'
      button.title = t('diagram.open')
      const image = doc.createElement('img')
      image.alt = t('diagram.open')
      // Convert viewBox units to document ems. Font changes need no new SVG or cache entry.
      image.style.width = String(result.width / labelSize) + 'em'
      image.onerror = () => { fail('') }
      image.src = result.src
      button.append(image)
      button.onclick = () => { open({ src: result.src, alt: image.alt }) }
      host.replaceChildren(button)
    }
    if (editing) timer = setTimeout(() => { void run() }, 300)
    else void run()
  }
  if (!host.querySelector('img')) host.textContent = t('diagram.loading')
  const theme = new MutationObserver(draw)
  theme.observe(doc.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
  const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver((entries) => {
    if (!entries.some(entry => entry.isIntersecting)) return
    observer?.disconnect()
    visible = true
    draw()
  }, { rootMargin: '400px' })
  if (observer) observer.observe(host)
  else {
    visible = true
    draw()
  }
  return () => {
    visible = false
    ++generation
    clearTimeout(timer)
    theme.disconnect()
    observer?.disconnect()
  }
}
