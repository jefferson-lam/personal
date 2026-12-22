// Building and sending newsletter emails through Cloudflare Email Sending.
//
// An issue is a post that is already live on the site. We read the built page
// from the static assets (between the <!--email:start/end--> markers in
// src/pages/writing/[...slug].astro), make its links and images absolute, and
// wrap it in a plain email layout in the site's colours.

import type { Env } from '../env';

export const UNSUB = '{{unsubscribe}}';

export const siteUrl = (env: Env) => (env.SITE_URL || 'https://jeffersonlam.me').replace(/\/+$/, '');
export const unsubscribeUrl = (env: Env, token: string) => `${siteUrl(env)}/newsletter/unsubscribe?t=${token}`;

/** Error codes worth trying again later rather than giving up on a recipient. */
const RETRYABLE = new Set(['E_RATE_LIMIT_EXCEEDED', 'E_DAILY_LIMIT_EXCEEDED', 'E_EMAIL_SENDING_NOT_READY', 'E_INTERNAL_SERVER_ERROR', 'E_DELIVERY_FAILED']);
export const errorCode = (e: unknown) => (e && typeof e === 'object' && 'code' in e ? String((e as { code: unknown }).code) : '');
export const isRetryable = (e: unknown) => { const c = errorCode(e); return !c || RETRYABLE.has(c); };

export class MailError extends Error {}

function sender(env: Env) {
  if (!env.EMAIL) throw new MailError("Email sending isn't set up on this deployment yet.");
  const email = (env.NEWSLETTER_FROM_EMAIL ?? '').trim();
  if (!email) throw new MailError('NEWSLETTER_FROM_EMAIL is not set.');
  return { binding: env.EMAIL, from: { email, name: env.NEWSLETTER_FROM_NAME || 'Newsletter' } };
}

export async function send(env: Env, msg: { to: string; subject: string; html: string; text: string; headers?: Record<string, string> }) {
  const { binding, from } = sender(env);
  const reply = env.NEWSLETTER_REPLY_TO?.trim();
  return binding.send({ from, ...(reply ? { replyTo: reply } : {}), ...msg });
}

export function listHeaders(env: Env, token: string): Record<string, string> {
  const host = new URL(siteUrl(env)).hostname;
  return {
    'List-Unsubscribe': `<${unsubscribeUrl(env, token)}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    'List-Id': `${(env.NEWSLETTER_FROM_NAME || host).replace(/[<>"]/g, '')} <newsletter.${host}>`,
  };
}

// ---------- Layout ----------

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const FONT = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif`;
const MONO = `ui-monospace, Menlo, Consolas, monospace`;

const STYLE = `
  body { margin: 0; padding: 0; background: #efebe4; }
  .c p, .c ul, .c ol, .c blockquote { margin: 0 0 16px; }
  .c h2, .c h3 { font-size: 15px; font-weight: 600; margin: 32px 0 10px; }
  .c a { color: #2c2a26; text-decoration: underline; text-decoration-color: #b3ada2; }
  .c blockquote { border-left: 1px solid #dcd6cc; padding-left: 16px; color: #857f75; }
  .c pre { font-family: ${MONO}; font-size: 12px; background: #e6e1d8; border: 1px solid #dcd6cc; border-radius: 6px; padding: 12px 14px; overflow-x: auto; white-space: pre-wrap; }
  .c code { font-family: ${MONO}; font-size: 12px; }
  .c hr { border: 0; border-top: 1px solid #dcd6cc; margin: 28px 0; }
  .c img { max-width: 100%; height: auto; }
`;

function layout(o: { title: string; preheader?: string; body: string; footer: string }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<title>${esc(o.title)}</title><style>${STYLE}</style></head>
<body style="margin:0;padding:0;background:#efebe4;">
${o.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(o.preheader)}</div>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#efebe4;"><tr><td align="center" style="padding:40px 20px 56px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;"><tr><td class="c" style="font-family:${FONT};font-size:15px;line-height:1.65;color:#2c2a26;text-align:left;">
${o.body}
<div style="margin-top:40px;padding-top:16px;border-top:1px solid #dcd6cc;font-size:12px;line-height:1.6;color:#857f75;">${o.footer}</div>
</td></tr></table>
</td></tr></table>
</body></html>`;
}

// ---------- Confirmation email ----------

export function confirmEmail(env: Env, token: string) {
  const site = siteUrl(env);
  const name = env.NEWSLETTER_FROM_NAME || new URL(site).hostname;
  const link = `${site}/newsletter/confirm?t=${token}`;
  const html = layout({
    title: 'Confirm your subscription',
    preheader: `One click to start getting emails from ${name}.`,
    body: `<p style="margin:0 0 16px;">Someone, hopefully you, asked to get new posts from <a href="${site}/" style="color:#2c2a26;">${esc(name)}</a> by email.</p>
<p style="margin:0 0 24px;"><a href="${link}" style="display:inline-block;background:#2c2a26;color:#efebe4;text-decoration:none;border-radius:4px;padding:8px 18px;font-size:14px;">Confirm subscription</a></p>
<p style="margin:0;color:#857f75;font-size:13px;">If this wasn't you, ignore this email and nothing will happen.</p>`,
    footer: `Or paste this link into your browser: <span style="word-break:break-all;">${esc(link)}</span>`,
  });
  const text = `Someone, hopefully you, asked to get new posts from ${name} (${site}) by email.\n\nConfirm here:\n${link}\n\nIf this wasn't you, ignore this email and nothing will happen.\n`;
  return { subject: `Confirm your subscription to ${name}`, html, text };
}

// ---------- Issues ----------

export class NotLive extends Error {}

/** Reads the live page for /writing/<slug>/ and turns it into an email with {{unsubscribe}} placeholders. */
export async function buildIssue(env: Env, slug: string, opts: { subject?: string; note?: string }) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/.test(slug)) throw new NotLive('That post address looks wrong.');
  const site = siteUrl(env);
  const postUrl = `${site}/writing/${slug}/`;
  const res = await env.ASSETS.fetch(new Request(`https://assets.local/writing/${slug}/`));
  if (!res.ok) throw new NotLive("That post isn't live on the site yet. Publish it (and wait for the deploy) before sending it.");
  const page = await res.text();
  const m = /<!--\s*email:start\s*-->([\s\S]*?)<!--\s*email:end\s*-->/.exec(page);
  if (!m) throw new NotLive("Couldn't find the post's content on its page.");

  const title = decode(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(m[1])?.[1]?.replace(/<[^>]+>/g, '') ?? slug).trim();
  const description = decode(/<meta name="description" content="([^"]*)"/.exec(page)?.[1] ?? '');
  const content = emailify(m[1], site);
  const note = (opts.note ?? '').trim();
  const noteHtml = note ? note.split(/\n{2,}/).map((p) => `<p style="margin:0 0 16px;">${esc(p).replace(/\n/g, '<br>')}</p>`).join('') : '';
  const name = env.NEWSLETTER_FROM_NAME || new URL(site).hostname;
  const subject = (opts.subject ?? '').trim() || title;

  const html = layout({
    title: subject,
    preheader: note || description,
    body: `${noteHtml ? `${noteHtml}<hr style="border:0;border-top:1px solid #dcd6cc;margin:24px 0 28px;">` : ''}${content}
<p style="margin:28px 0 0;"><a href="${postUrl}" style="color:#2c2a26;">Read it on the site</a></p>`,
    footer: `You're getting this because you subscribed to ${esc(name)} at <a href="${site}/" style="color:#857f75;">${esc(new URL(site).hostname)}</a>.<br><a href="${UNSUB}" style="color:#857f75;">Unsubscribe</a> with one click.`,
  });
  const text = `${note ? `${note}\n\n---\n\n` : ''}${toText(content)}\n\nRead it on the site: ${postUrl}\n\n--\nYou're getting this because you subscribed to ${name}.\nUnsubscribe: ${UNSUB}\n`;
  return { title, subject, html, text };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
function decode(s: string) {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : all; }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

const IMG_STYLE = 'display:block;max-width:100%;width:100%;height:auto;border-radius:4px;margin:20px 0 6px;';

/** Make built page HTML safe for email clients. */
function emailify(html: string, site: string): string {
  const abs = (u: string) => (u.startsWith('//') ? `https:${u}` : u.startsWith('/') ? site + u : u);
  let out = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<button\b[\s\S]*?<\/button>/gi, '')
    .replace(/<h1[^>]*>[\s\S]*?<\/h1>/, (h) => h.replace(/^<h1[^>]*>/, '<h1 style="font-size:17px;font-weight:600;line-height:1.4;margin:0 0 4px;">'))
    .replace(/<p class="date"[^>]*>/g, `<p style="font-family:${MONO};font-size:12px;color:#857f75;margin:0 0 24px;">`);

  // Photo grid tiles become full-width photos with their captions.
  out = out.replace(/<a class="tile"[^>]*\bhref="([^"]+)"[^>]*?data-caption="([^"]*)"[^>]*>[\s\S]*?<\/a>/g, (_all, href: string, cap: string) =>
    `<img src="${abs(href)}" alt="${cap}" style="${IMG_STYLE}">${cap ? `<p style="font-family:${MONO};font-size:11px;color:#857f75;margin:0 0 12px;">${cap}</p>` : ''}`);
  out = out.replace(/<div class="lightbox"[\s\S]*$/, ''); // the photo viewer, if it sneaks inside the markers

  out = out
    .replace(/\s(?:srcset|sizes|loading|decoding|fetchpriority|data-[\w-]+|class|width|height)="[^"]*"/g, '')
    .replace(/\s(src|href)="([^"]*)"/g, (_a, k: string, v: string) => ` ${k}="${abs(v)}"`)
    .replace(/<img\b(?![^>]*\bstyle=)/g, `<img style="${IMG_STYLE}"`);
  return out.trim();
}

function toText(html: string): string {
  return decode(
    html
      .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, (_a, href: string, label: string) => {
        const l = label.replace(/<[^>]+>/g, '').trim();
        return l && l !== href ? `${l} (${href})` : href;
      })
      .replace(/<img [^>]*alt="([^"]*)"[^>]*>/g, (_a, alt: string) => (alt ? `[Photo: ${alt}]` : '[Photo]'))
      .replace(/<li[^>]*>/g, '\n- ')
      .replace(/<br\s*\/?>/g, '\n')
      .replace(/<\/(p|h\d|blockquote|pre|ul|ol|div|figure)>/g, '\n\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
