# jeffersonlam.me

My personal site: writing, photos, and notes on things I build. Built with [Astro](https://astro.build) as a static site and hosted on Cloudflare Pages.

## Run it locally

```sh
npm install
npm run dev      # http://localhost:4321, drafts included
npm run build    # static site in dist/
```

## Change the basics

Name, intro lines, clock time zone, footer links and how many entries the home page shows all live in [`src/site.ts`](src/site.ts).

## Add a post

Create `src/content/writing/my-post.md`:

```md
---
title: My post
date: 2026-12-01
description: One line that shows under the title on the home page.
---

Write here. Images sit next to the file: ![Alt text](./my-image.jpg)
```

Add `draft: true` to keep it off the live site. It still shows in `npm run dev`.

## Add a photo article

Make a folder with an `index.md` and the photos next to it, for example `src/content/writing/kyoto/`:

```md
---
title: Kyoto
date: 2026-11-29
description: Photos from late November.
photos:
  - src: ./arashiyama.jpg
    caption: Arashiyama, early morning
  - src: ./maples.jpg
---

A sentence or two to set the scene. The photos show as a full-width grid below.
```

Photos are resized and converted at build time, so you can drop in full-size JPEGs. `Stuff` (`src/content/writing/stuff/`) is a photo article like any other; its placeholder images are meant to be replaced.

## Add a Building entry

Create `src/content/building/my-thing.mdx`:

```mdx
---
title: My thing
date: 2026-12-01
description: One line about it.
category: Interaction   # column on the Building page
status: working         # sketch, working or shipped (optional)
---
import Demo from '../../components/Demo.astro';
import MyThing from '../../components/demos/MyThing.astro';

Why I built it.

<Demo>
  <MyThing />
</Demo>

How it works.
```

Live demos are Astro components in `src/components/demos/`. Until there's at least one entry, the home page and Building page show "Coming soon."

## Deploy (Cloudflare Workers)

The site deploys as a Cloudflare Worker that serves the static files in `dist/` (configured in `wrangler.jsonc`).

1. In the Cloudflare dashboard, go to **Workers & Pages → Create → Import a repository** and pick this repository.
2. Build command `npm run build`, deploy command `npx wrangler deploy`, root directory `/`.
3. The Worker's name in Cloudflare must match `"name"` in `wrangler.jsonc` (currently `personal`). Change one of them if they differ.
4. Under the Worker's **Settings → Domains & Routes**, add the custom domain `jeffersonlam.me`. Because the domain is already on Cloudflare, DNS is set up for you.

Every push to `main` deploys automatically.
