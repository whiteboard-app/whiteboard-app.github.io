import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SCOPE = 'https://example.test/app/';
const source = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const CACHE = /const CACHE = '([^']+)'/.exec(source)[1];

/** sw.js run against caches kept in memory: its handlers, and the caches by name. */
function serviceWorker(stored = {}) {
  const store = new Map();
  const open = (name) => {
    if (!store.has(name)) {
      const entries = new Map(); // url → Response
      store.set(name, {
        entries,
        keys: async () => [...entries.keys()].map((u) => new Request(u)),
        match: async (req) => entries.get(new URL(req.url ?? req).href)?.clone(),
        put: async (req, res) => { entries.set(new URL(req.url ?? req).href, res); },
        addAll: async () => {},
      });
    }
    return store.get(name);
  };
  for (const [name, urls] of Object.entries(stored)) for (const u of urls) open(name).entries.set(new URL(u, SCOPE).href, new Response(u));
  const caches = {
    open: async (name) => open(name),
    keys: async () => [...store.keys()],
    delete: async (name) => store.delete(name),
    match: async (req) => { for (const c of store.values()) { const hit = await c.match(req); if (hit) return hit; } },
  };
  const handlers = {};
  const self = {
    addEventListener: (type, f) => { handlers[type] = f; },
    registration: { scope: SCOPE },
    location: new URL(SCOPE),
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
  };
  const fetched = [];
  const fetch = async (req) => { fetched.push(req); return new Response('fresh'); };
  vm.runInNewContext(source, { self, caches, fetch, URL, Request, Response, Promise });
  return { handlers, store, fetched };
}

test('a new cache keeps the pdf.js of the old one: it is fetched only when a PDF comes in', async () => {
  const sw = serviceWorker({ 'whiteboard-v0': ['vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs', 'src/ui.js'] });
  let done;
  sw.handlers.activate({ waitUntil: (p) => { done = p; } });
  await done;
  assert.deepEqual([...sw.store.keys()], [CACHE]);
  const kept = [...sw.store.get(CACHE).entries.keys()].sort();
  assert.deepEqual(kept, [`${SCOPE}vendor/pdfjs/pdf.min.mjs`, `${SCOPE}vendor/pdfjs/pdf.worker.min.mjs`]);
  assert.equal(await sw.store.get(CACHE).entries.get(`${SCOPE}vendor/pdfjs/pdf.min.mjs`).text(), 'vendor/pdfjs/pdf.min.mjs');
});

test('the update check goes past the service worker: what it fetches is not kept', async () => {
  const sw = serviceWorker();
  let answered = false;
  sw.handlers.fetch({ request: new Request(`${SCOPE}src/version.js`, { cache: 'no-store' }), respondWith: () => { answered = true; } });
  assert.equal(answered, false);
  // an app file is still answered, and kept
  let res;
  sw.handlers.fetch({ request: new Request(`${SCOPE}src/version.js`), respondWith: (p) => { res = p; } });
  assert.equal(await (await res).text(), 'fresh');
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(sw.store.get(CACHE)?.entries.has(`${SCOPE}src/version.js`));
});
