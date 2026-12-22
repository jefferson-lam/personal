// Public newsletter routes: sign up, confirm (double opt-in) and unsubscribe.
//
//   POST /newsletter/subscribe        email → sends a confirmation email
//   GET  /newsletter/confirm?t=…      page with a "Confirm" button
//   POST /newsletter/confirm          t → subscribed
//   GET  /newsletter/unsubscribe?t=…  page with an "Unsubscribe" button
//   POST /newsletter/unsubscribe?t=…  unsubscribed; also the one-click
//                                     List-Unsubscribe-Post from mail apps
//
// Confirming and unsubscribing take a button press rather than happening on
// GET, because mail scanners open links in emails on their own.
// The pages are the static /newsletter/ page with one state block shown.

import type { Env } from '../env';
import { byEmail, byToken, db, newToken, NotSetUp, now, validToken } from './db';
import { confirmEmail, MailError, send } from './mail';

type State = 'signup' | 'check' | 'confirm' | 'confirmed' | 'unsubscribe' | 'unsubscribed' | 'invalid' | 'error';

const EMAIL = /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]{2,}$/;
const RESEND_AFTER = 10 * 60; // seconds before a second confirmation email to the same address
const CONFIRM_FOR = 7 * 24 * 3600; // confirmation links work for a week
const MAX_CONFIRMS_PER_HOUR = 30; // across everyone; stops the form being used to spam people

async function page(env: Env, state: State, o: { token?: string; message?: string; status?: number } = {}) {
  const res = await env.ASSETS.fetch(new Request('https://assets.local/newsletter/'));
  const rw = new HTMLRewriter()
    .on('[data-state]', {
      element(el) {
        if (el.getAttribute('data-state') === state) el.removeAttribute('hidden');
        else el.setAttribute('hidden', '');
      },
    })
    .on('input[name="t"]', { element(el) { el.setAttribute('value', o.token ?? ''); } })
    .on('[data-message]', { element(el) { if (o.message) el.setInnerContent(o.message); } });
  return new Response(rw.transform(res).body, {
    status: o.status ?? 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
      'Referrer-Policy': 'no-referrer', // keep tokens out of Referer headers
    },
  });
}

const wantsJson = (r: Request) => (r.headers.get('Accept') ?? '').includes('application/json');
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

async function formOf(request: Request): Promise<Record<string, string>> {
  const type = request.headers.get('Content-Type') ?? '';
  if (type.includes('application/json')) return ((await request.json().catch(() => ({}))) ?? {}) as Record<string, string>;
  if (type.includes('form')) {
    const f = await request.formData();
    const out: Record<string, string> = {};
    for (const [k, v] of f) if (typeof v === 'string') out[k] = v;
    return out;
  }
  // One-click unsubscribe sends "List-Unsubscribe=One-Click" as the body.
  return Object.fromEntries(new URLSearchParams(await request.text()));
}

export async function handlePublic(request: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;

  try {
    if (path === '/newsletter/subscribe' && method === 'POST') return await subscribe(request, env, url);
    if (path === '/newsletter/confirm' && (method === 'GET' || method === 'HEAD')) return await showConfirm(env, url.searchParams.get('t'));
    if (path === '/newsletter/confirm' && method === 'POST') return await confirm(env, (await formOf(request)).t);
    if (path === '/newsletter/unsubscribe' && (method === 'GET' || method === 'HEAD')) return await showUnsubscribe(env, url.searchParams.get('t'));
    if (path === '/newsletter/unsubscribe' && method === 'POST') {
      const form = await formOf(request);
      return await unsubscribe(env, url.searchParams.get('t') || form.t, form['List-Unsubscribe'] === 'One-Click');
    }
  } catch (e) {
    const message = e instanceof NotSetUp || e instanceof MailError ? e.message : 'Something went wrong. Please try again later.';
    if (!(e instanceof NotSetUp)) console.error('newsletter', e);
    if (wantsJson(request)) return json({ ok: false, message }, 503);
    return page(env, 'error', { message, status: 503 });
  }
  // Anything else under /newsletter is the static page itself.
  return env.ASSETS.fetch(request);
}

async function subscribe(request: Request, env: Env, url: URL) {
  const origin = request.headers.get('Origin');
  const reply = (ok: boolean, message: string, status = ok ? 200 : 400) =>
    wantsJson(request) ? json({ ok, message }, status) : page(env, ok ? 'check' : 'error', { message, status });
  if (origin && origin !== url.origin) return reply(false, 'Please sign up from the site itself.', 403);

  const form = await formOf(request);
  const email = String(form.email ?? '').trim().toLowerCase();
  const done = () => reply(true, 'Almost there. Check your inbox for a link to confirm.');
  if (form.website) return done(); // honeypot: people don't fill in hidden fields
  if (email.length > 254 || !EMAIL.test(email)) return reply(false, "That email address doesn't look right.");

  const d = await db(env);
  const t = now();
  const existing = await byEmail(d, email);
  // Same answer either way, so the form can't be used to look up who's subscribed.
  if (existing?.status === 'active') return done();
  if (existing?.confirm_sent_at && t - existing.confirm_sent_at < RESEND_AFTER) return done();

  const recent = await d.prepare('SELECT COUNT(*) AS n FROM subscribers WHERE confirm_sent_at > ?').bind(t - 3600).first<{ n: number }>();
  if ((recent?.n ?? 0) >= MAX_CONFIRMS_PER_HOUR) return reply(false, 'Lots of sign-ups right now. Please try again in an hour.', 429);

  let token: string;
  if (existing) {
    token = existing.token;
    await d.prepare("UPDATE subscribers SET status = 'pending', confirm_sent_at = ? WHERE id = ?").bind(t, existing.id).run();
  } else {
    token = newToken();
    await d.prepare("INSERT INTO subscribers (email, status, token, created_at, confirm_sent_at) VALUES (?, 'pending', ?, ?, ?)")
      .bind(email, token, t, t).run();
  }

  try {
    await send(env, { to: email, ...confirmEmail(env, token) });
  } catch (e) {
    console.error('confirmation email failed', e);
    // Let them try again straight away.
    await d.prepare('UPDATE subscribers SET confirm_sent_at = NULL WHERE email = ?').bind(email).run();
    if (e instanceof MailError) throw e;
    return reply(false, "Couldn't send the confirmation email. Please try again later.", 502);
  }
  return done();
}

async function showConfirm(env: Env, token: string | null) {
  if (!validToken(token)) return page(env, 'invalid', { status: 404 });
  const s = await byToken(await db(env), token);
  if (!s) return page(env, 'invalid', { status: 404 });
  if (s.status === 'active') return page(env, 'confirmed');
  if (s.status !== 'pending' || !s.confirm_sent_at || now() - s.confirm_sent_at > CONFIRM_FOR) return page(env, 'invalid', { status: 410 });
  return page(env, 'confirm', { token });
}

async function confirm(env: Env, token: string | undefined) {
  if (!validToken(token)) return page(env, 'invalid', { status: 404 });
  const d = await db(env);
  const s = await byToken(d, token);
  if (!s) return page(env, 'invalid', { status: 404 });
  if (s.status === 'active') return page(env, 'confirmed');
  if (s.status !== 'pending' || !s.confirm_sent_at || now() - s.confirm_sent_at > CONFIRM_FOR) return page(env, 'invalid', { status: 410 });
  await d.prepare("UPDATE subscribers SET status = 'active', confirmed_at = ?, unsubscribed_at = NULL WHERE id = ?").bind(now(), s.id).run();
  return page(env, 'confirmed');
}

async function showUnsubscribe(env: Env, token: string | null) {
  if (!validToken(token)) return page(env, 'invalid', { status: 404 });
  const s = await byToken(await db(env), token);
  if (!s) return page(env, 'unsubscribed'); // deleted: nothing more will be sent
  if (s.status === 'unsubscribed') return page(env, 'unsubscribed');
  return page(env, 'unsubscribe', { token });
}

async function unsubscribe(env: Env, token: string | undefined, oneClick: boolean) {
  if (!validToken(token)) return oneClick ? new Response('Bad link', { status: 404 }) : page(env, 'invalid', { status: 404 });
  const d = await db(env);
  await d.prepare("UPDATE subscribers SET status = 'unsubscribed', unsubscribed_at = ? WHERE token = ? AND status != 'unsubscribed'").bind(now(), token).run();
  if (oneClick) return new Response('Unsubscribed', { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  return page(env, 'unsubscribed');
}
