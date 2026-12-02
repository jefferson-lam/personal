// What the live site was built from, for the editor's post list.
// Served only behind the owner check (the Worker guards everything under /admin).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getCollection } from 'astro:content';

const BASE = 'src/content/writing/';
// Same id GitHub gives the file, so the editor can tell if it changed since this build.
const gitBlobSha = (buf: Buffer) => createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

export async function GET() {
  const out: Record<string, { sha: string; title: string; date: string; draft: boolean; photos: number }> = {};
  for (const e of await getCollection('writing')) {
    if (!e.filePath?.startsWith(BASE)) continue;
    out[e.filePath.slice(BASE.length)] = {
      sha: gitBlobSha(readFileSync(e.filePath)),
      title: e.data.title,
      date: e.data.date.toISOString().slice(0, 10),
      draft: e.data.draft,
      photos: e.data.photos?.length ?? 0,
    };
  }
  return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json' } });
}
