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

  /** Latest commit on the deploy branch and its tree (one request). */
  async head() {
    const c = await this.call<{ sha: string; commit: { tree: { sha: string } } }>(
      `/commits/${encodeURIComponent(this.env.GITHUB_BRANCH)}`,
    );
    return { commit: c.sha, tree: c.commit.tree.sha };
  }

  /**
   * Every file under `dir`, with paths relative to `dir`, at `commit` or, if
   * left out, at the tip of the deploy branch (saves looking up the head first).
   */
  async listDir(commit: string | null, dir: string): Promise<TreeEntry[]> {
    const res = await this.call<{ tree: TreeEntry[]; truncated: boolean }>(
      `/git/trees/${commit ?? this.env.GITHUB_BRANCH}:${dir}?recursive=1`,
    );
    return res.tree;
  }

  async readText(sha: string): Promise<string> {
    const blob = await this.call<{ content: string }>(`/git/blobs/${sha}`);
    return decodeBase64Text(blob.content);
  }

  /** A text file at the tip of the deploy branch, with its blob sha (one request). */
  async readFile(path: string): Promise<{ sha: string; text: string }> {
    const f = await this.call<{ type: string; sha: string; content?: string }>(
      `/contents/${encodePath(path)}?ref=${encodeURIComponent(this.env.GITHUB_BRANCH)}`,
    );
    if (f.type !== 'file') throw new GitHubError(404, 'Not a file.');
    return { sha: f.sha, text: f.content ? decodeBase64Text(f.content) : await this.readText(f.sha) };
  }

  /** Files directly inside a folder at the tip of the deploy branch. */
  async listFolder(path: string): Promise<{ name: string; sha: string; type: string }[]> {
    const items = await this.call<{ name: string; sha: string; type: string }[]>(
      `/contents/${encodePath(path)}?ref=${encodeURIComponent(this.env.GITHUB_BRANCH)}`,
    );
    return Array.isArray(items) ? items : [];
  }

  /** Raw bytes of a blob. A blob's sha names its content, so the result never changes. */
  async readBlobRaw(sha: string): Promise<Response> {
    return this.call<Response>(`/git/blobs/${sha}`, { raw: true });
  }

  async readRaw(path: string): Promise<Response> {
    return this.call<Response>(`/contents/${encodePath(path)}?ref=${encodeURIComponent(this.env.GITHUB_BRANCH)}`, { raw: true });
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

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

function decodeBase64Text(b64: string) {
  const bin = atob(b64.replace(/\n/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

function toBase64(bytes: ArrayBuffer) {
  const u8 = new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(bin);
}
