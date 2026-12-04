// The site is static files in dist/. This Worker only runs first for /admin,
// /api and /newsletter (see run_worker_first in wrangler.jsonc); everything
// else is served straight from the static assets. It also consumes the
// newsletter's send queue.

import { authenticate } from './auth';
import type { Env, SendJob } from './env';
import { GitHub, GitHubError } from './github';
import { handleAdmin as newsletterAdmin } from './newsletter/admin';
import { handlePublic as newsletterPublic } from './newsletter/public';
import { handleQueue as newsletterQueue } from './newsletter/queue';
import { deletePost, listPosts, readImage, readPost, savePost } from './posts';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });

const DENIED = `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Not here</title>
<body style="margin:0;background:#efebe4;color:#2c2a26;font:14px/1.65 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh">
<p>This part of the site is only for its owner. <a href="/" style="color:inherit">Back to the site</a></p>`;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    // Newsletter sign-up, confirm and unsubscribe: public, no owner check.
    if (path === '/newsletter' || path.startsWith('/newsletter/')) return newsletterPublic(request, env, url);
    const isApi = path.startsWith('/api/');
    const isAdmin = path === '/admin' || path.startsWith('/admin/');
    if (!isApi && !isAdmin) return env.ASSETS.fetch(request);

    const owner = await authenticate(request, env);
    if (!owner) {
      return isApi
        ? json({ error: 'Only the site owner can do this.' }, 401)
        : new Response(DENIED, { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    }

    if (isAdmin) {
      const res = await env.ASSETS.fetch(request);
      const out = new Response(res.body, res);
      out.headers.set('Cache-Control', 'no-store');
      out.headers.set('X-Robots-Tag', 'noindex');
      out.headers.set('X-Frame-Options', 'DENY');
      return out;
    }

    // Writes must come from the editor page itself.
    if (request.method !== 'GET' && request.headers.get('Origin') !== url.origin) {
      return json({ error: 'Bad origin.' }, 403);
    }

    if (path === '/api/newsletter' || path.startsWith('/api/newsletter/')) {
      try {
        return await newsletterAdmin(request, env, path, owner);
      } catch (e) {
        console.error(e);
        return json({ error: e instanceof Error ? e.message : 'Something went wrong.' }, 500);
      }
    }

    try {
      const gh = new GitHub(env);
      const route = `${request.method} ${path}`;
      switch (route) {
        case 'GET /api/session':
          return json({ email: owner.email, repo: env.GITHUB_REPO, branch: env.GITHUB_BRANCH });
        case 'GET /api/posts':
          return json(await listPosts(env, gh, url.origin));
        case 'GET /api/post':
          return json(await readPost(gh, url.searchParams.get('file') ?? ''));
        case 'GET /api/image':
          return await readImage(gh, url.searchParams.get('path') ?? '', url.searchParams.get('sha'), ctx);
        case 'POST /api/save': {
          const form = await request.formData();
          const meta = JSON.parse(String(form.get('meta') ?? '{}'));
          const uploads = form.getAll('upload').filter((f): f is File => typeof f !== 'string');
          return json(await savePost(gh, meta, uploads));
        }
        case 'POST /api/delete': {
          const { file, sha } = (await request.json()) as { file: string; sha?: string };
          return json(await deletePost(gh, file, sha));
        }
        default:
          return json({ error: 'Not found.' }, 404);
      }
    } catch (e) {
      if (e instanceof GitHubError) return json({ error: e.message }, e.status >= 400 && e.status < 600 ? e.status : 500);
      console.error(e);
      return json({ error: e instanceof Error ? e.message : 'Something went wrong.' }, 500);
    }
  },

  async queue(batch: MessageBatch<SendJob>, env: Env): Promise<void> {
    await newsletterQueue(batch, env);
  },
} satisfies ExportedHandler<Env, SendJob>;
