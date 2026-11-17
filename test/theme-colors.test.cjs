'use strict';
// Dark mode (2026-11-17): the build's colour pairing (scripts/theme-colors.cjs) and the setting kept (store/appearance.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { darkOf, parseColor, themeLine, themeText, SKIP } = require('../scripts/theme-colors.cjs');
const appearance = require('../src/main/store/appearance.cjs');

test('a grey takes the dark tokens\' twin, a colour keeps its hue', () => {
  // tokens/colors.css: page, rail, border, strong border, faint, secondary, ink
  assert.deepEqual(['#fff', '#fafafa', '#eaeaea', '#c9c9c9', '#4d4d4d', '#171717'].map((c) => darkOf(c)), ['#0a0a0a', '#1a1a1a', '#2e2e2e', '#454545', '#a0a0a0', '#ededed']);
  assert.equal(darkOf('#8f8f8f'), '#8f8f8f', 'the faint grey is the same in both');
  assert.equal(darkOf('#0070f3'), '#3291ff', 'the accent is the design system\'s dark blue');
  assert.equal(darkOf('#e70022'), '#ff5e63');
  // lighter in light is darker in dark, all the way down
  const greys = [0, 23, 77, 143, 201, 234, 250, 255].map((g) => parseColor(darkOf(`rgb(${g},${g},${g})`)).rgb[0]);
  assert.deepEqual(greys, [...greys].sort((a, b) => b - a), 'the scale never turns back');
  const green = parseColor(darkOf('#1a7f37')).rgb;
  assert.ok(green[1] > green[0] && green[1] > green[2] && green[1] > 0x7f, 'a green stays green, and lighter');
  const wash = parseColor(darkOf('#fff1b8')).rgb;
  assert.ok(Math.max(...wash) < 90 && wash[0] > wash[2], 'a pale yellow wash is a dark warm one');
  assert.equal(darkOf('var(--ink)'), null);
  assert.equal(darkOf('#12345'), null, 'five digits is no colour');
});

test('black with some see-through: a ring turns white, a shadow and a veil stay dark', () => {
  assert.equal(darkOf('rgba(0,0,0,.07)'), 'rgba(255,255,255,.105)');
  assert.match(darkOf('rgba(0,0,0,.08)', 'shadow'), /^rgba\(0,0,0,/);
  assert.match(darkOf('rgba(23,23,23,.18)', 'veil'), /^rgba\(0,0,0,/);
  assert.equal(darkOf('rgba(255,255,255,.95)'), 'rgba(10,10,10,.95)');
  assert.equal(themeLine("  boxShadow: '0 0 0 3px rgba(0,0,0,.07)',"), "  boxShadow: '0 0 0 3px light-dark(rgba(0,0,0,.07),rgba(255,255,255,.105))',");
  assert.match(themeLine("  boxShadow: '0 16px 48px #00000024',"), /light-dark\(#00000024,rgba\(0,0,0,[.\d]+\)\)/);
  assert.match(themeLine("<div style={{ position: 'fixed', inset: 0, background: 'rgba(23,23,23,.18)' }}>"), /light-dark\(rgba\(23,23,23,\.18\),rgba\(0,0,0,\.53\)\)/);
});

test('every colour literal in a line is paired, wherever a style keeps it', () => {
  assert.equal(themeLine("const ROW = { color: '#171717', border: '1px solid #eaeaea' };"), "const ROW = { color: 'light-dark(#171717,#ededed)', border: '1px solid light-dark(#eaeaea,#2e2e2e)' };");
  assert.equal(themeLine('`<span style="color:#4d4d4d;background:${on ? \'#fff\' : \'#fafafa\'}">`'), '`<span style="color:light-dark(#4d4d4d,#a0a0a0);background:${on ? \'light-dark(#fff,#0a0a0a)\' : \'light-dark(#fafafa,#1a1a1a)\'}">`');
  assert.equal(themeLine('<path stroke="#171717" fill="none" />'), '<path stroke="light-dark(#171717,#ededed)" fill="none" />');
  assert.equal(themeLine('.hov-wash:hover{background:#f2f2f2!important}'), '.hov-wash:hover{background:light-dark(#f2f2f2,#1f1f1f)!important}');
  assert.equal(themeLine('  --gray-900:#171717;'), '  --gray-900:light-dark(#171717,#ededed);');
  assert.equal(themeLine("border: `1px solid ${q ? '#c9c9c9' : '#eaeaea'}`,"), "border: `1px solid ${q ? 'light-dark(#c9c9c9,#454545)' : 'light-dark(#eaeaea,#2e2e2e)'}`,");
  const once = themeLine("color: '#171717'");
  assert.equal(themeLine(once), once, 'a colour paired already is left');
});

test('what is not a css colour is left alone', () => {
  for (const line of [
    "ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 4, 4);",
    "const el = document.querySelector('#add');",
    "const row = target.closest('#fab');",
    '// rows wash #eaeaea on hover',
    ' * the ground is #fff',
    "const text = 'see &#123; and page#abc and #add-row';",
    "const mark = 'url(#eb-tour-veil)';",
    "const paint = '#dad'; // theme-keep",
    "color: '#8f8f8f'", // its own twin
  ]) assert.equal(themeLine(line), line, line);
  assert.equal(themeText("// theme-keep-file\nconst a = '#fff';"), "// theme-keep-file\nconst a = '#fff';");
  assert.ok(SKIP.includes('src/renderer/terminal/sessions.js'), "the terminal's palette is xterm's, and has a dark one of its own");
});

test('the renderer\'s sources pair without a colour left where a style reads it, and line for line', () => {
  const root = path.join(__dirname, '..', 'src', 'renderer');
  const files = [];
  (function walk(dir) { for (const each of fs.readdirSync(dir, { withFileTypes: true })) { const at = path.join(dir, each.name); if (each.isDirectory()) walk(at); else if (/\.(?:jsx?|css)$/.test(each.name)) files.push(at); } })(root);
  let paired = 0;
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8'), out = themeText(text, () => { paired += 1; });
    assert.equal(out.split('\n').length, text.split('\n').length, `${path.relative(root, file)} keeps its lines`);
    assert.equal(themeText(out), out, `${path.relative(root, file)} pairs once`);
  }
  assert.ok(paired > 1500, `the renderer's colours are found (${paired})`);
});

test('the Appearance setting is kept in a file of its own, light until it says dark', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eb-appearance-'));
  assert.deepEqual(appearance.read(root), { dark: false }, 'no file: light');
  assert.deepEqual(appearance.write(root, true), { dark: true });
  assert.deepEqual(appearance.read(root), { dark: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'appearance.json'), 'utf8')), { dark: true });
  assert.deepEqual(appearance.write(root, 'yes'), { dark: false }, 'only true is dark');
  fs.writeFileSync(path.join(root, 'appearance.json'), 'not json');
  assert.deepEqual(appearance.read(root), { dark: false }, 'a file that cannot be read: light');
});
