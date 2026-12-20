import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const web = fileURLToPath(new URL('.', import.meta.url))
const root = resolve(web, '..')

// Development only. Run the repository Lambda handlers without SAM or AWS credentials.
function localHandlers(): Plugin {
  return {
    name: 'snow-triage-local',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/local-api', async (req, res) => {
        const key = req.method + ' ' + req.url
        const send = (status: number, body: string) => {
          res.statusCode = status
          res.setHeader('Content-Type', 'application/json')
          res.end(body)
        }
        if (key !== 'GET /scenarios' && key !== 'POST /plan') return send(404, '{}')
        if (req.method === 'POST' && !req.headers['content-type']?.startsWith('application/json'))
          return send(415, '{}')
        let body = ''
        for await (const chunk of req) {
          body += chunk
          // Statewide plans send thousands of closed road IDs and clearance times.
          if (body.length > 4_000_000) return send(413, '{}')
        }
        const proc = execFile(
          process.env.PYTHON || 'python',
          ['-B', 'web/local_api.py', key],
          {
            cwd: root,
            timeout: 60000,
            maxBuffer: 64 * 1024 * 1024,
            env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
          },
          (error, out, stderr) => {
            if (error) {
              server.config.logger.warn(stderr || error.message)
              return send(
                503,
                JSON.stringify({ error: 'Python backend unavailable. Check PYTHON and restart Vite.' }),
              )
            }
            try {
              const response = JSON.parse(out.trim().split('\n').at(-1)!)
              send(response.statusCode, response.body)
            } catch {
              send(502, '{"error":"Unexpected Python response."}')
            }
          },
        )
        proc.stdin?.on('error', () => {})
        proc.stdin?.end(body)
      })
    },
  }
}
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, root, 'VITE_'), ...loadEnv(mode, web, 'VITE_') }
  return {
    plugins: [react(), localHandlers()],
    define: { __API_URL__: JSON.stringify(env.VITE_API_BASE_URL || env.VITE_API_URL || '') },
    server: { fs: { allow: [web, resolve(root, 'data/raw/snowfall')] } },
    build: { chunkSizeWarningLimit: 1200 },
  }
})
