import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // Reads Lendly/.env.local (written by `neon env pull`) plus the process env (CI).
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const authUrl = env.VITE_NEON_AUTH_URL || env.NEON_AUTH_BASE_URL || '';
  return {
    root: 'web',
    base: './',
    // Only these two public values reach browser code. Never add secrets here.
    define: {
      'import.meta.env.VITE_NEON_AUTH_URL': JSON.stringify(authUrl),
      'import.meta.env.VITE_API_URL': JSON.stringify(env.VITE_API_URL || '')
    },
    build: { outDir: '../dist', emptyOutDir: true, target: 'es2022' },
    server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:8080' }, fs: { allow: ['..'] } }
  };
});
