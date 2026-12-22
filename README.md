# jeffersonlam.me

My personal site: writing, photos, and notes on things I build. Built with [Astro](https://astro.build) as a static site and hosted on Cloudflare Workers.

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

Entries with `category: Experiments` get the address `/experiments/my-thing/` instead of `/building/my-thing/`. They're still listed on the Building page.

Live demos are Astro components in `src/components/demos/`. Until there's at least one entry, the home page and Building page show "Coming soon."

## Editor (/admin)

You can also write posts and add photos from the site itself at **jeffersonlam.me/admin**. Only you can open it.

- **New post** opens a form: title, date, address, a one-line description, the text (Markdown) and an optional photo grid. Leave the grid empty for a regular post; add photos and it becomes a photo article.
- **Insert image** puts a picture inside the text. **Add photos** (or dropping photos on the page) adds them to the grid, where you can caption, reorder and remove them.
- Photos are shrunk to 2400px on the long side in your browser before upload, and their location data is removed.
- **Save** makes one commit to `main`, so the site redeploys and the change is live in a minute or two. Tick **Draft** to save without publishing. Cmd/Ctrl+S saves too.
- Editing a post you wrote by hand works the same way. Building entries (MDX with live demos) are still written in the repo.

How it's locked: Cloudflare Access only lets your email through to `/admin` and `/api`, and the Worker (`worker/`) checks Access's signed token again before doing anything. If anything is missing or misconfigured, the editor refuses every request.

### One-time setup

1. **GitHub token.** At [github.com/settings/personal-access-tokens/new](https://github.com/settings/personal-access-tokens/new), make a fine-grained token: *Only select repositories* → `personal`; *Repository permissions* → **Contents: Read and write**. Copy it.
2. **Cloudflare Access.** In the Cloudflare dashboard open **Zero Trust** (the first time, pick a team name and the Free plan). Go to **Access → Applications → Add an application → Self-hosted**:
   - Name: `Site editor`. Add two public hostnames: `jeffersonlam.me` with path `admin`, and `jeffersonlam.me` with path `api`.
   - Policy: action **Allow**, include **Emails** → your email. One-time PIN login works out of the box.
   - After saving, copy the application's **Audience (AUD) tag**. Your team domain is under **Settings** (`<team>.cloudflareaccess.com`).
3. **Worker secrets.** In **Workers & Pages → personal → Settings → Variables and Secrets**, add these as type **Secret**:
   - `GITHUB_TOKEN`: the token from step 1
   - `ACCESS_TEAM_DOMAIN`: e.g. `myteam.cloudflareaccess.com`
   - `ACCESS_AUD`: the AUD tag
   - `OWNER_EMAIL`: your email (a second lock on top of the Access policy)
4. Open jeffersonlam.me/admin, sign in with the emailed code, and write.

To try the editor locally: `npm run build`, then put `DEV_SKIP_AUTH=true` and a `GITHUB_TOKEN` in `.dev.vars` and run `npx wrangler dev`. Saving commits to the branch in `GITHUB_BRANCH`.

## Deploy (Cloudflare Workers)

The site deploys as a Cloudflare Worker that serves the static files in `dist/`, plus the editor's small API in `worker/` (configured in `wrangler.jsonc`).

1. In the Cloudflare dashboard, go to **Workers & Pages → Create → Import a repository** and pick this repository.
2. Build command `npm run build`, deploy command `npx wrangler deploy`, root directory `/`.
3. The Worker's name in Cloudflare must match `"name"` in `wrangler.jsonc` (currently `personal`). Change one of them if they differ.
4. Under the Worker's **Settings → Domains & Routes**, add the custom domain `jeffersonlam.me`. Because the domain is already on Cloudflare, DNS is set up for you.

Every push to `main` deploys automatically.
