'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const Module = require('node:module');
const React = require('react');
const runtime = require('react/jsx-runtime');
const { renderToStaticMarkup } = require('react-dom/server');
const { buildSync } = require('esbuild');
const { createTools } = require('../src/main/tools/manager.cjs');
const { createFakeTools } = require('../src/main/tools/fake.cjs');

const elements = [];
const recording = { ...runtime };
for (const name of ['jsx', 'jsxs']) recording[name] = (...args) => {
  const element = runtime[name](...args); elements.push(element); return element;
};
const filename = path.join(__dirname, '__connections-ui.cjs');
const built = buildSync({ entryPoints: [path.join(__dirname, '../src/renderer/workspace/Connections.jsx')], bundle: true,
  platform: 'node', format: 'cjs', jsx: 'automatic', write: false, external: ['react', 'react-dom'] });
const compiled = new Module(filename, module);
compiled.paths = module.paths;
compiled.require = function (id) { return id === 'react/jsx-runtime' ? recording : Module.prototype.require.call(this, id); };
const previousWindow = global.window;
const bridge = {};
global.window = { engelbartAPI: bridge };
try { compiled._compile(built.outputFiles[0].text, filename); }
finally { if (previousWindow === undefined) delete global.window; else global.window = previousWindow; }
const { ConnectionsPage, GithubConnection, githubAction, ZoteroConnection, zoteroAction, ToolConnection, toolAction, watchTools, TOOL_CONNECTIONS, CuriusConnection } = compiled.exports;
const signedOut = { configured: true, connected: false, pending: null, error: '', installUrl: '' };
const zoteroSignedOut = { configured: true, connected: false, username: '', userID: '', persisted: true, pending: null, error: '' };
const render = (status, extra = {}) => {
  elements.length = 0;
  return renderToStaticMarkup(React.createElement(GithubConnection, { status, ...extra }));
};
const action = name => elements.find(element => element.props['data-connection-action'] === name);

test('GitHub offers an explicit Connect action', () => {
  const actions = [];
  const html = render(signedOut, { onAction: name => actions.push(name) });
  assert.match(html, /GitHub/);
  assert.match(html, /Not connected/);
  assert.doesNotMatch(html, /Overleaf|Google|Zotero|repository|Sign in with/);
  assert.deepEqual(actions, [], 'rendering does not start authentication');
  action('connect').props.onClick();
  assert.deepEqual(actions, ['connect']);
});

test('connected account exposes its actions through a closed options menu', () => {
  const actions = [];
  const html = render({ ...signedOut, connected: true, login: 'researcher', persisted: true, installUrl: 'https://github.com/apps/example/installations/new' }, { onAction: name => actions.push(name) });
  assert.match(html, /Connected · @researcher/);
  assert.equal(action('connect'), undefined);
  assert.doesNotMatch(html, /Manage access|Repository access|Disconnect/);
  const options = elements.find(element => element.props['data-github-actions']);
  assert.equal(options.props['aria-haspopup'], 'menu');
  assert.equal(options.props['aria-expanded'], false);
  assert.equal(options.props.disabled, false);
  assert.deepEqual(actions, [], 'rendering the connected account performs no action');
});

test('connection options center the dots as an icon, independent of font metrics', () => {
  render({ ...signedOut, connected: true, login: 'researcher', persisted: true });
  const options = elements.find(element => element.props['data-github-actions']);
  assert.equal(options.props.style.alignItems, 'center');
  assert.equal(options.props.style.justifyContent, 'center');
  assert.equal(options.props.style.width, 28);
  assert.equal(options.props.style.height, 28);
  const icon = options.props.children;
  assert.equal(icon.type, 'svg');
  assert.equal(icon.props['aria-hidden'], 'true');
  assert.equal(icon.props.viewBox, '0 0 16 16');
  assert.deepEqual(icon.props.children.map(dot => [dot.props.cx, dot.props.cy]), [['3', '8'], ['8', '8'], ['13', '8']]);
});

test('pending browser sign-in can be cancelled or reopened', () => {
  const actions = [];
  const html = render({ ...signedOut, pending: { kind: 'browser' } }, { onAction: name => actions.push(name) });
  assert.match(html, /Connecting…/);
  assert.doesNotMatch(html, /Waiting for sign-in|Finish signing in in Stage/);
  assert.equal(action('reopen').props['aria-label'], 'Open GitHub sign-in in your browser');
  assert.doesNotMatch(html, /Stage|Open browser again/);
  assert.doesNotMatch(html, /Copy code/);
  assert.equal(action('connect'), undefined);
  action('cancel').props.onClick(); action('reopen').props.onClick();
  assert.deepEqual(actions, ['cancel', 'reopen']);
});

test('legacy device authorization retains its code and copy action', () => {
  const actions = [];
  const html = render({ ...signedOut, pending: { kind: 'device', userCode: 'ABCD-EFGH' } }, { onAction: name => actions.push(name) });
  assert.match(html, /ABCD-EFGH/);
  action('copy').props.onClick();
  assert.deepEqual(actions, ['copy']);
});

test('auth errors remain visible and allow reconnecting', () => {
  const html = render({ ...signedOut, error: 'Your GitHub sign-in expired.' });
  assert.match(html, /role="alert"/);
  assert.match(html, /Your GitHub sign-in expired/);
  assert.equal(action('connect').props.children, 'Reconnect');
  assert.match(render(signedOut, { error: 'Could not open your browser.' }), /Could not open your browser/);
});

test('loading, unavailable configuration and busy states cannot start duplicate actions', () => {
  assert.match(render(null), /Checking connection/);
  assert.equal(action('connect').props.disabled, true);
  assert.match(render({ ...signedOut, configured: false }), /Not configured/);
  assert.equal(action('connect').props.disabled, true);
  assert.match(render(signedOut, { busy: 'connect' }), /Connecting…/);
  assert.equal(action('connect').props.disabled, true);
  render({ ...signedOut, connected: true, installUrl: 'https://github.com/apps/example/installations/new' }, { busy: 'disconnect' });
  assert.equal(elements.find(element => element.props['data-github-actions']).props.disabled, true);
});

test('a non-persisted connection does not imply it will survive quitting', () => {
  assert.match(render({ ...signedOut, connected: true, persisted: false }), /Connected until Engelbart quits/);
  assert.equal(action('manage'), undefined, 'no broken access action without its URL');
});

test('every GitHub page in Connections opens through github-open, in the default browser', async () => {
  const calls = [];
  Object.assign(bridge, {
    githubOpen: async (which) => { calls.push(['githubOpen', which]); return true; },
    githubConnect: async () => { calls.push(['githubConnect']); return { ...signedOut, pending: { kind: 'browser' } }; },
    githubCancel: async () => { calls.push(['githubCancel']); return signedOut; },
    githubDisconnect: async () => { calls.push(['githubDisconnect']); return signedOut; },
    copyText: async (value) => { calls.push(['copyText', value]); return true; },
  });
  try {
    assert.equal(await githubAction('manage', signedOut), null);
    assert.equal(await githubAction('reopen', signedOut), null);
    assert.deepEqual(calls, [['githubOpen', 'install'], ['githubOpen', 'device']], 'Repository access and the sign-in page: the default browser');
    calls.length = 0;
    assert.equal((await githubAction('connect', signedOut)).pending.kind, 'browser');
    await githubAction('cancel', signedOut);
    await githubAction('disconnect', signedOut);
    await githubAction('copy', { ...signedOut, pending: { kind: 'device', userCode: 'ABCD-EFGH' } });
    assert.deepEqual(calls, [['githubConnect'], ['githubCancel'], ['githubDisconnect'], ['copyText', 'ABCD-EFGH']]);
  } finally {
    for (const key of Object.keys(bridge)) delete bridge[key];
  }
});

test('the connected options are Repository access and Disconnect, and no Refresh that nothing would show', () => {
  render({ ...signedOut, connected: true, login: 'researcher', installUrl: 'https://github.com/apps/example/installations/new' }, { onAction: () => {} });
  const menu = elements.find(element => element.props.provider === 'github');
  assert.deepEqual(menu.props.items.map(item => item.action), ['manage', 'disconnect']);
  render({ ...signedOut, connected: true, login: 'researcher' }, { onAction: () => {} });
  assert.deepEqual(elements.find(element => element.props.provider === 'github').props.items.map(item => item.action), ['disconnect']);
});

test('Connections is a page of the Settings window, not an icon in the top-right controls (MATH-64), nor a row of the sidebar (2026-10-13: "it should just be in settings")', () => {
  const controls = fs.readFileSync(path.join(__dirname, '../src/renderer/ui/WindowControls.jsx'), 'utf8');
  assert.doesNotMatch(controls, /<Connections|import Connections/);
  assert.match(controls, /\{!bare && <SandboxNotifications \/>\}\s*\{\(!bare \|\| \(test && test\.testMode\)\) && <Settings test=\{test\} \/>\}/);
  // On onboarding's screens no bell, and the gear only while test mode is on (From Amitav, 2026-10-15; Hudson: "show the
  // settings icon if i am in test mode").
  assert.match(fs.readFileSync(path.join(__dirname, '../src/renderer/App.jsx'), 'utf8'), /<WindowControls bare=\{phase === 'create'\}/);
  const css = fs.readFileSync(path.join(__dirname, '../src/renderer/styles.css'), 'utf8');
  assert.doesNotMatch(css, /connections-trigger/);
  const rail = fs.readFileSync(path.join(__dirname, '../src/renderer/workspace/Rail.jsx'), 'utf8');
  assert.doesNotMatch(rail, /ConnectionsPanel|ConnectionsPage|GithubConnection|ZoteroConnection|data-sb-fixed-row="connections"/, 'no Connections in the sidebar');
  const panels = fs.readFileSync(path.join(__dirname, '../src/renderer/workspace/SidebarPanels.jsx'), 'utf8');
  assert.doesNotMatch(panels, /ConnectionsPanel|githubConnect|zoteroConnect|githubDisconnect|zoteroDisconnect/);
  const settings = fs.readFileSync(path.join(__dirname, '../src/renderer/ui/Settings.jsx'), 'utf8');
  assert.match(settings, /\{ id: 'connections', section: 'Settings', title: 'Connections', icon: BLOCKS_ICON, Body: ConnectionsPage,/, 'the page wears the four blocks the sidebar\'s row had');
  const source = fs.readFileSync(path.join(__dirname, '../src/renderer/workspace/Connections.jsx'), 'utf8');
  assert.doesNotMatch(source, /createPortal|usePlaced|export default/, 'no popover left: no portal, no placing, no trigger');
});

test('the page holds four rows in a group of Settings\' own: GitHub, Zotero, then Claude Code and Codex, with no popover header or ×', () => {
  Object.assign(bridge, { githubStatus: async () => signedOut, onGithub: () => () => {}, zoteroStatus: async () => zoteroSignedOut, onZotero: () => () => {}, tools: async () => ({}), onTools: () => () => {} });
  try {
    elements.length = 0;
    const html = renderToStaticMarkup(React.createElement(ConnectionsPage));
    assert.deepEqual([...html.matchAll(/data-connection="([^"]+)"/g)].map(match => match[1]), ['github', 'zotero', 'claude', 'codex']);
    assert.match(html, /^<section aria-label="Accounts" data-connections-page="1">/);
    assert.equal((html.match(/Checking connection…/g) || []).length, 2, 'GitHub and Zotero before their first status');
    assert.equal((html.match(/Checking…/g) || []).length, 2, 'Claude Code and Codex before the first snapshot');
    assert.doesNotMatch(html, /Close connections|role="dialog"|data-connections-panel|×/);
    assert.equal((html.match(/aria-hidden="true" style="height:1px/g) || []).length, 3, 'hairlines between the four rows, as Model\'s groups have');
  } finally {
    for (const key of Object.keys(bridge)) delete bridge[key];
  }
});

// Claude Code and Codex (2026-10-03): rows drawn from the snapshots the tools manager sends, over a pretend machine
// (ENGELBART_TOOLS_FAKE's, src/main/tools/fake.cjs).
async function machine(spec, { delayMs = 0 } = {}) {
  const fake = createFakeTools(spec, { delayMs, sleep: async () => {} });
  let pretend = {};
  const seen = [];
  const tools = createTools({ readTools: () => pretend, writeTools: (value) => { pretend = value; return null; }, detect: fake.detect, actions: fake.actions,
    signInProcess: fake.signInProcess, signOutProcess: fake.signOutProcess, onChange: (snapshot) => seen.push(snapshot) });
  await tools.check();
  return { tools, seen };
}
const renderTool = (id, tool, extra = {}) => {
  elements.length = 0;
  return renderToStaticMarkup(React.createElement(ToolConnection, { id, tool, onAction: () => {}, ...extra }));
};

test('Claude Code and Codex: Connected · the account, the version in the tooltip, and Sign out behind the options menu', async () => {
  const { tools } = await machine({ claude: '2.1.300', codex: '0.155.1' });
  const actions = [];
  const html = renderTool('claude', tools.snapshot().tools.claude, { onAction: name => actions.push(name) });
  assert.match(html, /Claude Code/);
  assert.match(html, /role="status"[^>]*><span[^>]*>Connected · researcher@example\.com<\/span>/, 'like GitHub\'s row, without the @');
  assert.doesNotMatch(html, /Signed in|role="status"[^>]*>[^<]*<span[^>]*>[^<]*2\.1\.300/, 'no version on the status line');
  assert.match(html, /title="Claude Code 2\.1\.300"/, 'the version is the row\'s tooltip');
  assert.doesNotMatch(html, /Sign out|role="alert"/, 'the menu is closed');
  const menu = elements.find(element => element.props.provider === 'claude');
  assert.equal(menu.props.label, 'Claude Code');
  assert.deepEqual(menu.props.items, [{ action: 'sign-out', label: 'Sign out' }]);
  assert.equal(elements.find(element => element.props['data-claude-actions']).props.disabled, false);
  assert.equal(action('sign-in'), undefined);
  menu.props.onAction('sign-out');
  assert.deepEqual(actions, ['sign-out']);
  const codex = renderTool('codex', tools.snapshot().tools.codex);
  assert.match(codex, /Codex[\s\S]*Connected · researcher@example\.com/);
  assert.match(codex, /title="Codex 0\.155\.1"/);
  assert.match(renderTool('claude', tools.snapshot().tools.claude, { busy: 'sign-out' }), /Signing out…/);
  assert.equal(elements.find(element => element.props['data-claude-actions']).props.disabled, true, 'no second action while one runs');
});

test('signed in as nobody the CLI names: plain Connected, the version still in the tooltip', async () => {
  const { tools } = await machine({ claude: '2.1.300', codex: '0.155.1' });
  const claude = renderTool('claude', { ...tools.snapshot().tools.claude, account: null });
  assert.match(claude, /role="status"[^>]*><span[^>]*>Connected<\/span>/);
  assert.doesNotMatch(claude, /Connected ·|Signed in/);
  assert.match(claude, /title="Claude Code 2\.1\.300"/);
  assert.match(renderTool('codex', { ...tools.snapshot().tools.codex, account: null }), /role="status"[^>]*><span[^>]*>Connected<\/span>/);
  const checking = renderTool('claude', { ...tools.snapshot().tools.claude, busy: { action: 'check' } });
  assert.match(checking, /Connected · researcher@example\.com/, 'a check before an @bart turn leaves the line as it is');
  const signedOut = renderTool('claude', { ...tools.snapshot().tools.claude, status: 'signed-out', signedIn: false, account: null });
  assert.match(signedOut, /Not signed in/);
  assert.doesNotMatch(signedOut, /Connected|title="/, 'no account, and no tooltip, once signed out');
});

test('signed out: Sign in; a Codex API-key sign-in counts as signed out and says why in red', async () => {
  const { tools } = await machine({ claude: '2.1.300 signed-out' });
  const actions = [];
  const html = renderTool('claude', tools.snapshot().tools.claude, { onAction: name => actions.push(name) });
  assert.match(html, /Not signed in/);
  assert.equal(action('sign-in').props.children, 'Sign in');
  assert.equal(action('sign-in').props.disabled, false);
  assert.equal(elements.find(element => element.props.provider === 'claude'), undefined, 'no Sign out while signed out');
  action('sign-in').props.onClick();
  assert.deepEqual(actions, ['sign-in']);
  const apiKey = { ...tools.snapshot().tools.codex, status: 'signed-out', signedIn: false, error: 'Codex is signed in with an API key; Engelbart uses a ChatGPT sign-in (run `codex login`).' };
  const codex = renderTool('codex', apiKey);
  assert.match(codex, /Not signed in/);
  assert.match(codex, /role="alert"[^>]*>Codex is signed in with an API key/);
  assert.match(renderTool('claude', tools.snapshot().tools.claude, { error: 'Could not sign out of Claude Code: refused' }), /role="alert"[^>]*>Could not sign out of Claude Code: refused/, 'an action\'s own error');
});

test('signing in: finish in the browser, Cancel, and Reopen page once the CLI has printed one', async () => {
  const { tools, seen } = await machine({ codex: '0.155.1 signed-out' }, { delayMs: 60_000 });
  const signing = tools.signIn('codex');
  const actions = [];
  const before = renderTool('codex', tools.snapshot().tools.codex, { onAction: name => actions.push(name) });
  assert.match(before, /Finish signing in in your browser/);
  assert.equal(action('reopen'), undefined, 'no page yet');
  assert.equal(action('cancel').props.children, 'Cancel');
  for (let n = 0; n < 100 && !tools.snapshot().tools.codex.busy?.url; n += 1) await new Promise(resolve => setTimeout(resolve, 20));
  const html = renderTool('codex', seen[seen.length - 1].tools.codex, { onAction: name => actions.push(name) });
  assert.match(html, /Finish signing in in your browser/);
  assert.doesNotMatch(html, /role="alert"/);
  assert.equal(action('reopen').props.children, 'Reopen page');
  assert.equal(action('sign-in'), undefined);
  action('reopen').props.onClick(); action('cancel').props.onClick();
  assert.deepEqual(actions, ['reopen', 'cancel']);
  assert.match(renderTool('codex', tools.snapshot().tools.codex, { busy: 'cancel' }), /Cancelling…/);
  tools.cancelSignIn('codex');
  await signing;
  assert.match(renderTool('codex', tools.snapshot().tools.codex), /Not signed in/, 'cancelled: signed out as before');
});

test('missing: Install; a broken one: Try again; before the first snapshot: Checking…, and no button', async () => {
  const { tools } = await machine({ claude: 'missing', codex: 'broken' });
  const actions = [];
  assert.match(renderTool('claude', tools.snapshot().tools.claude, { onAction: name => actions.push(name) }), /Not installed/);
  assert.equal(action('install').props.children, 'Install');
  action('install').props.onClick();
  assert.deepEqual(actions, ['install']);
  const broken = renderTool('codex', tools.snapshot().tools.codex);
  assert.match(broken, /Not working/);
  assert.match(broken, /role="alert"[^>]*>Codex did not start/);
  assert.equal(action('retry').props.children, 'Try again');
  const installing = renderTool('claude', { ...tools.snapshot().tools.claude, busy: { action: 'install', phase: null } });
  assert.match(installing, /Connecting…/, '2026-10-14: an agent being installed reads "Connecting…" (Hudson: "it should say connecting instead")');
  assert.equal(elements.some(element => element.type === 'button'), false, 'nothing to press while it installs');
  const unknown = renderTool('codex', undefined);
  assert.match(unknown, /Codex[\s\S]*Checking…/);
  assert.equal(elements.some(element => element.type === 'button'), false);
});

test('each Claude Code / Codex action calls what the setup dialog calls; pages open only through open-external', async () => {
  const calls = [];
  const record = name => async (...args) => { calls.push([name, ...args]); return name === 'toolsSignOut' ? { ok: true, error: null } : true; };
  Object.assign(bridge, Object.fromEntries(['toolsInstall', 'toolsUpdate', 'toolsSignIn', 'toolsCancelSignIn', 'toolsCheck', 'toolsSignOut', 'openExternal'].map(name => [name, record(name)])));
  try {
    const { tools } = await machine({ claude: '2.1.300 signed-out', codex: 'broken' });
    const claude = tools.snapshot().tools.claude;
    const codex = tools.snapshot().tools.codex;
    await toolAction('install', { ...claude, status: 'missing', installed: false });
    await toolAction('update', claude);
    await toolAction('sign-in', claude);
    await toolAction('cancel', claude);
    await toolAction('retry', codex);
    await toolAction('retry', { ...codex, installed: false });
    assert.deepEqual(await toolAction('sign-out', codex), { ok: true, error: null });
    assert.deepEqual(calls, [['toolsInstall', ['claude']], ['toolsUpdate', 'claude'], ['toolsSignIn', 'claude'], ['toolsCancelSignIn', 'claude'], ['toolsCheck'], ['toolsInstall', ['codex']], ['toolsSignOut', 'codex']]);
    calls.length = 0;
    await toolAction('reopen', { ...claude, busy: { action: 'sign-in', url: 'https://claude.ai/oauth/authorize?state=abc' } });
    assert.equal(toolAction('reopen', { ...claude, busy: { action: 'sign-in', url: null } }), null, 'no page, nothing to open');
    assert.deepEqual(calls, [['openExternal', 'https://claude.ai/oauth/authorize?state=abc']], 'the default browser, never Stage');
    const source = fs.readFileSync(path.join(__dirname, '../src/renderer/workspace/Connections.jsx'), 'utf8');
    assert.doesNotMatch(source, /browserOpen|openStage|window\.open/);
  } finally {
    for (const key of Object.keys(bridge)) delete bridge[key];
  }
});

test('the page reads the snapshot when it opens, follows every change, and lets go when it closes', async () => {
  const listeners = new Set();
  let answer;
  const first = { checked: true, tools: { claude: { id: 'claude' } } };
  const later = { checked: true, tools: { claude: { id: 'claude', busy: { action: 'sign-in' } } } };
  Object.assign(bridge, {
    tools: () => new Promise(resolve => { answer = resolve; }),
    onTools: (callback) => { listeners.add(callback); return () => listeners.delete(callback); },
  });
  try {
    const taken = [];
    const stop = watchTools(snapshot => taken.push(snapshot));
    assert.equal(listeners.size, 1);
    answer(first); await new Promise(resolve => setImmediate(resolve));
    for (const listener of listeners) listener(later);
    assert.deepEqual(taken, [first, later]);
    stop();
    assert.equal(listeners.size, 0, 'unsubscribed on close');

    taken.length = 0;
    const again = watchTools(snapshot => taken.push(snapshot));
    for (const listener of listeners) listener(later);
    answer(first); await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(taken, [later], 'an answer that comes after a change is no newer than it');
    again();
    const closed = watchTools(snapshot => taken.push(snapshot));
    closed();
    answer(first); await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(taken, [later], 'nothing is taken once closed');
  } finally {
    for (const key of Object.keys(bridge)) delete bridge[key];
  }
});

test('the page shows Zotero under GitHub, then Claude Code and Codex, and watches the tools while it is open', () => {
  assert.deepEqual([...TOOL_CONNECTIONS], ['claude', 'codex']);
  const source = fs.readFileSync(path.join(__dirname, '../src/renderer/workspace/Connections.jsx'), 'utf8');
  assert.match(source, /<GithubConnection [^\n]*\/>\n\s*<ZoteroConnection [^\n]*\/>\n\s*\{typeof api\.curiusStatus === 'function' && <CuriusConnection [^\n]*\/>\}\n\s*\{TOOL_CONNECTIONS\.map\(name => <ToolConnection key=\{name\} id=\{name\} tool=\{tools\?\.tools\?\.\[name\]\}/);
  assert.match(source, /React\.useEffect\(\(\) => watchTools\(setTools\), \[\]\)/, 'watched while the page is open');
});

// Zotero (MATH-65): the account row, laid out as GitHub's; its status comes from src/main/zotero/connection.cjs.
const renderZotero = (status, extra = {}) => {
  elements.length = 0;
  return renderToStaticMarkup(React.createElement(ZoteroConnection, { status, onAction: () => {}, ...extra }));
};

test('Zotero: Not connected and Connect; rendering starts nothing', () => {
  const actions = [];
  const html = renderZotero(zoteroSignedOut, { onAction: name => actions.push(name) });
  assert.match(html, /data-connection="zotero"/);
  assert.match(html, /Zotero/);
  assert.match(html, /Not connected/);
  assert.deepEqual(actions, []);
  assert.equal(action('connect').props.children, 'Connect');
  assert.equal(action('connect').props.disabled, false);
  action('connect').props.onClick();
  assert.deepEqual(actions, ['connect']);
  assert.match(renderZotero(zoteroSignedOut, { busy: 'connect' }), /Connecting…/);
  assert.equal(action('connect').props.disabled, true, 'no second sign-in while one starts');
  assert.match(renderZotero(null), /Checking connection…/);
  assert.equal(action('connect').props.disabled, true);
});

test('Zotero: while the browser sign-in waits, "Finish signing in in your browser" and Cancel', () => {
  const actions = [];
  const html = renderZotero({ ...zoteroSignedOut, pending: { kind: 'browser', expiresAt: 1 } }, { onAction: name => actions.push(name) });
  assert.match(html, /Finish signing in in your browser/);
  assert.equal(action('connect'), undefined);
  assert.equal(action('cancel').props.children, 'Cancel');
  action('cancel').props.onClick();
  assert.deepEqual(actions, ['cancel']);
  assert.match(renderZotero({ ...zoteroSignedOut, pending: { kind: 'browser', expiresAt: 1 } }, { busy: 'cancel' }), /Cancelling…/);
  assert.equal(action('cancel').props.disabled, true);
});

test('Zotero: Connected · the username, Sync now and Disconnect behind the options menu', () => {
  const actions = [];
  const html = renderZotero({ ...zoteroSignedOut, connected: true, username: 'researcher', userID: '475425' }, { onAction: name => actions.push(name) });
  assert.match(html, /role="status"[^>]*><span[^>]*>Connected · researcher<\/span>/);
  assert.doesNotMatch(html, /Disconnect|475425|role="alert"/, 'the menu is closed; the user id is not shown');
  assert.equal(action('connect'), undefined);
  const menu = elements.find(element => element.props.provider === 'zotero');
  assert.equal(menu.props.label, 'Zotero');
  assert.deepEqual(menu.props.items, [{ action: 'sync', label: 'Sync now' }, { action: 'disconnect', label: 'Disconnect', separator: true }]);
  menu.props.onAction('sync');
  menu.props.onAction('disconnect');
  assert.deepEqual(actions, ['sync', 'disconnect']);
  assert.match(renderZotero({ ...zoteroSignedOut, connected: true, username: 'researcher' }, { busy: 'disconnect' }), /Disconnecting…/);
  assert.equal(elements.find(element => element.props['data-zotero-actions']).props.disabled, true);
  assert.match(renderZotero({ ...zoteroSignedOut, connected: true, username: 'researcher', persisted: false }), /Connected until Engelbart quits/);
  assert.match(renderZotero({ ...zoteroSignedOut, connected: true, username: '' }), /role="status"[^>]*><span[^>]*>Connected<\/span>/);
});

test('Zotero (MATH-65 build 2): the row says where the library\'s mirror stands', () => {
  const connected = { ...zoteroSignedOut, connected: true, username: 'researcher' };
  assert.match(renderZotero({ ...connected, sync: { state: 'syncing', items: 0, syncedAt: '', error: '' } }), /data-zotero-sync="syncing" role="status"[^>]*>.*<span[^>]*>Syncing…<\/span>/);
  assert.match(renderZotero({ ...connected, sync: { state: 'synced', items: 1204, syncedAt: 'x', error: '' } }), /data-zotero-sync="synced"[^>]*>.*Synced · 1204 items/);
  assert.match(renderZotero({ ...connected, sync: { state: 'synced', items: 1, syncedAt: 'x', error: '' } }), /Synced · 1 item</);
  assert.match(renderZotero({ ...connected, sync: { state: 'error', items: 3, syncedAt: 'x', error: 'Zotero asked to slow down.' } }), /data-zotero-sync="error" role="alert" style="[^"]*var\(--red-600\)[^"]*">.*Zotero asked to slow down\./);
  assert.doesNotMatch(renderZotero({ ...connected, sync: { state: 'idle', items: 0, syncedAt: '', error: '' } }), /data-zotero-sync/, 'nothing synced yet, nothing said');
  assert.doesNotMatch(renderZotero({ ...connected, sync: { state: 'synced', items: 2 } }, { busy: 'disconnect' }), /Synced/, 'not while disconnecting');
  // Build 5: groups counted, and a group that could not be synced said under the line, in red.
  const groups = renderZotero({ ...connected, sync: { state: 'synced', items: 40, groups: 2, problems: [{ name: 'Lab Readings', error: 'Zotero is not answering right now.' }] } });
  assert.match(groups, /Synced · 40 items · 2 groups/);
  assert.match(groups, /data-zotero-groups="true" role="alert" style="[^"]*var\(--red-600\)[^"]*">Lab Readings: Zotero is not answering right now\.</);
  assert.doesNotMatch(renderZotero({ ...connected, sync: { state: 'synced', items: 40, groups: 2, problems: [] } }), /data-zotero-groups/);
});

test('Zotero: the sign-in\'s error, or an action\'s, in red, with Connect to try again', () => {
  const html = renderZotero({ ...zoteroSignedOut, error: 'Cancelled on Zotero.' });
  assert.match(html, /role="alert" style="[^"]*var\(--red-600\)[^"]*">Cancelled on Zotero\.<\/p>/);
  assert.equal(action('connect').props.disabled, false);
  assert.match(renderZotero(zoteroSignedOut, { error: 'Zotero is not available' }), /role="alert"[^>]*>Zotero is not available/);
  assert.doesNotMatch(renderZotero({ ...zoteroSignedOut, error: 'old', pending: { kind: 'browser' } }), /role="alert"/, 'a new sign-in hides the last one\'s error');
});

test('Zotero: each action calls its bridge method', async () => {
  const calls = [];
  Object.assign(bridge, {
    zoteroConnect: async () => { calls.push('zoteroConnect'); return { ...zoteroSignedOut, pending: { kind: 'browser' } }; },
    zoteroCancel: async () => { calls.push('zoteroCancel'); return zoteroSignedOut; },
    zoteroDisconnect: async () => { calls.push('zoteroDisconnect'); return zoteroSignedOut; },
    zoteroSync: async () => { calls.push('zoteroSync'); return { ...zoteroSignedOut, connected: true, sync: { state: 'syncing' } }; },
  });
  try {
    assert.equal((await zoteroAction('connect')).pending.kind, 'browser');
    await zoteroAction('cancel');
    assert.equal((await zoteroAction('sync')).sync.state, 'syncing');
    await zoteroAction('disconnect');
    assert.equal(zoteroAction('reopen'), null);
    assert.deepEqual(calls, ['zoteroConnect', 'zoteroCancel', 'zoteroSync', 'zoteroDisconnect']);
  } finally {
    for (const key of Object.keys(bridge)) delete bridge[key];
  }
});

// Curius signed out while connected (2026-12-11): Curius refused the Stage's sign-in from before its move and the row
// said "Connected" with only Disconnect, so nothing went for four days and nothing in the row could fix it.
test('Curius: a refused sign-in says so and offers Sign in again beside Disconnect; connected and signed in, no such button', () => {
  const curiusStatus = { connected: true, name: 'Hudson M', sent: 139, write: true, read: true, everyone: false, signedOut: false, error: '' };
  const renderCurius = (status, extra = {}) => { elements.length = 0; return renderToStaticMarkup(React.createElement(CuriusConnection, { status, onAction: () => {}, ...extra })); };
  let html = renderCurius(curiusStatus);
  assert.match(html, /Connected · Hudson M/);
  assert.equal(action('connect'), undefined);
  const actions = [];
  html = renderCurius({ ...curiusStatus, signedOut: true, error: 'Sign in to Curius again.' }, { onAction: (name) => actions.push(name) });
  assert.match(html, /Signed out · Hudson M/);
  assert.match(html, /wait here until you sign in again/);
  assert.equal(action('connect').props.children, 'Sign in again');
  action('connect').props.onClick();
  assert.deepEqual(actions, ['connect']);
  assert.match(html, /data-connection-menu|Disconnect|aria-haspopup/, 'Disconnect stays');
  html = renderCurius({ ...curiusStatus, signedOut: true, pending: true }, { busy: 'connect' });
  assert.match(html, /Sign in to Curius in the window that opened/);
  assert.equal(action('connect').props.disabled, true, 'no second sign-in while one waits');
});

// Chrome's sign-in (2026-12-11): a switch beside Curius's others when this Mac can read it, and Connect says it is reading
// it (macOS may be asking for Chrome's key) before any window opens.
test('Curius: Use Chrome\'s sign-in is a switch of its own; Connect says when it is reading Chrome\'s', () => {
  const curiusStatus = { connected: true, name: 'Hudson M', sent: 3, write: true, read: true, everyone: false, signedOut: false, error: '', browser: true, browserName: 'Chrome' };
  const options = [];
  const renderCurius = (status, extra = {}) => { elements.length = 0; return renderToStaticMarkup(React.createElement(CuriusConnection, { status, onAction: () => {}, onOption: (name, on) => options.push([name, on]), ...extra })); };
  let html = renderCurius(curiusStatus);
  assert.match(html, /Use Chrome&#x27;s sign-in/);
  assert.match(html, /data-curius-option="browser" data-on="1"/);
  const browserSwitch = elements.find((el) => el.props && el.props['data-curius-option'] === 'browser');
  browserSwitch.props.onClick();
  assert.deepEqual(options, [['browser', false]]);
  html = renderCurius({ ...curiusStatus, browser: false });
  assert.match(html, /data-curius-option="browser" data-on="0"/);
  html = renderCurius({ ...curiusStatus, browserName: '' });
  assert.doesNotMatch(html, /data-curius-option="browser"/, 'no switch where Chrome cannot be read');
  html = renderCurius({ ...curiusStatus, signedOut: true, pending: true, reading: true });
  assert.match(html, /Reading Chrome&#x27;s sign-in to Curius/);
});

// ⌘S and the website (2026-12-11): a page saved here goes to Curius too unless switched off; the website is off until
// switched on (here or in the Stage's sliders menu), and its folder, once chosen, is named with Change beside it.
test('Curius: the ⌘S switch (on by default) and the website switch (off), its folder named with Change', () => {
  const base = { connected: true, name: 'Hudson M', sent: 3, write: true, read: true, everyone: false, signedOut: false, error: '', browser: true, browserName: '' };
  const options = [];
  const renderCurius = (status) => { elements.length = 0; return renderToStaticMarkup(React.createElement(CuriusConnection, { status, onAction: () => {}, onOption: (name, on) => options.push([name, on]) })); };
  let html = renderCurius({ ...base, saves: true, siteable: true, site: false, siteName: '' });
  assert.match(html, /Save pages to Curius when I save them/);
  assert.match(html, /data-curius-option="saves" data-on="1"/);
  assert.match(html, /data-curius-option="site" data-on="0"/);
  assert.doesNotMatch(html, /data-curius-site-name/, 'no folder named before one is chosen');
  elements.find((el) => el.props && el.props['data-curius-option'] === 'saves').props.onClick();
  elements.find((el) => el.props && el.props['data-curius-option'] === 'site').props.onClick();
  assert.deepEqual(options, [['saves', false], ['site', true]]);
  html = renderCurius({ ...base, saves: false, siteable: true, site: true, siteName: 'hudsonmp.github.io' });
  assert.match(html, /data-curius-option="saves" data-on="0"/);
  assert.match(html, /data-curius-option="site" data-on="1"/);
  assert.match(html, /data-curius-site-name[^>]*>hudsonmp\.github\.io</);
  elements.find((el) => el.props && el.props['data-curius-option'] === 'chooseSite').props.onClick();
  assert.deepEqual(options.at(-1), ['chooseSite', true]);
  html = renderCurius({ ...base, siteable: false });
  assert.doesNotMatch(html, /data-curius-option="site"/, 'no website switch where there is no website to write');
  html = renderCurius({ ...base, connected: false });
  assert.doesNotMatch(html, /data-curius-option="saves"|data-curius-option="site"/, 'not connected: neither');
});
