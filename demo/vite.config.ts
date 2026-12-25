import { defineConfig } from 'vite'

// The demo draws the sources, as an app's bundler draws the built package. Run it: npm run demo
export default defineConfig({ server: { port: 5192, strictPort: true } })
