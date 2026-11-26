import { defineConfig } from 'vite';

// DEPLOY_TARGET is the only thing that differs between hosts (DESIGN.md §4.1): it sets the base path.
const target = process.env.DEPLOY_TARGET ?? 'local';
const base = target === 'github' ? '/fantasy-war-room/' : '/';

// Cloudflare Pages sends these from public/_headers; GitHub Pages cannot. COI=1 makes `vite preview` behave like
// Cloudflare so both smaltdb modes can be tested locally.
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};
const headers = process.env.COI === '1' ? isolationHeaders : {};

export default defineConfig({
  base,
  root: 'test/discovery/harness',
  build: { outDir: '../../../dist/harness', emptyOutDir: true, target: 'es2022' },
  worker: { format: 'es' },
  server: { headers },
  preview: { headers, port: Number(process.env.PORT ?? 4173), strictPort: true },
});
