import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'middleware' }),
  build: { inlineStylesheets: 'never' },
  vite: { build: { assetsInlineLimit: 0, cssMinify: false } },
  devToolbar: { enabled: false },
  security: { checkOrigin: true },
});
