// Queue consumer: sends one issue to a small batch of subscribers.
//
// Each recipient gets their own email (with their own unsubscribe link), and
// each delivery is recorded, so a retried message never sends twice to the
// same person. Rate limits and the daily quota pause the batch and retry it
// later; other errors mark that one recipient as failed and move on.

import type { Env, SendJob } from '../env';
import { db, now, type Issue } from './db';
import { errorCode, isRetryable, listHeaders, send, UNSUB, unsubscribeUrl } from './mail';

type Row = { id: number; email: string; token: string; status: string; delivery: string };

export async function handleQueue(batch: MessageBatch<SendJob>, env: Env): Promise<void> {
  const d = await db(env);
  const issues = new Map<number, Issue | null>();

  for (const message of batch.messages) {
    const { issue: issueId, ids } = message.body;
    if (!issues.has(issueId)) issues.set(issueId, await d.prepare('SELECT * FROM issues WHERE id = ?').bind(issueId).first<Issue>());
    const issue = issues.get(issueId);
    if (!issue || !ids?.length) { message.ack(); continue; }

    const rows = (await d.prepare(
      `SELECT s.id, s.email, s.token, s.status, x.status AS delivery
       FROM deliveries x JOIN subscribers s ON s.id = x.subscriber_id
       WHERE x.issue_id = ? AND x.subscriber_id IN (${ids.map(() => '?').join(',')})`,
    ).bind(issueId, ...ids).all<Row>()).results;

    let retryIn = 0;
    for (const r of rows) {
      if (r.delivery !== 'queued') continue;
      const mark = (status: string, extra: { message_id?: string; error?: string } = {}) =>
        d.prepare('UPDATE deliveries SET status = ?, message_id = ?, error = ?, updated_at = ? WHERE issue_id = ? AND subscriber_id = ?')
          .bind(status, extra.message_id ?? null, extra.error ?? null, now(), issueId, r.id).run();
      if (r.status !== 'active') { await mark('skipped'); continue; } // unsubscribed since the send started

      const link = unsubscribeUrl(env, r.token);
      try {
        const res = await send(env, {
          to: r.email,
          subject: issue.subject,
          html: issue.html.replaceAll(UNSUB, link),
          text: issue.text.replaceAll(UNSUB, link),
          headers: listHeaders(env, r.token),
        });
        await mark('sent', { message_id: res.messageId });
      } catch (e) {
        if (isRetryable(e)) {
          retryIn = errorCode(e) === 'E_DAILY_LIMIT_EXCEEDED' ? 3600 : 60 * Math.min(2 ** message.attempts, 30);
          console.warn('newsletter send paused', errorCode(e) || e);
          break;
        }
        await mark('failed', { error: errorCode(e) || String(e).slice(0, 200) });
      }
    }
    if (retryIn) message.retry({ delaySeconds: retryIn });
    else message.ack();
  }
}
