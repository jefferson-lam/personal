// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import { satteri } from '@astrojs/markdown-satteri';

/**
 * Photos written inside a post's text get a srcset sized to the text column
 * (540px wide), so a phone or laptop downloads a ~540–1620px file instead of
 * the full original. Runs before Astro optimizes the image, which reads these.
 */
const responsivePostImages = {
  name: 'responsive-post-images',
  element: {
    filter: ['img'],
    /** @param {any} node @param {any} ctx */
    visit(node, ctx) {
      if ('sizes' in (node.properties ?? {})) return;
      ctx.setProperty(node, 'widths', [540, 1080, 1620]);
      ctx.setProperty(node, 'sizes', '(min-width: 760px) 540px, calc(100vw - 32px)');
    },
  },
};

export default defineConfig({
  site: 'https://jeffersonlam.me',
  integrations: [mdx()],
  trailingSlash: 'ignore',
  // The stylesheet is ~3 KB: inlining it saves a render-blocking request on every page.
  build: { inlineStylesheets: 'always' },
  markdown: {
    shikiConfig: { theme: 'github-light' },
    processor: satteri({ hastPlugins: [responsivePostImages] }),
  },
});
