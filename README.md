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

## Newsletter

The site sends new posts to an email list itself, with no newsletter service in between. Sign-up boxes sit on the home page, under each post and at **/newsletter**.

- **Signing up** sends a confirmation email. Nobody is on the list until they click it and press **Confirm** (double opt-in).
- **Sending**: open **jeffersonlam.me/admin → Newsletter**, pick a post that's live, optionally change the subject or add a note above it, and press **Send a test to me**. Once the test looks right, **Send to N subscribers** unlocks. The email is the post as it appears on the site.
- **Unsubscribing** is one click from every email: a link at the bottom, plus the `List-Unsubscribe` headers that put an "Unsubscribe" button in Gmail and Apple Mail.
- The admin page shows each send's progress and failures, and the subscriber list. You can remove people there.

How it works: subscribers live in a Cloudflare D1 database (`newsletter`). A send queues the recipients in batches of 25 on a Cloudflare Queue (`newsletter`); the Worker works through them and emails each person individually through Cloudflare Email Sending, so everyone gets their own unsubscribe link. Each delivery is recorded, so a retried batch never emails anyone twice, and rate limits or the daily quota just pause sending until later. Code is in `worker/newsletter/`.

### One-time setup

1. **Workers Paid plan** ($5/month). Email Sending on the free plan only delivers to your own verified addresses. Paid includes 3,000 emails a month, then $0.35 per 1,000. Upgrade under **Workers & Pages → Plans**.
2. **Onboard the domain for sending.** In the Cloudflare dashboard go to **Compute → Email Service → Email Sending → Onboard Domain** and pick `jeffersonlam.me`. Let it add the DNS records (SPF and DKIM on a `cf-bounce` subdomain, and a DMARC record if you don't have one). Records usually take 5 to 15 minutes. If some other service also sends mail as `@jeffersonlam.me`, check its DMARC policy first: Cloudflare adds a strict `p=reject` one when there isn't any.
3. **Deploy.** Merging this deploys as usual. The first deploy creates the `newsletter` D1 database and queue by itself. If the build log says it couldn't (missing permission), create them by hand with exactly those names: **Storage & Databases → D1 → Create** (`newsletter`) and **Queues → Create** (`newsletter`), then retry the deploy. The tables create themselves on first use.
4. **Try it.** Sign up on the site with your own address, confirm, then send a test from /admin → Newsletter.

The from address is `newsletter@jeffersonlam.me` with the name "Jefferson Lam" (`NEWSLETTER_FROM_EMAIL` and `NEWSLETTER_FROM_NAME` in `wrangler.jsonc`; the address also appears under `send_email`). To have replies go somewhere you read, add a variable `NEWSLETTER_REPLY_TO` with your address. Nothing here needs a secret.

Worth knowing:

- Email Sending is in beta, and new accounts start with a small daily quota that grows with good sending. A send bigger than the day's quota finishes the next day by itself. Cloudflare has a form to request higher limits.
- Cloudflare's docs pitch Email Sending at transactional mail. A confirmed opt-in list with one-click unsubscribe is the well-behaved version of bulk mail, but keep complaint rates low, and expect Cloudflare to have a say if that changes.
- Hard bounces are suppressed by Cloudflare and show as failed in the admin page.
- Previews (branch builds) have no database, queue or email binding, so they can't touch the list or send.
- Locally, `npx wrangler dev` (after `npm run build`) uses a local database and writes emails to `.wrangler/tmp/email/` instead of sending them.

## Deploy (Cloudflare Workers)

The site deploys as a Cloudflare Worker that serves the static files in `dist/`, plus the editor's small API in `worker/` (configured in `wrangler.jsonc`).

1. In the Cloudflare dashboard, go to **Workers & Pages → Create → Import a repository** and pick this repository.
2. Build command `npm run build`, deploy command `npx wrangler deploy`, root directory `/`.
3. The Worker's name in Cloudflare must match `"name"` in `wrangler.jsonc` (currently `personal`). Change one of them if they differ.
4. Under the Worker's **Settings → Domains & Routes**, add the custom domain `jeffersonlam.me`. Because the domain is already on Cloudflare, DNS is set up for you.

Every push to `main` deploys automatically.
