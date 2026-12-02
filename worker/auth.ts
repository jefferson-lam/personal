// Owner-only access for /admin and /api.
//
// Cloudflare Access sits in front of those paths and only lets the owner
// through. Access then adds a signed JWT to every request it forwards
// (Cf-Access-Jwt-Assertion). We verify that token here too, so the editor
// stays locked even if a request reaches the Worker some other way (for
// example the workers.dev URL, or an Access policy that was edited by mistake).
// Anything missing or misconfigured means "no".

import type { Env } from './env';

type Jwk = JsonWebKey & { kid: string };
let certs: { team: string; keys: Jwk[]; fetchedAt: number } | null = null;

const b64urlToBytes = (s: string) => {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
};
const b64urlToJson = (s: string) => JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));

// Accepts "myteam", "myteam.cloudflareaccess.com" or "https://myteam.cloudflareaccess.com/".
export const teamDomain = (raw?: string) => {
  const v = (raw ?? '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!v) return '';
  return v.includes('.') ? v : `${v}.cloudflareaccess.com`;
};

async function signingKeys(team: string, refresh = false): Promise<Jwk[]> {
  const fresh = certs && certs.team === team && Date.now() - certs.fetchedAt < 60 * 60 * 1000;
  if (fresh && !refresh) return certs!.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Could not load Access certs (${res.status})`);
  const { keys } = (await res.json()) as { keys: Jwk[] };
  certs = { team, keys, fetchedAt: Date.now() };
  return keys;
}

export type Owner = { email: string };

export async function authenticate(request: Request, env: Env): Promise<Owner | null> {
  const url = new URL(request.url);
  // Local development only: `wrangler dev` with DEV_SKIP_AUTH=true in .dev.vars.
  if (env.DEV_SKIP_AUTH === 'true' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
    return { email: 'dev@localhost' };
  }

  const team = teamDomain(env.ACCESS_TEAM_DOMAIN);
  const aud = (env.ACCESS_AUD ?? '').trim();
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!team || !aud || !token) return null;

  try {
    const [h, p, s] = token.split('.');
    if (!h || !p || !s) return null;
    const header = b64urlToJson(h) as { alg: string; kid: string };
    const payload = b64urlToJson(p) as { aud: string | string[]; iss: string; exp: number; nbf?: number; email?: string };
    if (header.alg !== 'RS256') return null;

    let jwk = (await signingKeys(team)).find((k) => k.kid === header.kid);
    if (!jwk) jwk = (await signingKeys(team, true)).find((k) => k.kid === header.kid); // keys rotate
    if (!jwk) return null;

    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(s), new TextEncoder().encode(`${h}.${p}`));
    if (!ok) return null;

    const now = Math.floor(Date.now() / 1000);
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.includes(aud)) return null;
    if (payload.iss !== `https://${team}`) return null;
    if (!payload.exp || payload.exp < now) return null;
    if (payload.nbf && payload.nbf > now + 60) return null;

    const email = (payload.email ?? '').toLowerCase();
    if (!email) return null;
    // Optional second lock: only these addresses, even if the Access policy is wider.
    const owners = (env.OWNER_EMAIL ?? '').toLowerCase().split(',').map((e) => e.trim()).filter(Boolean);
    if (owners.length && !owners.includes(email)) return null;
    return { email };
  } catch {
    return null;
  }
}
