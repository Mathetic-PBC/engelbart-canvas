'use strict';

// The Patreon posts of the creators the person supports, as an MCP server over stdio (2026-12-18): `search`, `read` and
// `list` over what ./patreon.cjs keeps on this computer (./posts.cjs). Two ways it is started:
//
//  - by Engelbart's agents (Chat, Brainstorm, Discover, Create, Build): Claude Code (--mcp-config) or Codex (config.toml)
//    starts it with Engelbart's own executable as Node (ELECTRON_RUN_AS_NODE), as the paper tools are
//    (../bart/papers-mcp.cjs), only once some creator's posts are kept. It reads the folder it is given
//    (ENGELBART_PATREON_DIR) and nothing else, and holds no sign-in: Engelbart fetches the posts, not it.
//  - by Claude Code outside Engelbart (`claude mcp add -s user patreon …`), with ENGELBART_PATREON_CHROME=1: then, when
//    the posts it is asked about were fetched more than six hours ago or never, it fetches them first itself, with
//    Chrome's Patreon sign-in (macOS asks once to allow Chrome's key), so it answers whether Engelbart runs or not.
//
// What it answers is the posts' text as Markdown; it never shows a sign-in, and never writes but the cache.

const os = require('node:os');
const path = require('node:path');
const { readCache, searchPosts, findPost, listPosts, creatorLine, postHeading, postAnswer, DATE_RE, oldestSync } = require('./posts.cjs');

const STALE_MS = 6 * 60 * 60 * 1000;

/** Where Engelbart keeps the posts: its userData folder's `patreon` (electron-builder's productName, Engelbart). */
function defaultDir(platform = process.platform, env = process.env, home = os.homedir()) {
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Engelbart', 'patreon');
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Engelbart', 'patreon');
  return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Engelbart', 'patreon');
}

const names = (cache) => (cache.length ? cache.map((kept) => `${kept.campaign.name} (patreon.com/${kept.campaign.vanity}, ${kept.posts.length} posts)`).join('; ') : 'none fetched yet');
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const dateField = (what) => ({ type: 'string', description: `${what}, YYYY-MM-DD` });

/** The tools, their descriptions naming the creators kept. */
function patreonTools(cache) {
  const who = names(cache);
  return [
    {
      name: 'search',
      description: `Search the Patreon posts of creators the person pays for, kept on this computer: ${who}. These are posts for patrons that the open web does not have: essays, research notes, the written part of audio and video posts. Ranked by the words asked for; each result gives the post's title, date, address and the passage that matched. Read a post whole with read. Quote a post by its address.`,
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The words to find, e.g. "spaced repetition prompt writing"' },
          creator: { type: 'string', description: 'Only this creator: a name, or the page name in patreon.com/<name>' },
          since: dateField('Only posts published on or after this day'),
          until: dateField('Only posts published on or before this day'),
          limit: { type: 'integer', minimum: 1, maximum: 25, description: 'How many posts, 8 when not given' },
        },
        required: ['query'],
        additionalProperties: false,
      },
      annotations: { title: 'Search Patreon posts', ...READ_ONLY },
    },
    {
      name: 'read',
      description: `Read one Patreon post whole, as Markdown, by its address (https://www.patreon.com/…/posts/…), its id, or its title. Creators kept: ${who}. A long post comes a page at a time; the answer says the offset to read on from.`,
      inputSchema: {
        type: 'object',
        properties: {
          post: { type: 'string', description: 'The post\'s address, id or title' },
          offset: { type: 'integer', minimum: 0, description: 'Where in the post\'s text to start, for a long post' },
        },
        required: ['post'],
        additionalProperties: false,
      },
      annotations: { title: 'Read a Patreon post', ...READ_ONLY },
    },
    {
      name: 'list',
      description: `List Patreon posts newest first, with their dates, kinds and addresses: ${who}. Also says how many posts this sign-in can read and when they were last fetched.`,
      inputSchema: {
        type: 'object',
        properties: {
          creator: { type: 'string', description: 'Only this creator: a name, or the page name in patreon.com/<name>' },
          since: dateField('Only posts published on or after this day'),
          until: dateField('Only posts published on or before this day'),
          limit: { type: 'integer', minimum: 1, maximum: 200, description: 'How many posts, 30 when not given' },
          offset: { type: 'integer', minimum: 0, description: 'How many of the newest to skip' },
        },
        additionalProperties: false,
      },
      annotations: { title: 'List Patreon posts', ...READ_ONLY },
    },
  ];
}

const text = (body, isError = false) => ({ content: [{ type: 'text', text: body }], ...(isError ? { isError: true } : {}) });
const NOTHING_KEPT = 'No Patreon posts are kept on this computer yet. Engelbart fetches them with the Patreon sign-in on its Stage, or Chrome\'s, about a minute after it starts and every three hours after.';

/** One tool call over the posts in `dir` → an MCP result. `note`: a line put first (a fetch that failed). */
function callTool(dir, name, args = {}, { note = '' } = {}) {
  const given = args && typeof args === 'object' ? args : {};
  const cache = readCache(dir);
  const lead = note ? `${note}\n\n` : '';
  if (!cache.length) return text(`${lead}${NOTHING_KEPT}`, true);
  for (const key of ['since', 'until']) if (given[key] && !DATE_RE.test(String(given[key]))) return text(`${key} must be a day written YYYY-MM-DD.`, true);
  const header = cache.map(creatorLine).join('\n');
  if (name === 'search') {
    const query = String(given.query || '').trim();
    if (!query) return text('search needs a query.', true);
    const hits = searchPosts(cache, query, given);
    if (!hits.length) return text(`${lead}${header}\n\nNo post matches “${query}”${given.creator ? ` from ${given.creator}` : ''}.`);
    const lines = hits.map((hit, n) => [`${n + 1}. ${postHeading(hit.creator, hit.post)}`, `   ${hit.post.url}`, ...(hit.snippet ? [`   ${hit.snippet}`] : [])].join('\n'));
    return text(`${lead}${header}\n\n${hits.length} post${hits.length === 1 ? '' : 's'} for “${query}”, best first:\n\n${lines.join('\n\n')}`);
  }
  if (name === 'read') {
    const found = findPost(cache, given.post);
    if (!found) return text(`${lead}No kept post is ${JSON.stringify(String(given.post || ''))}. Find one with search or list.`, true);
    return text(`${lead}${postAnswer(found, given.offset)}`);
  }
  if (name === 'list') {
    const { total, items } = listPosts(cache, given);
    const from = Math.max(0, Number(given.offset) || 0);
    const lines = items.map(({ creator, post }) => `- ${postHeading(creator, post)}\n  ${post.url}`);
    const more = from + items.length < total ? `\n\n(${total - from - items.length} older: list again with offset ${from + items.length})` : '';
    return text(`${lead}${header}\n\n${total} post${total === 1 ? '' : 's'}${items.length < total ? `, ${from + 1} to ${from + items.length} shown` : ''}:\n\n${lines.join('\n')}${more}`);
  }
  return text(`No tool named ${name}.`, true);
}

/**
 * Outside Engelbart (ENGELBART_PATREON_CHROME=1, macOS): posts fetched with Chrome's sign-in when they are older than six
 * hours or none are kept, one fetch at a time. → () => Promise<string>: '' or a line saying why the fetch failed.
 */
function chromeRefresher(dir, { now = () => Date.now(), patreon = null } = {}) {
  let made = patreon, going = null;
  const build = () => {
    const { createPatreon } = require('./patreon.cjs');
    const { createChromeSignIn } = require('../curius/chrome-signin.cjs');
    const { keychainRunner } = require('../browser/import-cookies.cjs');
    let key = null; // Chrome's Keychain key, asked once while this server runs
    const chrome = createChromeSignIn({
      supportDir: path.join(os.homedir(), 'Library', 'Application Support'),
      keychain: (name) => { if (!key) key = keychainRunner(name, undefined, { timeoutMs: 120000 }).catch((error) => { key = null; throw error; }); return key; },
      cookie: { hosts: ['www.patreon.com', '.patreon.com'], name: 'session_id' },
    });
    return createPatreon({ dir, fromBrowser: () => chrome.tokens(), log: (line) => process.stderr.write(`${line}\n`) });
  };
  return async () => {
    if (now() - oldestSync(dir) < STALE_MS) return '';
    if (!going) {
      going = (async () => {
        made = made || build();
        const results = await made.sync();
        const failed = results.filter((result) => result.error);
        return failed.length ? `Fetching from Patreon failed (${failed.map((f) => `${f.creator}: ${f.error}`).join('; ')}); what was kept before is used.` : '';
      })().catch((error) => `Fetching from Patreon failed (${error.message}); what was kept before is used.`).finally(() => { going = null; });
    }
    return going;
  };
}

async function main() {
  const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
  const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
  const { ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js');
  const dir = process.env.ENGELBART_PATREON_DIR || defaultDir();
  const refresh = process.env.ENGELBART_PATREON_CHROME === '1' && process.platform === 'darwin' ? chromeRefresher(dir) : async () => '';
  const server = new Server({ name: 'engelbart-patreon', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: patreonTools(readCache(dir)) }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const note = await refresh().catch(() => '');
    return callTool(dir, params.name, params.arguments, { note });
  });
  await server.connect(new StdioServerTransport());
}
if (require.main === module) main().catch(() => { process.stderr.write('Engelbart\'s Patreon tools failed to start.\n'); process.exitCode = 1; });

module.exports = { main, patreonTools, callTool, chromeRefresher, defaultDir, STALE_MS };
