// Reading and writing posts in src/content/writing.
//
// Layout, same as writing by hand (see README):
//   hello.md                 a post without images of its own
//   kyoto/index.md           a post or photo article, images next to it
//   kyoto/arashiyama.jpg
// New posts from the editor are always folders, so images have a home.

import { parse, stringify } from 'yaml';
import type { Env } from './env';
import { GitHub, GitHubError, type Change, type TreeEntry } from './github';

export const WRITING = 'src/content/writing';
const MAX_UPLOADS = 40; // keeps a save under the Worker's subrequest limit

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const IMAGE_NAME = /^[a-z0-9][a-z0-9._-]{0,80}\.(jpe?g|png|webp|gif|avif)$/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif|svg)$/i;
const MD = /\.mdx?$/;
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/;

type Photo = { src: string; caption?: string };
type Data = { title: string; date: string; description: string; draft?: boolean; photos?: Photo[]; [k: string]: unknown };

export type ListItem = { file: string; sha: string; title: string; date: string; draft: boolean; photos: number; live: boolean };

const bad = (msg: string, status = 400) => new GitHubError(status, msg);

export function splitFrontmatter(text: string): { data: Record<string, unknown>; body: string } {
  const m = FRONTMATTER.exec(text);
  if (!m) return { data: {}, body: text };
  const data = (parse(m[1]) ?? {}) as Record<string, unknown>;
  return { data, body: m[2].replace(/^\r?\n/, '') };
}

const dateString = (v: unknown) => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v ?? '').slice(0, 10);
};

const dirOf = (file: string) => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '');
const isFolderPost = (file: string) => /(^|\/)index\.mdx?$/.test(file);

/** Resolve a relative reference written inside `file` to a path in the writing folder. */
function resolve(file: string, ref: string): string | null {
  if (!/^\.\.?\//.test(ref)) return null; // absolute or external: not ours to check
  const parts = dirOf(file).split('/').filter(Boolean);
  for (const seg of ref.split(/[?#]/)[0].split('/')) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..') { if (!parts.length) return null; parts.pop(); } else parts.push(decodeURIComponent(seg));
  }
  return parts.join('/');
}

// Image references in Markdown bodies: ![alt](ref "title") and <img src="ref">.
const REF = /(!\[[^\]]*\]\()(<?)([^)\s>]+)|(<img\b[^>]*?\bsrc=["'])([^"']+)/g;
function imageRefs(body: string): string[] {
  const out: string[] = [];
  for (const m of body.matchAll(REF)) out.push(m[3] ?? m[5]);
  return out;
}
function rewriteRefs(body: string, fn: (ref: string) => string) {
  return body.replace(REF, (all, a, lt, ref, b, src) => (a ? `${a}${lt}${fn(ref)}` : `${b}${fn(src)}`));
}

export async function listPosts(env: Env, gh: GitHub, origin: string): Promise<ListItem[]> {
  // The tree at the branch tip and the list built with the site, side by side.
  const [tree, built] = await Promise.all([
    gh.listDir(null, WRITING),
    // Built with the site, so it lists what is live. Anything newer is read from GitHub.
    env.ASSETS.fetch(new Request(`${origin}/admin/posts.json`))
      .then((res) => (res.ok ? res.json() : {}))
      .catch(() => ({})) as Promise<Record<string, { sha: string; title: string; date: string; draft: boolean; photos: number }>>,
  ]);

  let reads = 0;
  const items = await Promise.all(
    tree
      .filter((e) => e.type === 'blob' && MD.test(e.path))
      .map(async (e): Promise<ListItem> => {
        const b = built[e.path];
        if (b && b.sha === e.sha) {
          return { file: e.path, sha: e.sha, title: b.title, date: b.date, draft: b.draft, photos: b.photos, live: true };
        }
        if (reads++ < 25) {
          const { data } = splitFrontmatter(await gh.readText(e.sha));
          return {
            file: e.path, sha: e.sha, live: false,
            title: String(data.title ?? e.path), date: dateString(data.date),
            draft: data.draft === true, photos: Array.isArray(data.photos) ? data.photos.length : 0,
          };
        }
        return { file: e.path, sha: e.sha, title: e.path, date: '', draft: false, photos: 0, live: false };
      }),
  );
  return items.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
}

export async function readPost(gh: GitHub, file: string) {
  const gone = () => bad('That post no longer exists.', 404);
  if (!MD.test(file) || file.split('/').some((s) => s === '' || s === '.' || s === '..')) throw gone();
  const folder = isFolderPost(file);
  const dir = dirOf(file);
  // The post and (for folder posts) the folder beside it, fetched together.
  const [doc, listing] = await Promise.all([
    gh.readFile(`${WRITING}/${file}`),
    folder ? gh.listFolder(`${WRITING}/${dir}`) : Promise.resolve([]),
  ]).catch((e) => {
    throw e instanceof GitHubError && e.status === 404 ? gone() : e;
  });
  const { data, body } = splitFrontmatter(doc.text);
  // Images that live in this post's own folder, with their blob shas so the
  // editor's previews can be cached for good.
  const imageFiles = listing.filter((e) => e.type === 'file' && IMAGE_EXT.test(e.name));
  return {
    file, sha: doc.sha, dir: folder ? dir : '',
    images: imageFiles.map((e) => e.name),
    imageShas: Object.fromEntries(imageFiles.map((e) => [e.name, e.sha])),
    slug: folder ? dir.split('/').pop()! : file.replace(MD, '').split('/').pop()!,
    data: { ...data, date: dateString(data.date) }, body,
  };
}

type SaveMeta = {
  file?: string; // the post being edited, if any
  sha?: string; // its blob sha when it was opened
  slug: string;
  title: string;
  date: string;
  description: string;
  draft: boolean;
  body: string;
  photos?: Photo[]; // present for photo articles
  remove?: string[]; // images in the post's folder to delete
};

export async function savePost(gh: GitHub, meta: SaveMeta, uploads: File[]) {
  const slug = (meta.slug ?? '').trim();
  const title = (meta.title ?? '').trim();
  if (!SLUG.test(slug)) throw bad('The address can only use lowercase letters, numbers and dashes.');
  if (!title) throw bad('Give it a title.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date ?? '') || isNaN(Date.parse(meta.date))) throw bad('Pick a date.');
  if (uploads.length > MAX_UPLOADS) throw bad(`Add at most ${MAX_UPLOADS} images per save.`);
  const uploadNames = new Set<string>();
  for (const f of uploads) {
    if (!IMAGE_NAME.test(f.name)) throw bad(`Unsupported image name: ${f.name}`);
    if (uploadNames.has(f.name)) throw bad(`Two images are named ${f.name}.`);
    uploadNames.add(f.name);
  }

  const head = await gh.head();
  const tree = await gh.listDir(head.commit, WRITING);
  const blobs = new Map(tree.filter((e) => e.type === 'blob').map((e) => [e.path, e] as [string, TreeEntry]));

  // Where the post lives now, and where it will live.
  let original: { file: string; folder: boolean; data: Record<string, unknown> } | null = null;
  if (meta.file) {
    const entry = blobs.get(meta.file);
    if (!entry || !MD.test(meta.file)) throw bad('That post no longer exists. Reload the list.', 409);
    if (meta.sha && entry.sha !== meta.sha) throw bad('This post changed since you opened it. Reload it and try again.', 409);
    original = { file: meta.file, folder: isFolderPost(meta.file), data: splitFrontmatter(await gh.readText(entry.sha)).data };
  }
  const ext = original?.file.endsWith('.mdx') ? 'mdx' : 'md';
  const parent = original ? dirOf(original.folder ? dirOf(original.file) : original.file) : '';
  const base = parent ? `${parent}/${slug}` : slug;
  const folder = !original || original.folder || uploads.length > 0 || Boolean(meta.photos?.length);
  const target = folder ? `${base}/index.${ext}` : `${base}.${ext}`;
  const oldDir = original?.folder ? dirOf(original.file) : null;

  if (target !== original?.file) {
    const taken = [...blobs.keys()].some(
      (p) => p !== original?.file && (p === `${base}.md` || p === `${base}.mdx` || (p.startsWith(`${base}/`) && dirOf(original?.file ?? '') !== base)),
    );
    if (taken) throw bad(`Something already lives at /writing/${slug}/. Pick another address.`, 409);
  }

  const changes: Change[] = [];
  const files = new Map([...blobs].map(([p, e]) => [p, e.sha])); // final state, for checks
  const put = (path: string, c: Change) => {
    const prev = changes.findIndex((x) => x.path === path); // last change to a path wins
    if (prev >= 0) changes.splice(prev, 1);
    changes.push(c);
    if ('delete' in c) files.delete(path); else files.set(path, 'sha' in c ? c.sha : 'new');
  };

  // Moving a folder post to a new address: carry its images along.
  if (oldDir && oldDir !== base) {
    for (const [p, e] of blobs) {
      if (!p.startsWith(`${oldDir}/`) || p === original!.file) continue;
      const moved = `${base}/${p.slice(oldDir.length + 1)}`;
      put(moved, { path: moved, sha: e.sha });
      put(p, { path: p, delete: true });
    }
  }
  if (original && original.file !== target) put(original.file, { path: original.file, delete: true });

  // Removing images the editor dropped (never ones the post still uses).
  const imgDir = folder ? base : null;
  let body = (meta.body ?? '').replace(/\r\n/g, '\n');
  let photos = meta.photos?.map((p) => ({ src: p.src, ...(p.caption?.trim() ? { caption: p.caption.trim() } : {}) }));

  // A single-file post that just got its own folder: keep its relative links working.
  if (original && !original.folder && folder) {
    const fix = (ref: string) =>
      /^\.\.?\//.test(ref) && !(ref.startsWith('./') && uploadNames.has(ref.slice(2))) ? `../${ref.replace(/^\.\//, '')}` : ref;
    body = rewriteRefs(body, fix);
    photos = photos?.map((p) => ({ ...p, src: fix(p.src) }));
  }

  for (const f of uploads) {
    const path = `${imgDir}/${f.name}`;
    put(path, { path, sha: await gh.uploadBlob(await f.arrayBuffer()) });
  }

  const used = new Set([...imageRefs(body), ...(photos ?? []).map((p) => p.src)].map((r) => resolve(target, r)).filter(Boolean));
  for (const name of meta.remove ?? []) {
    if (!imgDir || !IMAGE_NAME.test(name)) continue;
    const path = `${imgDir}/${name}`;
    if (files.has(path) && !used.has(path)) put(path, { path, delete: true });
  }

  // Every image the post points at must exist, or the site build would fail.
  for (const ref of [...imageRefs(body), ...(photos ?? []).map((p) => p.src)]) {
    const path = resolve(target, ref);
    if (path && IMAGE_EXT.test(path) && !files.has(path)) throw bad(`Missing image: ${ref}`);
  }

  // Keep any frontmatter fields the editor doesn't know about.
  const { title: _t, date: _d, description: _ds, draft: _dr, photos: _p, ...rest } = (original?.data ?? {}) as Data;
  const data: Record<string, unknown> = { title, date: meta.date, description: (meta.description ?? '').trim(), ...rest };
  if (meta.draft) data.draft = true;
  if (photos?.length) data.photos = photos;
  const text = `---\n${stringify(data, { lineWidth: 0 }).trimEnd()}\n---\n\n${body.trim()}\n`;
  put(target, { path: target, content: text });

  const verb = !original ? 'Add' : original.file !== target ? 'Move' : 'Update';
  const commit = await gh.commit(
    head,
    changes.map((c) => ({ ...c, path: `${WRITING}/${c.path}` })),
    `${verb} "${title}" from the site editor`,
  );
  return { file: target, slug, url: `/writing/${target.replace(/(\/index)?\.mdx?$/, '')}/`, commit: commit.html_url };
}

export async function deletePost(gh: GitHub, file: string, sha?: string) {
  const head = await gh.head();
  const tree = await gh.listDir(head.commit, WRITING);
  const entry = tree.find((e) => e.type === 'blob' && e.path === file);
  if (!entry || !MD.test(file)) throw bad('That post no longer exists.', 404);
  if (sha && entry.sha !== sha) throw bad('This post changed since you opened it. Reload it and try again.', 409);
  const { data } = splitFrontmatter(await gh.readText(entry.sha));
  const dir = isFolderPost(file) ? dirOf(file) : null;
  const paths = dir ? tree.filter((e) => e.type === 'blob' && e.path.startsWith(`${dir}/`)).map((e) => e.path) : [file];
  const commit = await gh.commit(
    head,
    paths.map((p) => ({ path: `${WRITING}/${p}`, delete: true as const })),
    `Delete "${String(data.title ?? file)}" from the site editor`,
  );
  return { commit: commit.html_url };
}

const IMAGE_TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', svg: 'image/svg+xml' };
const SHA = /^[0-9a-f]{40}$/;

/**
 * Raw image from the repo, for previews of photos that aren't deployed yet.
 * With `sha` (the file's blob id, which names its exact bytes) the image is
 * kept in Cloudflare's edge cache and the browser's cache for good, so a post
 * reopened in the editor shows its photos at once.
 */
export async function readImage(gh: GitHub, path: string, sha: string | null, ctx?: ExecutionContext) {
  if (!IMAGE_EXT.test(path) || path.split('/').some((s) => s === '..' || s === '')) throw bad('Not an image.', 404);
  const type = IMAGE_TYPES[path.split('.').pop()!.toLowerCase()];
  const headers = (cache: string) => ({
    'Content-Type': type, 'Cache-Control': cache,
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'X-Content-Type-Options': 'nosniff',
  });
  if (!sha || !SHA.test(sha)) {
    const res = await gh.readRaw(`${WRITING}/${path}`);
    return new Response(res.body, { headers: headers('private, max-age=300') });
  }
  // Keyed by content alone; this host is never served, it only names the entry.
  const key = new Request(`https://editor-image-cache.invalid/${sha}`);
  const cache = typeof caches !== 'undefined' ? (caches as unknown as { default: Cache }).default : null;
  let bytes = await cache?.match(key);
  if (!bytes) {
    const res = await gh.readBlobRaw(sha);
    bytes = new Response(await res.arrayBuffer(), { headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } });
    if (cache) {
      const put = cache.put(key, bytes.clone()).catch(() => {});
      if (ctx) ctx.waitUntil(put); else await put;
    }
  }
  return new Response(bytes.body, { headers: headers('private, max-age=31536000, immutable') });
}
