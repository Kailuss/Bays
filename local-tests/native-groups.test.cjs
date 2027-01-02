const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
function host(nativeProtection = true) {
  const file = path.join(root, 'src/platform/nativeGroups.ts');
  assert.ok(fs.existsSync(file), 'native group actions missing');
  const groups = [1, 2, 3].map(viewColumn => ({ viewColumn, tabs: [] }));
  const dirty = { isDirty: true, isPinned: false, input: { text: 'keep unsaved' } };
  groups[0].tabs.push(dirty);
  let active = groups[1], name = 'Research', mode, onCommand, onPrompt;
  const commands = new Map(), calls = [], notices = [], labels = [], locks = [];
  const disposable = { dispose() {} };
  const vscode = { workspace: { getConfiguration() { return { get() { return nativeProtection; } }; } }, window: {
    tabGroups: { get all() { return groups; }, get activeTabGroup() { return active; } },
    async showInputBox(options) { assert.match(options.prompt, /native.*split/i); if (onPrompt) onPrompt(); return name; },
    async showWarningMessage(text) { notices.push(text); },
  }, commands: {
    registerCommand(id, fn) { commands.set(id, fn); return disposable; },
    async executeCommand(id) {
      calls.push(id);
      if (onCommand) { const f = onCommand; onCommand = undefined; f(id); }
      if (id === 'vscode.getEditorLayout') return mode === 'nested' ? { orientation: 0, groups: [{ groups: [{}, {}] }, {}] } : { orientation: mode === 'single-vertical' ? 1 : 0, groups: groups.map(() => ({ size: 1 / groups.length })) };
      const ordinal = ['First', 'Second', 'Third', 'Fourth'].findIndex(n => id === `workbench.action.focus${n}EditorGroup`);
      if (ordinal >= 0) { if (mode !== 'wrongfocus') active = groups.find(g => g.viewColumn === ordinal + 1); return; }
      if (id === 'workbench.action.newGroupRight') {
        if (mode === 'nocreate') return;
        const index = groups.indexOf(active) + 1;
        const created = { viewColumn: index + 1, tabs: [] };
        groups.splice(index, 0, created); groups.forEach((g, i) => { g.viewColumn = i + 1; }); active = created; return;
      }
      if (/workbench.action.(un)?lockEditorGroup/.test(id)) { locks.push([active, id]); return; }
      throw new Error('Unsafe command: ' + id);
    },
  } };
  function load(file) {
    const built = esbuild.buildSync({ entryPoints: [file], bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false });
    const module = { exports: {} };
    vm.runInNewContext(built.outputFiles[0].text, { module, exports: module.exports, require(id) { assert.equal(id, 'vscode'); return vscode; } });
    return module.exports;
  }
  const module = { exports: load(file) };
  const custom = { locked: [], async setLocked(id, value) { this.locked.push([id, value]); } };
  const actions = new (load(path.join(root, 'src/providers/GroupActions.ts')).GroupActions)(custom);
  const context = { subscriptions: [] };
  let refreshed = 0;
  module.exports.registerNativeGroups(context, async (column, label) => labels.push([column, label]), () => { refreshed++; });
  return { actions, custom, groups, dirty, calls, commands, notices, labels, locks, api: module.exports,
    get active() { return active; }, get refreshed() { return refreshed; },
    set name(v) { name = v; }, set mode(v) { mode = v; }, set onCommand(v) { onCommand = v; }, set onPrompt(v) { onPrompt = v; },
  };
}
test('native pane menu scope distinguishes opt-in, Bays-only and retained recovery ownership',()=>{
  const enabled=host(true),disabled=host(false),group={isLocked:false,nativeGroup:disabled.groups[0]};
  assert.equal(enabled.actions.usesNativeProtection(group),true);
  assert.equal(disabled.actions.usesNativeProtection(group),false);
  disabled.actions.protection={hasLease:()=>true};group.isLocked=true;
  assert.equal(disabled.actions.usesNativeProtection(group),true);
});

test('explicit Unlock recovers an owned lease even after native protection is opted out', async () => {
  const h = host(false), nativeGroup = h.groups[0], calls = [];
  h.actions.protection = { hasLease(g) { assert.equal(g, nativeGroup); return true; }, async set(g, value) { calls.push([g, value]); } };
  assert.equal(await h.actions.toggleLock({id: 1, viewColumn: 1, isLocked: true, nativeGroup}), true);
  assert.match(h.locks[0][1], /unlockEditorGroup$/);
  assert.deepEqual(calls, [[nativeGroup, false]]);
  assert.deepEqual(h.custom.locked, [[1, false]]);
});
test('opted-out metadata toggle refuses a moved stale native group before any write', async () => {
 const h=host(false),nativeGroup=h.groups[0];
 nativeGroup.viewColumn=2;
 assert.equal(await h.actions.toggleLock({id:1,viewColumn:1,isLocked:false,nativeGroup}),false);
 assert.equal(h.custom.locked.length,0);
 assert.equal(h.calls.length,0);
});

test('upstream lock defaults to Bays-only metadata with no native focus, pin or layout effects', async () => {
  const h = host(false), group = { id: 1, viewColumn: 1, isLocked: false, nativeGroup: h.groups[0] };
  assert.equal(await h.actions.toggleLock(group), true);
  assert.deepEqual(h.custom.locked, [[1, true]]);
  assert.equal(h.calls.length, 0);
  group.isLocked = true;
  assert.equal(await h.actions.toggleLock(group), true);
  assert.deepEqual(h.custom.locked, [[1, true], [1, false]]);
  assert.equal(h.calls.length, 0);
});
test('concurrent native header toggles cannot dispatch duplicate locks; topology race never locks another group', async () => {
  const h = host();
  const group = { id: 1, viewColumn: 1, isLocked: false, nativeGroup: h.groups[0] };
  await Promise.all([h.actions.toggleLock(group), h.actions.toggleLock(group)]);
  assert.equal(h.locks.length, 1);
  const raced = host();
  let count = 0;
  raced.onCommand = () => { count++; raced.groups[0] = { ...raced.groups[0] }; };
  await assert.rejects(() => raced.api.setOwnedNativeGroupLock(raced.groups[0], true));
  assert.equal(raced.locks.length, 0);
});

test('Bays header lock owns native state and persists only after safe native targeting; failures retain prior Bays state', async () => {
  for (const mode of ['normal', 'wrongfocus', 'nested', 'stale']) {
    const h = host(), nativeGroup = h.groups[0];
    const group = { id: 1, viewColumn: 1, isLocked: false, nativeGroup };
    if (mode === 'wrongfocus' || mode === 'nested') h.mode = mode;
    if (mode === 'stale') h.groups[0] = { ...nativeGroup };
    const result = await h.actions.toggleLock(group);
    if (mode === 'normal') {
      assert.equal(result, true); assert.equal(h.locks.length, 1);
      assert.deepEqual(h.custom.locked, [[1, true]]);
      group.isLocked = true;
      assert.equal(await h.actions.toggleLock(group), true);
      assert.match(h.locks[1][1], /unlockEditorGroup$/);
    } else {
      assert.equal(result, false, mode); assert.equal(h.locks.length, 0, mode);
      assert.equal(h.custom.locked.length, 0, mode); assert.equal(h.notices.length, 1, mode);
    }
  }
});

test('native group enumeration order is not mistaken for visual column order', async () => {
 const h=host(),target=h.groups[0];h.groups.reverse();
 await h.api.setOwnedNativeGroupLock(target,false);
 assert.equal(h.locks.length,1);assert.equal(h.locks[0][0],target);
});

test('explicit owned lock/unlock focuses and rechecks exact group, never guesses native IDs or changes original pins', async () => {
  const h = host(), target = h.groups[0];
  assert.equal(typeof h.api.setOwnedNativeGroupLock, 'function', 'native lock bridge missing');
  await h.api.setOwnedNativeGroupLock(target, true);
  await h.api.setOwnedNativeGroupLock(target, false);
  assert.equal(h.locks.length, 2);
  assert.equal(h.locks[0][0], target); assert.equal(h.locks[1][0], target);
  assert.equal(h.locks[0][1], 'workbench.action.lockEditorGroup');
  assert.equal(h.locks[1][1], 'workbench.action.unlockEditorGroup');
  assert.equal(h.dirty.isPinned, false); assert.equal(h.dirty.isDirty, true);
});

test('Create cancellation, invalid name and topology/source races have no native split or persistence effects', async () => {
  for (const mode of ['cancel', 'blank', 'long', 'nested', 'prompt-race']) {
    const h = host();
    if (mode === 'cancel') h.name = undefined;
    if (mode === 'blank') h.name = '  ';
    if (mode === 'long') h.name = 'x'.repeat(61);
    if (mode === 'nested') h.mode = 'nested';
    if (mode === 'prompt-race') h.onPrompt = () => h.groups.push({ viewColumn: 4, tabs: [] });
    await h.commands.get('bays.createEditorGroup')();
    assert.equal(h.calls.filter(id => id === 'workbench.action.newGroupRight').length, 0, mode);
    assert.equal(h.labels.length, 0, mode);
  }
});
test('missing native empty group is reported, never held open with fake tabs or guessed renaming', async () => {
  const h = host(); h.mode = 'nocreate';
  await h.commands.get('bays.createEditorGroup')();
  assert.equal(h.labels.length, 0); assert.equal(h.notices.length, 1);
    assert.ok(h.calls.every(id => id === 'vscode.getEditorLayout' || id === 'workbench.action.newGroupRight' || id === 'workbench.action.focusThirdEditorGroup'));
});

test('Create Editor Group prompts then creates one empty named split preserving source tabs and dirty contents', async () => {
  const h = host(), before = h.groups.map(g => [g, [...g.tabs]]);
  assert.equal(h.calls.length, 0, 'no passive native operations');
  await h.commands.get('bays.createEditorGroup')();
  assert.equal(h.groups.length, 4);
  assert.equal(h.active.tabs.length, 0, 'no fake file/terminal to hold group');
  assert.deepEqual(h.labels, [[4, 'Research']]);
  for (const [g, tabs] of before) { assert.deepEqual(g.tabs, tabs); assert.equal(g.viewColumn, before.findIndex(([item]) => item === g) + 1, 'existing name/lock column keys must not shift'); }
  assert.equal(h.dirty.input.text, 'keep unsaved'); assert.equal(h.dirty.isDirty, true);
  assert.equal(h.dirty.isPinned, false); assert.equal(h.refreshed, 1);
  assert.equal(h.calls.filter(id => id === 'workbench.action.newGroupRight').length, 1);
});

test('a single native group accepts either root orientation before appending right', async () => {
 const h=host();h.groups.splice(1);h.mode='single-vertical';
 const original=h.groups[0];
 const created=await h.api.createFreshNativeGroup();
 assert.equal(h.groups.length,2);assert.equal(h.groups[0],original);assert.equal(created,h.groups[1]);
});
