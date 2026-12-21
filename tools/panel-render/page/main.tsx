// The page the panel shots are taken from: Orca's own declarative view, drawn the way
// `orca plugin shot --scenario` draws it (PluginShotReplaySurface), one scenario per load.
import { createRoot } from 'react-dom/client'
import { PluginDeclarativeView } from '@/components/plugins/declarative/PluginDeclarativeView'
import { TooltipProvider } from '@/components/ui/tooltip'

declare global {
  interface Window { __shotReady?: boolean; __shotError?: string }
}

const params = new URLSearchParams(location.search)
const id = params.get('id') ?? ''
const width = Number(params.get('width') ?? 480)
if (params.get('theme') === 'dark') document.documentElement.classList.add('dark')

const loadImage = async (path: string): Promise<string | null> => `/plugin/${path}`
const ignore = (): void => {}

async function main(): Promise<void> {
  const tree = await (await fetch(`/trees/${encodeURIComponent(id)}.json`)).json()
  const host = document.getElementById('root')!
  host.style.width = `${width}px`
  // Orca's App wraps every view in a TooltipProvider; the declarative view needs it.
  createRoot(host).render(
    <TooltipProvider>
      <PluginDeclarativeView tree={tree} onEvent={ignore} onLoadImage={loadImage} />
    </TooltipProvider>
  )
  // React commits asynchronously (and lazy parts suspend first): wait until something is drawn.
  const started = performance.now()
  while (!host.querySelector('*')) {
    if (performance.now() - started > 15_000) throw new Error('the view drew nothing within 15 s')
    await new Promise((r) => setTimeout(r, 50))
  }
  await document.fonts.ready
  // Two frames: images start loading and layout settles.
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  await Promise.all([...document.images].map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r }))))
  window.__shotReady = true
}

main().catch((error) => { window.__shotError = String(error?.stack ?? error); window.__shotReady = true })
