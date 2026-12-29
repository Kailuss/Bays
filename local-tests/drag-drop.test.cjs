const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');
const built = esbuild.buildSync({ entryPoints: [path.resolve(__dirname, '../src/services/ui/BayDragDropService.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false }).outputFiles[0].text;
function host(mode = 'normal', alreadyActive = true) {
  class TabInputText { constructor(name) { this.uri = { toString: () => 'file:///' + name }; } }
  const source = { viewColumn: 1, tabs: [] }, target = { viewColumn: 2, tabs: [] };
  const groups = [source, target];
  const make = (name, group) => { const tab = { label: name, input: new TabInputText(name), group, isDirty: true }; group.tabs.push(tab); return tab; };
  const a = make('a', source), b = make('b', source), c = make('c', source), notes = make('notes', target);
  source.activeTab = alreadyActive ? a : b; target.activeTab = notes;
  let active = source, selected = [a, b], moves = 0, opens = 0;
  const bays = new Map([...source.tabs, notes].map(tab => [tab.label, { metadata: { uri: tab.input.uri, label: tab.label }, state: { groupId: tab.group.viewColumn, viewColumn: tab.group.viewColumn }, async activate() {
    if (mode === 'activation-failed') throw new Error('activation failed');
    if (mode === 'activation-missed') { active = source; source.activeTab = b; return; }
    active = tab.group; active.activeTab = tab;
    if (mode === 'refresh-input') tab.input = new TabInputText(tab.label);
  } }]));
  const vscode = { TabInputText, window: { tabGroups: { all: groups, get activeTabGroup() { return active; } } }, commands: { async executeCommand(id, args) {
    if (id === 'vscode.getEditorLayout') return { orientation: 0, groups: groups.map(() => ({})) };
    if (id === 'workbench.action.openEditorAtIndex') {
      opens++; if (mode === 'selection-missed') { source.activeTab = b; return; }
      active.activeTab = active.tabs[args]; selected = [active.activeTab];
      if (mode === 'refresh-input') active.activeTab.input = new TabInputText(active.activeTab.label);
      if (mode === 'replace-source') groups[0] = { ...source };
      if (mode === 'replace-target') groups[1] = { ...target };
      if (mode === 'replace-input') a.input = new TabInputText('replacement');
      return;
    }
    if (id !== 'moveActiveEditor') throw new Error('unexpected command ' + id);
    moves++;
    const from = active, moving = selected.slice();
    if (args.by === 'group') {
      const to = groups.find(g => g.viewColumn === args.value);
      from.tabs = from.tabs.filter(t => !moving.includes(t));
      for (const tab of moving) { to.tabs.push(tab); tab.group = to; }
      active = to; to.activeTab = moving[0];
    } else {
      from.tabs = from.tabs.filter(t => !moving.includes(t));
      from.tabs.splice(args.value - 1, 0, ...moving);
    }
  } } };
  for (const name of ['TabInputWebview', 'TabInputTerminal', 'TabInputTextDiff', 'TabInputCustom', 'TabInputNotebook']) vscode[name] = class {};
  const module = { exports: {} };
  vm.runInNewContext(built, { module, exports: module.exports, require: id => id === 'vscode' ? vscode : require(id) });
  const state = { getBayById: id => bays.get(id), getGroup: id => ({ id, isLocked: false }), getGroups: () => [{ id: 1 }, { id: 2 }] };
  return { bays, service: new module.exports.BayDragDropService(state), source, target, a, b, c, notes, get moves() { return moves; }, get opens() { return opens; } };
}
test('Failed or superseded activation, selection refusal and group replacement abort before any native move', async () => {
  for (const mode of ['activation-failed', 'activation-missed', 'selection-missed', 'replace-source', 'replace-target', 'replace-input']) {
    for (const cross of [false, true]) {
      const h = host(mode);
      const result = cross ? await h.service.moveBetweenGroups('a', 2) : await h.service.reorderWithinGroup('a', 'c', 'after');
      assert.equal(result, cross ? 'failed' : false, `${mode} ${cross}`);
      assert.equal(h.moves, 0, `${mode}: must never move the wrong selected tab`);
      assert.deepEqual(h.source.tabs.map(t => t.label), ['a', 'b', 'c']);
      assert.deepEqual(h.target.tabs.map(t => t.label), ['notes']);
    }
  }
});
test('Opaque dirty input is relocated live without moving the other selected editor', async () => {
  const h = host();
  h.a.input = undefined;
  h.bays.get('a').metadata = { label: 'a', bayType: 'webview' };
  assert.equal(await h.service.moveBetweenGroups('a', 2), null);
  assert.equal(h.target.tabs[1], h.a);
  assert.equal(h.a.input, undefined); assert.equal(h.a.isDirty, true);
  assert.equal(h.b.group, h.source);
});
test('equivalent input wrappers refreshed by native activation keep the same resource eligible', async () => {
  for (const cross of [false, true]) {
    const h = host('refresh-input', false);
    const result = cross ? await h.service.moveBetweenGroups('a', 2, 'notes', 'after') : await h.service.reorderWithinGroup('a', 'c', 'after');
    assert.equal(result, cross ? null : true);
    assert.equal(h.b.group, h.source);
  }
});
test('Single-row native drag collapses multiselection for active and inactive source in both move paths', async () => {
  for (const alreadyActive of [true, false]) for (const cross of [false, true]) {
    const h = host('normal', alreadyActive);
    const result = cross ? await h.service.moveBetweenGroups('a', 2, 'notes', 'after') : await h.service.reorderWithinGroup('a', 'c', 'after');
    assert.equal(result, cross ? null : true);
    assert.ok(h.opens >= 1, 'must clear native selected set even when source is already active');
    assert.equal(h.b.group, h.source, 'other selected dirty tab must not move');
    assert.deepEqual(h.source.tabs.map(t => t.label), cross ? ['b', 'c'] : ['b', 'c', 'a']);
    assert.deepEqual(h.target.tabs.map(t => t.label), cross ? ['notes', 'a'] : ['notes']);
    assert.equal(h.b.isDirty, true);
  }
});
