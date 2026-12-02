// Owner-only newsletter API, served under /api/newsletter behind the same
// Access check as the editor (worker/index.ts).
//
//   GET  /api/newsletter          counts, past issues and the subscriber list
//   POST /api/newsletter/test     send a post to the signed-in owner only
//   POST /api/newsletter/send     send a post to every confirmed subscriber
//   POST /api/newsletter/remove   delete a subscriber

import type { Env, SendJob } from '../env';
import { db, now } from './db';
import { buildIssue, errorCode, MailError, NotLive, send, siteUrl, UNSUB } from './mail';

const PER_MESSAGE = 25; // recipients per queue message
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

type SendBody = { slug?: string; subject?: string; note?: string; again?: boolean };

export async function handleAdmin(request: Request, env: Env, path: string, owner: { email: string }): Promise<Response> {
  const route = `${request.method} ${path}`;
  try {
    switch (route) {
      case 'GET /api/newsletter':
        return json(await overview(env));
      case 'POST /api/newsletter/test': {
        const body = (await request.json()) as SendBody;
        const issue = await buildIssue(env, body.slug ?? '', body);
        await send(env, {
          to: owner.email,
          subject: `[Test] ${issue.subject}`,
          html: issue.html.replaceAll(UNSUB, `${siteUrl(env)}/newsletter/`),
          text: issue.text.replaceAll(UNSUB, `${siteUrl(env)}/newsletter/`),
        });
        return json({ ok: true, to: owner.email });
      }
      case 'POST /api/newsletter/send':
        return json(await sendIssue(env, (await request.json()) as SendBody));
      case 'POST /api/newsletter/remove': {
        const { id } = (await request.json()) as { id: number };
        const d = await db(env);
        await d.batch([
          d.prepare('DELETE FROM deliveries WHERE subscriber_id = ?').bind(id),
          d.prepare('DELETE FROM subscribers WHERE id = ?').bind(id),
        ]);
        return json({ ok: true });
      }
      default:
        return json({ error: 'Not found.' }, 404);
    }
  } catch (e) {
    if (e instanceof NotLive || e instanceof MailError) return json({ error: e.message }, 400);
    const code = errorCode(e);
    if (code) return json({ error: `Email Sending refused it (${code}). ${(e as Error).message}` }, 502);
    if (e instanceof Error && /isn't set up/.test(e.message)) return json({ error: e.message }, 503);
    throw e;
  }
}

async function overview(env: Env) {
  const ready = { db: !!env.NEWSLETTER_DB, queue: !!env.NEWSLETTER_QUEUE, email: !!env.EMAIL, from: env.NEWSLETTER_FROM_EMAIL ?? '' };
  if (!env.NEWSLETTER_DB) return { ready, counts: {}, issues: [], subscribers: [] };
  const d = await db(env);
  const [counts, issues, subscribers] = await d.batch([
    d.prepare('SELECT status, COUNT(*) AS n FROM subscribers GROUP BY status'),
    d.prepare(`SELECT i.id, i.slug, i.subject, i.created_at, i.total,
        SUM(CASE WHEN x.status = 'sent' THEN 1 ELSE 0 END) AS sent,
        SUM(CASE WHEN x.status = 'failed' THEN 1 ELSE 0 END) AS failed,
        SUM(CASE WHEN x.status = 'queued' THEN 1 ELSE 0 END) AS queued
      FROM issues i LEFT JOIN deliveries x ON x.issue_id = i.id
      GROUP BY i.id ORDER BY i.id DESC LIMIT 50`),
    d.prepare('SELECT id, email, status, created_at, confirmed_at, unsubscribed_at FROM subscribers ORDER BY id DESC LIMIT 1000'),
  ]);
  return {
    ready,
    counts: Object.fromEntries((counts.results as { status: string; n: number }[]).map((r) => [r.status, r.n])),
    issues: issues.results,
    subscribers: subscribers.results,
  };
}

async function sendIssue(env: Env, body: SendBody) {
  if (!env.NEWSLETTER_QUEUE) throw new MailError("The send queue isn't set up on this deployment yet.");
  const d = await db(env);
  const slug = body.slug ?? '';
  const before = await d.prepare('SELECT id, created_at FROM issues WHERE slug = ? ORDER BY id DESC LIMIT 1').bind(slug).first<{ id: number }>();
  if (before && !body.again) return { already: true, error: 'This post has already been sent. Send it again?' };

  const issue = await buildIssue(env, slug, body);
  const ids = (await d.prepare("SELECT id FROM subscribers WHERE status = 'active' ORDER BY id").all<{ id: number }>()).results.map((r) => r.id);
  if (!ids.length) throw new MailError('No confirmed subscribers yet.');

  const row = await d.prepare('INSERT INTO issues (slug, subject, html, text, created_at, total) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
    .bind(slug, issue.subject, issue.html, issue.text, now(), ids.length).first<{ id: number }>();
  const id = row!.id;
  await d.prepare("INSERT INTO deliveries (issue_id, subscriber_id, status, updated_at) SELECT ?, id, 'queued', ? FROM subscribers WHERE status = 'active'")
    .bind(id, now()).run();

  const jobs: { body: SendJob }[] = [];
  for (let i = 0; i < ids.length; i += PER_MESSAGE) jobs.push({ body: { issue: id, ids: ids.slice(i, i + PER_MESSAGE) } });
  for (let i = 0; i < jobs.length; i += 100) await env.NEWSLETTER_QUEUE.sendBatch(jobs.slice(i, i + 100));
  return { ok: true, issue: id, total: ids.length };
}
