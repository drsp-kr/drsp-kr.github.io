/*
  The posts collection: src/content/posts/<slug>.md, written only by
  scripts/sync-posts.mjs from the posts marked public in the vault.

  A small loader of its own rather than glob(), so an empty folder (the usual
  state of the public repository) builds without "no files found" warnings.
  As a second line of defence after the sync script, the build fails if a
  post's rendered HTML holds anything but plain rendered Markdown
  (src/lib/html-guard.ts), and post heading ids get a "section-" prefix so
  they never equal an id of the page itself (main, page-title).
*/
import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { prefixHeadingIds, unsafeHtml } from './lib/html-guard';

const posts = defineCollection({
  loader: {
    name: 'vault-posts',
    async load({ store, parseData, renderMarkdown, generateDigest, config }) {
      const dir = new URL('src/content/posts/', config.root);
      store.clear();
      if (!existsSync(dir)) return;
      for (const name of readdirSync(dir).filter((n) => n.endsWith('.md')).sort()) {
        const id = name.slice(0, -3);
        const file = new URL(name, dir);
        const text = readFileSync(file, 'utf8');
        const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
        if (!m) throw new Error(`${name}: no frontmatter; run node scripts/sync-posts.mjs`);
        const data = await parseData({ id, data: parse(m[1]), filePath: fileURLToPath(file) });
        const rendered = await renderMarkdown(m[2], { fileURL: file });
        const problem = unsafeHtml(rendered.html);
        if (problem) throw new Error(`${name}: the rendered post is not safe to publish: ${problem}`);
        rendered.html = prefixHeadingIds(rendered.html);
        store.set({ id, data, body: m[2], rendered, digest: generateDigest(text) });
      }
    },
  },
  schema: z.object({
    title: z.string().min(1),
    /** the <title> search results show, when it differs from the title on the page */
    searchTitle: z.string().min(1).max(70).optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    lang: z.enum(['en', 'ko']),
    summary: z.string().min(1).max(200),
    /** cite: dissertation puts the dissertation's How to cite box above the post */
    cite: z.literal('dissertation').optional(),
  }),
});

export const collections = { posts };
