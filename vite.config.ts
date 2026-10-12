import {defineConfig, loadEnv} from 'vite';

// Root for desktop/localhost; /<repo>/ is injected by the manual Pages workflow.
export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', 'VITE_');
  return {
    base: env.VITE_PUBLIC_BASE || '/',
    server: { port: 1420, strictPort: true, host: '127.0.0.1' },
    clearScreen: false,
  };
});
