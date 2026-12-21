// The GitHub REST API, as much of it as boards need: the repositories one may write to, the
// .svg files in one, reading and writing one file, and the commits that changed it. Ported from meditor's github.js.
//
// Everything goes straight from the browser to api.github.com, which allows that (CORS); the
// user's token goes nowhere else. `fetch` is injected so the tests can run against a fake.

const API = 'https://api.github.com';

export class GitHubError extends Error {
  constructor(status, message, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** Bytes (a Uint8Array) to base64. */
export function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Base64 (possibly wrapped over lines, as the API sends it) to bytes. */
export function base64ToBytes(b64) {
  const bin = atob(String(b64).replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// Names that go into API URLs are checked first: a path like "../../user" must not reach any
// other endpoint than the one named.

/** An account: letters, digits, '-' and '_'. */
export const isOwner = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(s);

/** A repository: the same and '.', but not '.' or '..'. */
export const isRepoName = (s) => typeof s === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(s) && s !== '.' && s !== '..';

// A segment as it reads after any number of percent-decodings, so that a later decoding
// cannot turn '%2e%2e' into a climb.
function decoded(seg) {
  for (let i = 0; i < 8; i++) {
    let d;
    try { d = decodeURIComponent(seg); } catch { break; }
    if (d === seg) break;
    seg = d;
  }
  return seg;
}

const badSegment = (seg) => {
  const d = decoded(seg);
  return d === '' || d === '.' || d === '..' || /[\\/]/.test(d);
};

// half a surrogate pair, which encodeURIComponent throws on
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** A path inside the repository: no empty, '.' or '..' segments, no backslashes, well formed. */
export const isSafePath = (s) => typeof s === 'string' && s !== '' && s.length < 1000 && !LONE_SURROGATE.test(s) && !s.split('/').some(badSegment);

/** A branch; branch names hold '/', so the same rule as paths. */
export const isSafeRef = isSafePath;

/** A commit's (or blob's) full sha: 40 hex digits, or 64 in a SHA-256 repository. */
export const isSha = (s) => typeof s === 'string' && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(s);

const refuse = (what, s) => new GitHubError(400, `${JSON.stringify(String(s))} is not a valid ${what}.`);

function repoUrl(owner, name) {
  if (!isOwner(owner)) throw refuse('owner', owner);
  if (!isRepoName(name)) throw refuse('repository name', name);
  return `/repos/${owner}/${name}`;
}

const enc = (path, what = 'path in the repository') => {
  if (!isSafePath(path)) throw refuse(what, path);
  return path.split('/').map(encodeURIComponent).join('/');
};

const encRef = (ref) => {
  if (!isSafeRef(ref)) throw refuse('branch', ref);
  return encodeURIComponent(ref);
};

const PROTECTED = /protected branch|rule violation|ruleset|status checks?\b|through a pull request|required (?:review|signature|linear)/i;
const isShaConflict = (msg) => /does not match|but expected|\bsha\b/i.test(msg);

export class GitHub {
  /**
   * @param {string|null|{token(): Promise<string|null>, renew?(): Promise<boolean>, kind?: string}} auth
   *   a token, or something that hands out (and renews) tokens: see auth.js
   * @param {typeof fetch} [fetchImpl]
   */
  constructor(auth, fetchImpl = (...a) => fetch(...a)) {
    this.auth = typeof auth === 'string' ? { token: async () => auth, kind: 'pat' } : auth || null;
    this.fetch = fetchImpl;
    this.rate = null;
  }

  async request(method, path, { body, raw } = {}, retried = false) {
    const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    const token = this.auth ? await this.auth.token() : null;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const url = path.startsWith('https://') ? path : API + path;
    if (!url.startsWith(`${API}/`)) throw new GitHubError(400, 'Not an address of the GitHub API.');
    const res = await this.fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: method === 'GET' ? 'no-cache' : undefined,
    });
    const remaining = res.headers?.get?.('x-ratelimit-remaining');
    if (remaining != null) this.rate = { remaining: +remaining, reset: +res.headers.get('x-ratelimit-reset') };
    // an app token can expire early (revoked, clock skew): renew it once and try again
    if (res.status === 401 && !retried && this.auth?.renew && await this.auth.renew()) {
      return this.request(method, path, { body, raw }, true);
    }
    if (!res.ok) {
      let data = null;
      try { data = await res.json(); } catch { /* not JSON */ }
      throw new GitHubError(res.status, explain(res.status, data, this), data);
    }
    if (raw === 'response') return res;
    if (res.status === 204) return null;
    return res.json();
  }

  /** Follows `Link: rel="next"` up to `max` pages; `key` names the list in an object response. */
  async paged(path, max = 10, key = null) {
    const out = [];
    let url = path;
    for (let page = 0; url && page < max; page++) {
      const res = await this.request('GET', url, { raw: 'response' });
      const data = await res.json();
      out.push(...(key ? data[key] : data));
      const m = (res.headers?.get?.('link') || '').match(/<([^>]+)>;\s*rel="next"/);
      url = m ? m[1] : null;
    }
    return out;
  }

  user() { return this.request('GET', '/user'); }

  /**
   * Repositories the user can open, most recently pushed first. Signed in through the GitHub
   * App, that is the repositories the app is installed on (and the user can see).
   */
  async repos() {
    let list;
    if (this.auth?.kind === 'app') {
      const inst = await this.paged('/user/installations?per_page=100', 5, 'installations');
      list = [];
      for (const i of inst) list.push(...await this.paged(`/user/installations/${Number(i.id)}/repositories?per_page=100`, 10, 'repositories'));
      list.sort((a, b) => String(b.pushed_at).localeCompare(String(a.pushed_at)));
    } else {
      list = await this.paged('/user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member');
    }
    return list.map(slimRepo);
  }

  async repo(owner, name) { return slimRepo(await this.request('GET', repoUrl(owner, name))); }

  /** The .svg files of a branch (the boards among them are found when opened). */
  async svgFiles(owner, name, ref) {
    const t = await this.request('GET', `${repoUrl(owner, name)}/git/trees/${encRef(ref)}?recursive=1`);
    return {
      truncated: !!t.truncated,
      files: t.tree.filter((e) => e.type === 'blob' && /\.svg$/i.test(e.path)).map((e) => ({ path: e.path, sha: e.sha, size: e.size })),
    };
  }

  /**
   * A file as text, with its blob sha (to write it back); null when there is none.
   * @returns {Promise<{text: string, sha: string}|null>}
   */
  async getFile(owner, name, path, ref) {
    let f;
    try {
      f = await this.request('GET', `${repoUrl(owner, name)}/contents/${enc(path)}?ref=${encRef(ref)}`);
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
    if (Array.isArray(f) || f.type !== 'file') throw new GitHubError(400, `${path} is not a file.`);
    let b64 = f.content || '';
    // over 1 MB the contents API leaves `content` empty; the blob API has no such limit
    if (f.encoding === 'none' || (!f.content && f.size > 0)) {
      if (!isSha(f.sha)) throw new GitHubError(400, `${path}: no blob.`);
      b64 = (await this.request('GET', `${repoUrl(owner, name)}/git/blobs/${f.sha}`)).content || '';
    }
    return { text: new TextDecoder().decode(base64ToBytes(b64)), sha: f.sha };
  }

  /**
   * The commits of `ref` that changed the file at `path`, newest first, one page (of
   * `perPage`) at a time; `more`: there are older ones.
   * @returns {Promise<{commits: Commit[], more: boolean}>}
   */
  async commits(owner, name, path, ref, page = 1, perPage = 30) {
    const p = Math.max(1, Math.floor(page) || 1), n = Math.min(100, Math.max(1, Math.floor(perPage) || 30));
    const res = await this.request('GET', `${repoUrl(owner, name)}/commits?path=${enc(path)}&sha=${encRef(ref)}&per_page=${n}&page=${p}`, { raw: 'response' });
    const data = await res.json();
    if (!Array.isArray(data)) throw new GitHubError(400, 'GitHub sent no list of commits.');
    return { commits: data.map(slimCommit).filter(Boolean), more: /rel="next"/.test(res.headers?.get?.('link') || '') };
  }

  /** The file as it was in the commit `sha` (see getFile); null when that commit deleted it. */
  fileAt(owner, name, path, sha) {
    if (!isSha(sha)) return Promise.reject(refuse('commit', sha));
    return this.getFile(owner, name, path, sha);
  }

  /**
   * Creates or updates one file in one commit. `sha` is the blob being replaced (none for a
   * new file): if the file changed on GitHub meanwhile, GitHub refuses with 409 (`conflict`
   * set on the error's body) rather than overwrite it.
   * @returns {Promise<{sha: string, commit: {sha: string, html_url: string}}>}
   */
  async putFile(owner, name, path, { text, message, branch, sha }) {
    const body = { message, content: bytesToBase64(new TextEncoder().encode(text)), branch };
    if (sha) body.sha = sha;
    const r = await this.request('PUT', `${repoUrl(owner, name)}/contents/${enc(path)}`, { body });
    return { sha: r.content.sha, commit: { sha: r.commit.sha, html_url: r.commit.html_url } };
  }

  // ---- a library: many files, read as a tree and written in one commit (the Git data API)

  /**
   * Where a branch is: its last commit and that commit's tree; null for an empty repository
   * (which has no branch yet).
   * @returns {Promise<{commit: string, tree: string}|null>}
   */
  async head(owner, name, branch) {
    let b;
    try {
      b = await this.request('GET', `${repoUrl(owner, name)}/branches/${encRef(branch)}`);
    } catch (e) {
      if (e.status === 404 || e.status === 409) {
        // no such branch, or no commit at all: an empty repository has nothing at /commits
        const empty = await this.request('GET', `${repoUrl(owner, name)}/commits?per_page=1`).then(() => false, (e2) => e2.status === 409);
        if (empty) return null;
      }
      throw e;
    }
    const commit = b?.commit?.sha, tree = b?.commit?.commit?.tree?.sha;
    if (!isSha(commit) || !isSha(tree)) throw new GitHubError(400, 'GitHub sent no commit for the branch.');
    return { commit, tree };
  }

  /**
   * The files of a tree, however deep: path, blob sha and size each (only those with a safe
   * path). @returns {Promise<{path: string, sha: string, size: number}[]>}
   */
  async files(owner, name, tree) {
    if (!isSha(tree)) throw refuse('tree', tree);
    const t = await this.request('GET', `${repoUrl(owner, name)}/git/trees/${tree}?recursive=1`);
    if (t.truncated) throw new GitHubError(400, 'The repository holds too many files for GitHub to list them at once.');
    return (Array.isArray(t.tree) ? t.tree : [])
      .filter((e) => e.type === 'blob' && isSafePath(e.path) && isSha(e.sha))
      .map((e) => ({ path: e.path, sha: e.sha, size: Number(e.size) || 0 }));
  }

  /** A blob as text. */
  async blob(owner, name, sha) {
    if (!isSha(sha)) throw refuse('blob', sha);
    const b = await this.request('GET', `${repoUrl(owner, name)}/git/blobs/${sha}`);
    return new TextDecoder().decode(base64ToBytes(b.content || ''));
  }

  /** Keep `text` as a blob; its sha. */
  async putBlob(owner, name, text) {
    const r = await this.request('POST', `${repoUrl(owner, name)}/git/blobs`, { body: { content: bytesToBase64(new TextEncoder().encode(text)), encoding: 'base64' } });
    if (!isSha(r?.sha)) throw new GitHubError(400, 'GitHub kept no blob.');
    return r.sha;
  }

  /**
   * One commit on `branch` over `parent` (its last commit, with tree `base`), changing files:
   * `{path, sha}` puts the blob there, `{path, sha: null}` deletes the file. If the branch
   * moved on meanwhile, GitHub refuses (422, `conflict` set): nothing is written.
   * @returns {Promise<string>} the new commit's sha
   */
  async commitFiles(owner, name, branch, { parent, base, changes, message }) {
    if (!isSha(parent) || !isSha(base)) throw refuse('commit', parent);
    const url = repoUrl(owner, name);
    const entries = changes.map((c) => {
      if (!isSafePath(c.path)) throw refuse('path in the repository', c.path);
      if (c.sha !== null && !isSha(c.sha)) throw refuse('blob', c.sha);
      return { path: c.path, mode: '100644', type: 'blob', sha: c.sha };
    });
    const tree = await this.request('POST', `${url}/git/trees`, { body: { base_tree: base, tree: entries } });
    const commit = await this.request('POST', `${url}/git/commits`, { body: { message, tree: tree.sha, parents: [parent] } });
    try {
      await this.request('PATCH', `${url}/git/refs/heads/${enc(branch, 'branch')}`, { body: { sha: commit.sha, force: false } });
    } catch (e) {
      if (e.status === 422 || e.status === 409) { e.body = { ...(e.body ?? {}), conflict: true }; }
      throw e;
    }
    return commit.sha;
  }
}

function slimRepo(r) {
  return {
    owner: r.owner.login,
    name: r.name,
    full: r.full_name,
    private: !!r.private,
    defaultBranch: r.default_branch,
    canPush: !!r.permissions?.push,
    pushedAt: r.pushed_at,
  };
}

/**
 * @typedef {{sha: string, date: string, author: string, message: string, url: string}} Commit
 *   `date`: when it was written (ISO), `author`: the GitHub account or else the name given
 */

/** What the list shows of a commit from the API; null for one without a proper sha. */
export function slimCommit(c) {
  if (!c || !isSha(c.sha)) return null;
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const who = c.commit?.author ?? c.commit?.committer ?? {};
  const url = str(c.html_url, 500);
  return {
    sha: c.sha,
    date: str(who.date, 40) || str(c.commit?.committer?.date, 40),
    author: str(c.author?.login, 100) || str(who.name, 100) || 'someone',
    message: str(c.commit?.message, 2000),
    url: url.startsWith('https://github.com/') ? url : '',
  };
}

/** Whether a failed write was GitHub saying the file changed meanwhile. */
export const isConflict = (e) => e instanceof GitHubError && (e.status === 409 || e.status === 422) && !!e.body?.conflict;

function explain(status, data, gh) {
  const msg = data?.message || `HTTP ${status}`;
  if (status === 401) return 'GitHub did not accept the sign-in (it may have expired or been revoked). Please sign in again.';
  if (status === 403 && gh.rate && gh.rate.remaining === 0) {
    return `GitHub's rate limit is used up until ${new Date(gh.rate.reset * 1000).toLocaleTimeString()}.`;
  }
  if (status === 403 && gh.auth?.kind === 'app') return `Not allowed: ${msg}. The whiteboard app may not be installed on this repository, or you cannot write to it.`;
  if (status === 403) return `Not allowed: ${msg}. The token may lack the "Contents: write" permission for this repository.`;
  if (status === 404 && gh.auth?.kind === 'app') return `Not found: ${msg}. For a private repository, install the whiteboard app on it first.`;
  if (status === 404) return `Not found (or the token cannot see it): ${msg}`;
  if ((status === 409 || status === 422) && PROTECTED.test(msg)) {
    return `GitHub refused the commit because the branch is protected: ${msg.trim()} Save to another branch.`;
  }
  if ((status === 409 || status === 422) && isShaConflict(msg)) {
    if (data) data.conflict = true;
    return 'The file changed on GitHub meanwhile.';
  }
  if (status === 409 || status === 422) return `GitHub refused the change: ${data?.errors?.[0]?.message || msg}`;
  return msg;
}
