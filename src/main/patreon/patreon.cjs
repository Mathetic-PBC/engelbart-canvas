'use strict';

// Fetching the Patreon posts of the creators the person supports into ./posts.cjs's cache (2026-12-18). Patreon has no
// API a patron may use for the posts they pay for (its OAuth API lists a campaign's posts to the campaign's own creator
// alone), so this asks what patreon.com's own pages ask: GET /api/posts?filter[campaign_id]=… (JSON:API, 50 a page, the
// next page's address in links.next), with the person's Patreon sign-in, the `session_id` cookie of www.patreon.com. A
// post the sign-in may open comes with its body (content_json_string); one it may not, with its title alone. Checked
// 2026-12-18 without a sign-in: Andy Matuschak's campaign 2538749 answers 141 posts, 2019-04-01 to 2026-12-01, 17 of
// them public; plain Node fetch is answered as a browser is (no Cloudflare challenge).
//
// The sign-in is never read here. `fetch` is a fetch that carries one: in Engelbart, the Stage's session (main sends it
// with credentials: 'include'), where the person signed in to Patreon on the Stage or brought Chrome's sign-ins in. When
// it opens fewer posts than it could (some are locked), `fromBrowser()` gives Chrome's sign-ins (../curius/chrome-signin.cjs,
// macOS's Keychain asked for Chrome's key once), each tried by a plain fetch with that cookie in its header; one that opens
// more is the one fetched with, and `keep(entry)` makes it the Stage's. ./mcp.cjs, started for Claude Code outside
// Engelbart, has no Stage: Chrome's sign-ins are all it tries. Chrome is tried once a run while a primary fetch exists, so
// a tier that leaves posts locked does not ask the Keychain every few hours.

const { postRecord, writeCreator } = require('./posts.cjs');

const ORIGIN = 'https://www.patreon.com';
// Andy Matuschak's (2026-12-18, Hudson: "Andy Matuschak's articles that I pay for"); a creator is added by its page's name
// (`vanity`, patreon.com/<vanity>) or its campaign id.
const DEFAULT_CREATORS = [{ id: '2538749', vanity: 'quantumcountry', name: 'Andy Matuschak' }];
const PAGE_GAP_MS = 1000;
const RETRIES = 3;
// What Chrome sends: a sign-in tried by a plain fetch is sent as the browser it came from would send it.
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const POST_FIELDS = 'title,content,content_json_string,published_at,edited_at,url,current_user_can_view,post_type,embed';

class PatreonError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'PatreonError'; this.status = status; }
}

/** The first page of a campaign's posts, newest first. */
function postsUrl(campaignId) {
  const q = new URLSearchParams({
    'filter[campaign_id]': String(campaignId),
    'filter[contains_exclusive_posts]': 'true',
    'filter[is_draft]': 'false',
    sort: '-published_at',
    'page[count]': '50',
    'fields[post]': POST_FIELDS,
    'json-api-use-default-includes': 'false',
    'json-api-version': '1.0',
  });
  return `${ORIGIN}/api/posts?${q}`;
}

/** Only Patreon's own API is followed from links.next. */
function patreonApi(address) {
  try { const url = new URL(address); return url.protocol === 'https:' && url.hostname === 'www.patreon.com' && url.pathname.startsWith('/api/'); } catch { return false; }
}

const sleep = (ms) => new Promise((resolve) => { const timer = setTimeout(resolve, ms); if (timer && timer.unref) timer.unref(); });

/**
 * `dir`: where the posts are kept. `creators`: [{ id?, vanity?, name? }]. `fetch(url, init)`: one that carries the
 * person's sign-in (null: none, Chrome's alone). `fromBrowser()`: → [{ token }] Chrome's sign-ins, best first (null:
 * none). `keep(entry)`: a Chrome sign-in that opened more, kept. `plainFetch`: for the public pages and Chrome's sign-ins.
 */
function createPatreon({ dir, creators = DEFAULT_CREATORS, fetch = null, fromBrowser = null, keep = null, plainFetch = globalThis.fetch, pause = sleep, now = () => new Date(), log = () => {} }) {
  const browserTried = new Set();
  let running = null;

  async function getJson(f, url, init = {}) {
    for (let attempt = 0; ; attempt += 1) {
      const response = await f(url, { ...init, headers: { accept: 'application/vnd.api+json', ...(init.headers || {}) } });
      if ((response.status === 429 || response.status === 503) && attempt < RETRIES) {
        const after = Number(response.headers && response.headers.get && response.headers.get('retry-after'));
        try { await response.body?.cancel(); } catch { /* let go */ }
        await pause(Number.isFinite(after) && after > 0 ? Math.min(after, 120) * 1000 : 5000 * (attempt + 1));
        continue;
      }
      if (!response.ok) {
        try { await response.body?.cancel(); } catch { /* let go */ }
        throw new PatreonError(`Patreon answered ${response.status}`, response.status);
      }
      try { return await response.json(); } catch { throw new PatreonError('Patreon answered with something that is not JSON', response.status); }
    }
  }

  /** A sign-in from Chrome, sent as its cookie. */
  const withCookie = (token) => (url, init = {}) => plainFetch(url, { ...init, redirect: 'follow', headers: { 'user-agent': UA, ...(init.headers || {}), cookie: `session_id=${token}` } });
  const fromStage = (url, init = {}) => fetch(url, { ...init, credentials: 'include' });
  const publicly = (url, init = {}) => plainFetch(url, { ...init, headers: { 'user-agent': UA, ...(init.headers || {}) } });

  /** The campaign's id, name and page, from what is known of `creator` and Patreon's public pages. */
  async function campaignOf(creator) {
    let id = creator.id ? String(creator.id) : '';
    const vanity = creator.vanity ? String(creator.vanity) : '';
    if (!id && vanity) {
      const response = await publicly(`${ORIGIN}/${encodeURIComponent(vanity)}`, { headers: { accept: 'text/html' } });
      const html = response.ok ? await response.text() : '';
      const m = html.match(/\/api\/campaigns\/(\d+)/) || html.match(/campaigns\/(\d+)/) || html.match(/\\?"campaign\\?":\{\\?"data\\?":\{\\?"id\\?":\\?"(\d+)/);
      if (!m) throw new PatreonError(`No Patreon campaign found at patreon.com/${vanity}`, response.status);
      id = m[1];
    }
    if (!id) throw new PatreonError('A creator needs a campaign id or a page name');
    const known = { id, vanity, name: creator.name || vanity || id, url: vanity ? `${ORIGIN}/${vanity}` : `${ORIGIN}/` };
    try {
      const j = await getJson(publicly, `${ORIGIN}/api/campaigns/${id}?fields[campaign]=name,vanity,url&json-api-use-default-includes=false&json-api-version=1.0`);
      const a = (j && j.data && j.data.attributes) || {};
      return { id, vanity: a.vanity || known.vanity, name: a.name || known.name, url: a.url || known.url };
    } catch {
      return known;
    }
  }

  /** Every post of campaign `id`, as `f` may see them → { posts, locked }. */
  async function postsWith(f, id) {
    const posts = [], seen = new Set();
    let url = postsUrl(id);
    while (url) {
      if (seen.has(url)) break; // a cursor that does not move
      seen.add(url);
      const page = await getJson(f, url);
      for (const item of Array.isArray(page && page.data) ? page.data : []) if (item && item.type === 'post' && item.id) posts.push(postRecord(item));
      const next = page && page.links && page.links.next;
      url = next && patreonApi(next) && (page.data || []).length ? next : null;
      if (url) await pause(PAGE_GAP_MS);
    }
    const unique = [...new Map(posts.map((post) => [post.id, post])).values()];
    return { posts: unique, locked: unique.filter((post) => !post.canView).length };
  }

  async function syncCreator(creator) {
    const campaign = await campaignOf(creator);
    let best = null, chosen = null, failure = null;
    if (fetch) {
      try { best = await postsWith(fromStage, campaign.id); } catch (error) { failure = error; }
    }
    const tryBrowser = fromBrowser && (!best || best.locked > 0) && (!fetch || !browserTried.has(campaign.id));
    if (tryBrowser) {
      browserTried.add(campaign.id);
      let signIns = [];
      try { signIns = (await fromBrowser()) || []; } catch (error) { failure = failure || error; }
      for (const entry of signIns) {
        if (!entry || !entry.token) continue;
        let got = null;
        try { got = await postsWith(withCookie(entry.token), campaign.id); } catch (error) { failure = failure || error; }
        if (got && (!best || got.locked < best.locked)) { best = got; chosen = entry; }
        if (best && best.locked === 0) break;
      }
    }
    if (!best) throw failure || new PatreonError('No Patreon sign-in to fetch with');
    if (chosen && keep) { try { await keep(chosen); } catch (error) { log(`[patreon] Chrome's sign-in was not kept on the Stage: ${error.message}`); } }
    writeCreator(dir, { campaign, posts: best.posts, syncedAt: now().toISOString() });
    const readable = best.posts.length - best.locked;
    log(`[patreon] ${campaign.name}: ${best.posts.length} posts, ${readable} readable${chosen ? ' (Chrome\'s sign-in)' : ''}`);
    return { id: campaign.id, name: campaign.name, posts: best.posts.length, readable, fromBrowser: !!chosen };
  }

  /** Every creator fetched again → [{ id, name, posts, readable } | { creator, error }]. One sync at a time. */
  function sync() {
    if (running) return running;
    running = (async () => {
      const out = [];
      for (const creator of creators) {
        try { out.push(await syncCreator(creator)); } catch (error) {
          log(`[patreon] ${creator.name || creator.vanity || creator.id}: not fetched (${error.message})`);
          out.push({ creator: creator.name || creator.vanity || creator.id, error: error.message, status: error.status || 0 });
        }
      }
      return out;
    })().finally(() => { running = null; });
    return running;
  }

  return { sync, syncing: () => !!running };
}

module.exports = { createPatreon, postsUrl, patreonApi, PatreonError, DEFAULT_CREATORS, ORIGIN, UA };
