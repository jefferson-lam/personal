// Minimal GitHub REST client: read the content folder and write commits.
// Every change is one commit on the deploy branch, so saving from the editor
// goes through the same build and deploy as a normal push.

import type { Env } from './env';

export class GitHubError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export type TreeEntry = { path: string; type: 'blob' | 'tree'; sha: string; size?: number };
export type Change =
  | { path: string; content: string } // text file, written inline
  | { path: string; sha: string } // existing or freshly uploaded blob
  | { path: string; delete: true };

export class GitHub {
  constructor(private env: Env) {
    if (!env.GITHUB_TOKEN) throw new GitHubError(500, 'GITHUB_TOKEN is not set on the Worker.');
  }

  private async call<T>(path: string, init: RequestInit & { raw?: boolean } = {}): Promise<T> {
    const res = await fetch(`https://api.github.com/repos/${this.env.GITHUB_REPO}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.env.GITHUB_TOKEN}`,
        Accept: init.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'site-editor',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
    if (!res.ok) {
      const text = await res.text();
      let msg = text;
      try { msg = (JSON.parse(text) as { message?: string }).message ?? text; } catch {}
      throw new GitHubError(res.status, `GitHub ${res.status}: ${msg}`);
    }
    return (init.raw ? res : res.json()) as Promise<T>;
  }

  /** Latest commit on the deploy branch and its tree. */
  async head() {
    const ref = await this.call<{ object: { sha: string } }>(`/git/ref/heads/${this.env.GITHUB_BRANCH}`);
    const commit = await this.call<{ sha: string; tree: { sha: string } }>(`/git/commits/${ref.object.sha}`);
    return { commit: commit.sha, tree: commit.tree.sha };
  }

  /** Every file under `dir` at `commit`, with paths relative to `dir`. */
  async listDir(commit: string, dir: string): Promise<TreeEntry[]> {
    const res = await this.call<{ tree: TreeEntry[]; truncated: boolean }>(
      `/git/trees/${commit}:${dir}?recursive=1`,
    );
    return res.tree;
  }

  async readText(sha: string): Promise<string> {
    const blob = await this.call<{ content: string }>(`/git/blobs/${sha}`);
    const bin = atob(blob.content.replace(/\n/g, ''));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }

  async readRaw(path: string): Promise<Response> {
    return this.call<Response>(`/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${this.env.GITHUB_BRANCH}`, { raw: true });
  }

  async uploadBlob(bytes: ArrayBuffer): Promise<string> {
    const res = await this.call<{ sha: string }>('/git/blobs', {
      method: 'POST',
      body: JSON.stringify({ content: toBase64(bytes), encoding: 'base64' }),
    });
    return res.sha;
  }

  /** Apply `changes` on top of `head` as one commit and move the branch to it. */
  async commit(head: { commit: string; tree: string }, changes: Change[], message: string) {
    const tree = changes.map((c) =>
      'delete' in c
        ? { path: c.path, mode: '100644', type: 'blob', sha: null }
        : 'content' in c
          ? { path: c.path, mode: '100644', type: 'blob', content: c.content }
          : { path: c.path, mode: '100644', type: 'blob', sha: c.sha },
    );
    const newTree = await this.call<{ sha: string }>('/git/trees', {
      method: 'POST',
      body: JSON.stringify({ base_tree: head.tree, tree }),
    });
    const commit = await this.call<{ sha: string; html_url: string }>('/git/commits', {
      method: 'POST',
      body: JSON.stringify({ message, tree: newTree.sha, parents: [head.commit] }),
    });
    try {
      await this.call(`/git/refs/heads/${this.env.GITHUB_BRANCH}`, {
        method: 'PATCH',
        body: JSON.stringify({ sha: commit.sha, force: false }),
      });
    } catch (e) {
      if (e instanceof GitHubError && e.status === 422) {
        throw new GitHubError(409, 'The site changed while you were saving. Reload and try again.');
      }
      throw e;
    }
    return commit;
  }
}

function toBase64(bytes: ArrayBuffer) {
  const u8 = new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(bin);
}
