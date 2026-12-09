import {defineConfig, loadEnv} from 'vite';
import pkg from './package.json';

const version = pkg.version;

// Root for desktop/localhost; /<repo>/ is injected by the manual Pages workflow.
export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', 'VITE_');
  return {
    base: env.VITE_PUBLIC_BASE || '/',
    server: { port: 1420, strictPort: true, host: '127.0.0.1' },
    clearScreen: false,
    define: { __APP_VERSION__: JSON.stringify(version) },
    // stats.html is the public usage page, published next to the web app.
    build: { rollupOptions: { input: { main: 'index.html', stats: 'stats.html' } } },
  };
});
