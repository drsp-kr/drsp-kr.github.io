// @ts-check
import { rmSync } from 'node:fs';
import { satteri } from '@astrojs/markdown-satteri';
import { defineConfig } from 'astro/config';

// https://astro.build/config
export default defineConfig({
  site: 'https://sinmyungpark.com',
  markdown: {
    // Posts publish exactly what was typed; the
    // site's own prose in src/content/prose carries its typographic quotes
    // and apostrophes as characters.
    processor: satteri({ features: { smartPunctuation: false } }),
    // Code in posts is set plainly in the platform monospace face on the row tint
    // (src/styles/post.css): a highlighter would add colour literals.
    syntaxHighlight: false,
  },
  // The motion script (src/scripts/motion.ts, about 6KB) stays inline in each
  // page, as before it grew past Vite's 4KB default: no extra request, and no
  // state in which the page's inline scripts ran but the module never arrived.
  vite: { build: { assetsInlineLimit: 10240 } },
  integrations: [
    {
      // public/posts/.sync-posts-owned marks the folder the post sync owns
      // (scripts/sync-posts.mjs); it is a tool file, so it never ships
      name: 'drop-sync-marker',
      hooks: {
        'astro:build:done': ({ dir }) => {
          rmSync(new URL('posts/.sync-posts-owned', dir), { force: true });
        },
      },
    },
  ],
});
