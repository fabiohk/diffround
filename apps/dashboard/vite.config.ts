import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  base: './',
  plugins: [
    svelte(),
    {
      name: 'offline-engine',
      transformIndexHtml() {
        return [
          {
            tag: 'meta',
            attrs: { name: 'diffround-engine', content: readFileSync('engine.wasm', 'base64') },
            injectTo: 'head',
          },
        ];
      },
    },
  ],
});
