import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Carrega as variáveis de ambiente injetadas pelo Docker ou sistema operacional
  const env = loadEnv(mode, process.cwd(), '')
  const apiProxyTarget = env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8000'
  const balcEmbedUrl = (env.VITE_BALC_EMBED_URL || 'http://localhost:5174/balc-embed.js').trim()

  const apiProxy = {
    '/api': {
      target: apiProxyTarget,
      changeOrigin: true,
    },
  }

  return {
    plugins: [
      react(),
      {
        name: 'inject-balc-embed-url',
        transformIndexHtml: {
          order: 'pre',
          handler(html) {
            return html.replace('%VITE_BALC_EMBED_URL%', balcEmbedUrl)
          },
        },
      },
    ],
    server: {
      proxy: apiProxy,
    },
    preview: {
      host: true,
      allowedHosts: true,
      proxy: apiProxy,
    },
  }
})