'use strict';
// The Stage's sliders menu (src/renderer/workspace/AnnotationMenu.jsx): with Curius connected and a website to write
// (2026-12-11), "Save to my website" is a switch beside Write and Read, off until switched on.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const { buildSync } = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const built = buildSync({ entryPoints: [path.join(__dirname, '../src/renderer/workspace/AnnotationMenu.jsx')], bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', write: false, external: ['react', 'react-dom'], loader: { '.css': 'empty' } });
const compiled = new Module(path.join(__dirname, 'annotation-menu.bundle.cjs'), module);
compiled.paths = module.paths;
compiled._compile(built.outputFiles[0].text, compiled.id);
const AnnotationMenu = compiled.exports.default;

const render = (curiusOptions, onCuriusOption = () => {}) => renderToStaticMarkup(React.createElement(AnnotationMenu, { at: { x: 600, y: 80 }, settings: null, onStyle() {}, onSections() {}, onClose() {}, curiusOptions, onCuriusOption }));

test('Save to my website: shown with Curius connected and a website to write, off until on; not shown otherwise', () => {
  let html = render({ write: true, read: true, site: false, siteable: true });
  assert.match(html, /Save to my website/);
  assert.match(html, /data-annotation-curius-site="off"/);
  html = render({ write: true, read: true, site: true, siteable: true });
  assert.match(html, /data-annotation-curius-site="on"/);
  html = render({ write: true, read: true, site: false, siteable: false });
  assert.doesNotMatch(html, /Save to my website/);
  html = render(null);
  assert.doesNotMatch(html, /Save to my website|Write to Curius/);
});
