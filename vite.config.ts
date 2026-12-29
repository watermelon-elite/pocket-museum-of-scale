import { defineConfig, type PreviewServer, type ViteDevServer } from 'vite'
import { copyFileSync, mkdirSync } from 'node:fs'
import { createService } from './server/service.ts'

function mount(server: ViteDevServer | PreviewServer) {
  const service = createService()
  server.httpServer?.once('close', () => service.close())
  server.middlewares.use((req, res, next) => {
    if (req.url?.startsWith('/api/')) void service.handle(req, res).catch(next)
    else next()
  })
}

// The public Pages build runs the model in a browser worker. Keep the
// conventional Node build independent of the browser model and binary.
export default defineConfig(({mode}) => {
  const pages = mode === 'pages'
  return {
    base: pages ? '/pocket-museum-of-scale/' : '/',
    worker: {format:'es'},
    plugins: pages ? [{
      name: 'public-gallery',
      // Open the museum connection while parsing HTML. Fetch the small
      // Pages adapter with the UI, leaving practice and inference lazy.
      transformIndexHtml(_html, {bundle}) {
        const entry = Object.values(bundle ?? {}).find(item =>
          item.type === 'chunk' && item.facadeModuleId?.endsWith('/src/pages.ts'))
        return [
          {tag:'link', attrs:{rel:'preconnect',href:'https://images2.metmuseum.org',crossorigin:true}},
          ...(entry ? [{tag:'link', attrs:{rel:'modulepreload',href: './' + entry.fileName, crossorigin:true}}] : []),
        ]
      },
      writeBundle() {
        mkdirSync('dist/models', {recursive:true})
        copyFileSync('models/u2netp.onnx', 'dist/models/u2netp.onnx')
        copyFileSync('models/LICENSE', 'dist/models/LICENSE.txt')
      },
    }] : [{ name: 'museum', configureServer: mount, configurePreviewServer: mount }],
    server: { watch: { ignored: ['**/.museum/**'] } },
  }
})
