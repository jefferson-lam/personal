// Newsletter storage in D1. The tables create themselves on first use, so a
// fresh database needs no migration step (the same SQL is in schema.sql).

import type { Env } from '../env';

export type Status = 'pending' | 'active' | 'unsubscribed';
export type Subscriber = {
  id: number;
  email: string;
  status: Status;
  token: string;
  created_at: number;
  confirm_sent_at: number | null;
  confirmed_at: number | null;
  unsubscribed_at: number | null;
};
export type Issue = { id: number; slug: string; subject: string; html: string; text: string; created_at: number; total: number };

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS subscribers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    status TEXT NOT NULL DEFAULT 'pending',
    token TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    confirm_sent_at INTEGER,
    confirmed_at INTEGER,
    unsubscribed_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS subscribers_status ON subscribers (status)`,
  `CREATE TABLE IF NOT EXISTS issues (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL,
    subject TEXT NOT NULL,
    html TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    total INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS deliveries (
    issue_id INTEGER NOT NULL,
    subscriber_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    message_id TEXT,
    error TEXT,
    updated_at INTEGER,
    PRIMARY KEY (issue_id, subscriber_id)
  )`,
];

let ready: Promise<unknown> | null = null;

export class NotSetUp extends Error {
  constructor() { super("The newsletter isn't set up on this deployment yet."); }
}

/** The database, with tables ensured. Throws NotSetUp where there's no binding (previews). */
export async function db(env: Env): Promise<D1Database> {
  const d = env.NEWSLETTER_DB;
  if (!d) throw new NotSetUp();
  ready ??= d.batch(SCHEMA.map((s) => d.prepare(s))).catch((e) => { ready = null; throw e; });
  await ready;
  return d;
}

export const now = () => Math.floor(Date.now() / 1000);

export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export const validToken = (t: string | null | undefined): t is string => !!t && /^[A-Za-z0-9_-]{20,64}$/.test(t);

export const byToken = (d: D1Database, token: string) =>
  d.prepare('SELECT * FROM subscribers WHERE token = ?').bind(token).first<Subscriber>();
export const byEmail = (d: D1Database, email: string) =>
  d.prepare('SELECT * FROM subscribers WHERE email = ?').bind(email).first<Subscriber>();
