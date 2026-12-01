import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

// "kyoto/index.md" and "kyoto.md" both become the id "kyoto".
const idFromPath = ({ entry }: { entry: string }) =>
  entry.replace(/\/index\.mdx?$/, '').replace(/\.mdx?$/, '');

const writing = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/writing', generateId: idFromPath }),
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      date: z.coerce.date(),
      description: z.string(),
      draft: z.boolean().default(false),
      // A photo article lists its pictures here; they show as a full-width grid.
      photos: z
        .array(z.object({ src: image(), caption: z.string().optional() }))
        .optional(),
    }),
});

const building = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/building', generateId: idFromPath }),
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    description: z.string(),
    // Column it appears under on the Building page, e.g. Interaction, Web, Tools.
    category: z.string(),
    status: z.enum(['sketch', 'working', 'shipped']).optional(),
    draft: z.boolean().default(false),
  }),
});

export const collections = { writing, building };
