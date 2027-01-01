const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
function load(relative, globals = {}, vscode = {}) {
  const file = path.join(root, relative);
  assert.ok(fs.existsSync(file), relative + ' is missing');
  const code = esbuild.buildSync({ entryPoints: [file], bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false }).outputFiles[0].text;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require(id) { return id === 'vscode' ? vscode : require(id); }, ...globals });
  return module.exports;
}
test('panel geometry reports coalesce resize frames and never invoke editor actions', () => {
 const messages=[], frames=[], listeners=new Map();
 const controls=load('src/webview/columnActions.ts', {
  document:{querySelector(){return {};},getElementById(){return undefined;}},
  window:{addEventListener(name,fn){listeners.set(name,fn);}},
  requestAnimationFrame(fn){frames.push(fn);},
  acquireVsCodeApi(){return {postMessage(m){messages.push(m);}};},
 });
 controls.initColumnActions();assert.equal(messages.length,0);assert.equal(frames.length,1);
 frames.shift()();assert.equal(messages[0].type,'editorsGeometry');
 listeners.get('resize')();listeners.get('resize')();assert.equal(frames.length,1);
 frames.shift()();assert.deepEqual(messages.map(m=>m.type),['editorsGeometry','editorsGeometry']);
});

test('existing workspace customization service persists a created name across reconstruction and captures native identity', async () => {
  const store = new Map();
  const context = { workspaceState: { get(key, fallback) { return store.has(key) ? structuredClone(store.get(key)) : fallback; }, async update(key, value) { store.set(key, JSON.parse(JSON.stringify(value))); } } };
  const { GroupCustomizationService } = load('src/services/ui/GroupCustomizationService.ts');
  const { createTabGroup } = load('src/models/BayGroup.ts');
  const service = new GroupCustomizationService(context);
  await service.setLabel(4, '  Research  ');
  const native = { viewColumn: 4, tabs: [], isActive: true };
  const group = createTabGroup(native);
  new GroupCustomizationService(context).apply(group);
  assert.equal(group.customLabel, 'Research'); assert.equal(group.nativeGroup, native);
});

test('activation wires native creation through existing persistent naming and native sync refreshes exact group identity', () => {
  const extension = fs.readFileSync(path.join(root, 'src/extension.ts'), 'utf8');
  assert.match(extension, /registerNativeGroups\(context,/);
  assert.match(extension, /groupCustomization\.setLabel\(column, label\)/);
  const sync = fs.readFileSync(path.join(root, 'src/services/core/BaySyncService.ts'), 'utf8');
  assert.match(sync, /group\.nativeGroup = native/);
  const manifest = JSON.parse(fs.readFileSync(path.join(process.env.BAYS_EXTENSION_PATH || root, 'package.json'), 'utf8'));
  for (const suffix of ['centreEditors', 'createNativeGroup']) {
    assert.ok(manifest.contributes.commands.some(c => c.command === `bays.${suffix}`));
    assert.ok(manifest.contributes.viewsWelcome.some(v => v.view === 'bays.editorsLauncher' && v.contents.includes(`command:bays.${suffix}`)));
  }
});

test('Editors toolbar exposes explicit Centre/Create Native buttons and real click handlers post only allowlisted actions', () => {
  const shell = fs.readFileSync(path.join(root, 'src/providers/BaysHtmlBuilder.ts'), 'utf8');
  assert.match(fs.readFileSync(path.join(root, 'src/styles/base.css'), 'utf8'), /nav\[aria-label="Editors column actions"\][\s\S]*?flex-wrap:\s*nowrap/, 'compact icon controls remain on one line');
  const messages = [], buttons = new Map();
  for (const [id, label, type] of [['centre-editors', 'Centre Editors', 'centreEditors'], ['create-native-group', 'Create Native Editor Group…', 'createNativeGroup']]) {
    assert.ok(shell.includes(`id="${id}"`), label + ' shell button missing');
    const button = { listener: undefined, addEventListener(event, fn) { assert.equal(event, 'click'); this.listener = fn; }, click() { this.listener(); } };
    buttons.set(id, button);
  }
  const api = { postMessage(message) { messages.push(message); } };
  const controls = load('src/webview/columnActions.ts', { document: { querySelector() { return null; }, getElementById(id) { return buttons.get(id); } }, acquireVsCodeApi() { return api; } });
  controls.initColumnActions();
  assert.equal(messages.length, 0, 'passive toolbar setup is not consent');
  buttons.get('centre-editors').click(); buttons.get('create-native-group').click();
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), [{ type: 'centreEditors' }, { type: 'createNativeGroup' }]);
  const entry = fs.readFileSync(path.join(root, 'src/webview/main.ts'), 'utf8');
  assert.match(entry, /initColumnActions\(\)/);
  const provider = fs.readFileSync(path.join(root, 'src/providers/BaysWebviewProvider.ts'), 'utf8');
  for (const suffix of ['centreEditors', 'createNativeGroup']) assert.match(provider, new RegExp(`${suffix}\\s*:\\s*async.*executeCommand\\('bays\\.${suffix}'\\)`));
});
test('Editors pane has an accessible icon Reload button posting only the fixed confirmed reload action', () => {
  const shell = fs.readFileSync(path.join(root, 'src/providers/BaysHtmlBuilder.ts'), 'utf8');
  assert.match(shell, /<nav aria-label="Editors column actions">[\s\S]*<button type="button" id="reload-window" aria-label="Reload Window" title="[^"]*confirmation[^"]*"><span[^>]*aria-hidden="true"[^>]*><\/span><\/button>[\s\S]*<\/nav>/);
  const messages = [];
  let click;
  const button = { addEventListener(event, fn) { assert.equal(event, 'click'); click = fn; } };
  const controls = load('src/webview/columnActions.ts', {
    document: { querySelector() { return null; }, getElementById(id) { return id === 'reload-window' ? button : undefined; } },
    acquireVsCodeApi() { return { postMessage(message) { messages.push(message); } }; },
  });
  controls.initColumnActions();
  assert.equal(messages.length, 0, 'startup must not prompt or reload');
  assert.equal(typeof click, 'function', 'real button must be wired');
  click();
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), [{ type: 'reloadWindow' }]);
  const provider = fs.readFileSync(path.join(root, 'src/providers/BaysWebviewProvider.ts'), 'utf8');
  assert.match(provider, /reloadWindow\s*:\s*async.*executeCommand\('bays\.reloadWindow'\)/);
  assert.match(fs.readFileSync(path.join(root, 'src/shared/protocol.ts'), 'utf8'), /\{ type: 'reloadWindow' \}/);
});

test('compact controls have fixed24px dimensions and visible keyboard focus', () => {
  const css = fs.readFileSync(path.join(root, 'src/styles/base.css'), 'utf8');
  assert.match(css, /nav\[aria-label="Editors column actions"\] button\s*\{[^}]*width:\s*24px;[^}]*height:\s*24px;/);
  assert.match(css, /nav\[aria-label="Editors column actions"\]\s*\{[^}]*flex-wrap:\s*nowrap;/);
  assert.match(css, /button:focus-visible\s*\{[^}]*outline:/);
});

test('named truly empty native group renders a named actionable header but excluded opaque panel group does not', () => {
  const { BaysHtmlBuilder } = load('src/providers/BaysHtmlBuilder.ts', {}, { window: { tabGroups: { all: [] } } });
  const builder = Object.create(BaysHtmlBuilder.prototype);
  builder.iconLedger = { take() { return {}; } }; builder.iconKeys = { entries() { return []; } };
  const empty = { id: 4, label: 'Group 4', customLabel: 'Research', color: 'blue', nativeGroup: { tabs: [] } };
  const panelOnly = { id: 2, label: 'Group 2', customLabel: 'Editors', color: 'blue', nativeGroup: { tabs: [{}] } };
  const result = builder.buildSections({ groups: [panelOnly, empty], getBaysInGroup() { return []; } });
  assert.equal(result.sections.length, 1);
  assert.equal(result.sections[0].header?.label, 'Research');
  assert.equal(result.sections[0].header?.id, 4);
  assert.equal(result.sections[0].bays.length, 0);
});

test('native launcher refuses another foreground app before creating a profile or spawning Code', () => {
  let allocated = false, launched = false;
  const source = fs.readFileSync(path.join(root, 'local-tests/native-launch.cjs'), 'utf8');
  assert.throws(() => vm.runInNewContext(source, {
    __dirname, console,
    process: { platform: 'darwin', env: { BAYS_CODE_PATH: process.execPath } },
    require(id) {
      if (id === 'node:fs') return { ...fs, mkdtempSync() { allocated = true; throw Error('profile allocated before safety check'); } };
      if (id === 'node:child_process') return {
        spawn() { launched = true; throw Error('unexpected launch'); },
        execFileSync(command) { return command.endsWith('PlistBuddy') ? 'com.microsoft.VSCode\n' : 'com.apple.Safari\n'; },
      };
      return require(id);
    },
  }), /foreground/);
  assert.equal(allocated, false); assert.equal(launched, false);
});
