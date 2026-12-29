import { defineConfig, type PreviewServer, type ViteDevServer } from 'vite'
import { createService } from './server/service.ts'

function mount(server: ViteDevServer | PreviewServer) {
  const service = createService()
  server.httpServer?.once('close', () => service.close())
  server.middlewares.use((req, res, next) => {
    if (req.url?.startsWith('/api/')) void service.handle(req, res).catch(next)
    else next()
  })
}

export default defineConfig({
  plugins: [{ name: 'museum', configureServer: mount, configurePreviewServer: mount }],
  server: { watch: { ignored: ['**/.museum/**'] } },
})
