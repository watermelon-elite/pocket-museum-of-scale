import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { createService } from './server/service.ts'

const service = createService()
const media: Record<string,string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg',
  '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json'
}

const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Referrer-Policy', 'no-referrer')
  response.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://images.metmuseum.org https://images2.metmuseum.org; base-uri 'none'; frame-ancestors 'none'; object-src 'none'")
  try {
    const path = new URL(request.url!, 'http://localhost').pathname
    if (path.startsWith('/api/')) return await service.handle(request, response)
    if (!['GET', 'HEAD'].includes(request.method!)) return response.writeHead(405).end()
    const file = path === '/' ? '/index.html' : path
    const type = media[extname(file)]
    if (!type || !/^\/[A-Za-z0-9_./-]+$/.test(file) || file.includes('..')) return response.writeHead(404).end()
    const data = await readFile(new URL('./dist' + file, import.meta.url))
    response.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    }).end(data)
  } catch (error) {
    response.writeHead((error as NodeJS.ErrnoException).code === 'ENOENT' ? 404 : 500).end()
  }
})
server.on('close', () => service.close())
const port = Number(process.env.PORT || 4173)
server.listen(port, process.env.HOST || '127.0.0.1', () => console.log('Pocket Museum listening on port ' + port))
