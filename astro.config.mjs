// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';

export default defineConfig({
  site: 'https://jeffersonlam.me',
  integrations: [mdx()],
  trailingSlash: 'ignore',
  markdown: {
    shikiConfig: { theme: 'github-light' },
  },
});
