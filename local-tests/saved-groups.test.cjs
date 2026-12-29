const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const key = 'bays.savedGroups.v1';
const clone = value => JSON.parse(JSON.stringify(value));
const first = { id: '11111111-1111-4111-8111-111111111111', name: 'Same', groupName: 'Original native name', uris: ['file:///old.txt'], skipped: 1 };
const second = { ...first, id: '22222222-2222-4222-8222-222222222222', uris: ['file:///other.txt'] };
function host() {
  let stored = [clone(first), clone(second)];
  const writes = [], prompts = [], notices = [], handlers = [];
  class TabInputText { constructor(uri) { this.uri = { toString: () => uri }; } }
  class TabInputWebview { constructor(viewType) { this.viewType = viewType; } }
  const group = { viewColumn: 1, tabs: [{ input: new TabInputText('file:///new-b.txt'), isDirty: true }, { input: new TabInputText('file:///new-a.txt') }, { input: new TabInputText('untitled:Untitled-1') }, { input: {} }] };
  const groups = [group, { viewColumn: 2, tabs: [{ input: new TabInputWebview('bays.editorsPanel') }] }];
  async function prompt(kind, items, options) {
    prompts.push({ kind, items, options });
    assert.ok(handlers.length, 'unexpected prompt ' + kind);
    return handlers.shift()(items, options);
  }
  const vscode = { TabInputText, TabInputWebview, Uri: { parse(value) { const u = new URL(value); return { scheme: u.protocol.slice(0, -1), path: u.pathname, query: u.search, fragment: u.hash }; } }, window: {
    tabGroups: { all: groups },
    showQuickPick: (items, options) => prompt('pick', items, options),
    showInputBox: options => prompt('input', undefined, options),
    showWarningMessage: (text, options, ...buttons) => { notices.push(text); return options?.modal ? prompt('confirm', buttons, { ...options, text }) : undefined; },
    showInformationMessage: text => notices.push(text),
  } };
  const context = { workspaceState: { get(k) { assert.equal(k, key); return stored; }, async update(k, value) { assert.equal(k, key); writes.push(clone(value)); stored = clone(value); } } };
  const labels = new Map([[1, { label: 'Live source' }]]);
  const built = esbuild.buildSync({ entryPoints: [path.join(root, 'src/services/ui/SavedGroupService.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false });
  const module = { exports: {} };
  vm.runInNewContext(built.outputFiles[0].text, { module, exports: module.exports, require(id) { if (id === 'vscode') return vscode; assert.equal(id, 'node:crypto'); return require(id); } });
  const service = new module.exports.SavedGroupService(context, { get: id => labels.get(id), setLabel() { assert.fail('management must not rename live groups'); } }, () => assert.fail('management must not mutate live UI'));
  return { service, group, groups, labels, handlers, writes, prompts, notices, TabInputText, get stored() { return stored; }, set stored(v) { stored = v; } };
}
const choose = index => items => items[index];
const action = name => items => items.find(item => item.label.startsWith(name));
test('Update explicitly chooses content group and replaces ordered file references only, retaining ID and both names', async () => {
  const h = host(), before = h.group.tabs.slice();
  h.handlers.push(choose(1), action('Update'), items => { assert.equal(items.length, 1, 'panel-only group excluded'); assert.match(items[0].description, /1/); return items[0]; }, (buttons, options) => { assert.match(options.text, /2 file references.*2 unsupported/i); assert.match(options.text, /unsaved contents.*not saved/i); return buttons[0]; });
  await h.service.manage();
  assert.equal(h.writes.length, 1, 'update must write selected snapshot');
  assert.deepEqual(h.stored, [first, { ...second, uris: ['file:///new-b.txt', 'file:///new-a.txt'], skipped: 2 }]);
  assert.deepEqual(h.group.tabs, before); assert.equal(h.group.tabs[0].isDirty, true);
});
test('Delete confirms saved snapshot only, never files/live editors, and removes only selected ID', async () => {
  const h = host(), before = h.group.tabs.slice();
  h.handlers.push(choose(1), action('Delete'), (buttons, options) => { assert.equal(options.modal, true); assert.match(options.text, /saved snapshot only/i); assert.match(options.text, /never.*files.*live editors/i); return buttons[0]; });
  await h.service.manage();
  assert.equal(h.writes.length, 1, 'delete must persist snapshot removal');
  assert.deepEqual(h.stored, [first]); assert.deepEqual(h.group.tabs, before);
});
test('Changed saved list across every management prompt refuses stale writes and keeps external data', async () => {
  for (const operation of ['Rename', 'Update', 'Delete']) {
    const steps = operation === 'Update' ? 4 : 3;
    for (let at = 0; at < steps; at++) {
      for (const mutation of ['rename', 'delete', 'update', 'other']) {
        const h = host();
        const handlers = [choose(1), action(operation), ...(operation === 'Rename' ? [() => 'Changed'] : operation === 'Update' ? [choose(0), choose(0)] : [choose(0)])];
        let expected;
        handlers[at] = ((original) => (items, options) => {
          const records = clone(h.stored);
          if (mutation === 'rename') records[1].name = 'External rename';
          if (mutation === 'delete') records.splice(1, 1);
          if (mutation === 'update') records[1].uris = ['file:///external.txt'];
          if (mutation === 'other') records[0].name = 'Unrelated external edit';
          h.stored = records; expected = clone(records);
          return original(items, options);
        })(handlers[at]);
        h.handlers.push(...handlers);
        await h.service.manage();
        assert.equal(h.writes.length, 0, `${operation} ${at} ${mutation}: stale write`);
        assert.deepEqual(h.stored, expected);
        assert.ok(h.notices.some(text => /changed|stale/i.test(text)), 'explain refusal');
      }
    }
  }
});
test('Update refuses changed or removed source identity, column, label, tab order/input/URI across both prompts', async () => {
  for (const at of [2, 3]) {
    for (const mutation of ['remove', 'replace', 'column', 'label', 'order', 'tab', 'input', 'uri']) {
      const h = host();
      const handlers = [choose(0), action('Update'), choose(0), choose(0)];
      handlers[at] = ((original) => (items, options) => {
        if (mutation === 'remove') h.groups.splice(0, 1);
        if (mutation === 'replace') h.groups[0] = { ...h.group };
        if (mutation === 'column') h.group.viewColumn = 7;
        if (mutation === 'label') h.labels.set(1, { label: 'Changed' });
        if (mutation === 'order') h.group.tabs.reverse();
        if (mutation === 'tab') h.group.tabs[0] = { ...h.group.tabs[0] };
        if (mutation === 'input') h.group.tabs[0].input = new h.TabInputText('file:///different.txt');
        if (mutation === 'uri') h.group.tabs[0].input.uri.toString = () => 'file:///different.txt';
        return original(items, options);
      })(handlers[at]);
      h.handlers.push(...handlers); await h.service.manage();
      assert.equal(h.writes.length, 0, `source ${at} ${mutation} must refuse`);
      assert.ok(h.notices.some(text => /source.*changed|source.*unavailable/i.test(text)), 'explain refusal');
    }
  }
});
test('Cancel/dismiss at every picker/input/confirmation makes zero storage writes', async () => {
  for (const operation of ['Rename', 'Update', 'Delete']) {
    for (let at = 0; at < (operation === 'Update' ? 4 : 3); at++) {
      for (const dismissed of [undefined, ...(at === (operation === 'Update' ? 3 : 2) && operation !== 'Rename' ? ['Cancel'] : [])]) {
        const h = host();
        const handlers = [choose(0), action(operation), ...(operation === 'Rename' ? [() => 'Changed'] : operation === 'Update' ? [choose(0), choose(0)] : [choose(0)])];
        handlers[at] = () => dismissed; h.handlers.push(...handlers);
        await h.service.manage(); assert.equal(h.writes.length, 0); assert.deepEqual(h.stored, [first, second]);
      }
    }
  }
});
test('Management reentry, save and load are serialized while prompting; guard releases on dismissal/error', async () => {
  const h = host(); let release;
  h.handlers.push(() => new Promise(resolve => { release = resolve; }));
  const pending = h.service.manage();
  await Promise.all([h.service.manage(), h.service.save(), h.service.load()]);
  assert.equal(h.prompts.length, 1); assert.equal(h.writes.length, 0);
  release(undefined); await pending;
  h.handlers.push(() => { throw new Error('host prompt failed'); });
  await assert.rejects(h.service.manage(), /host prompt failed/);
  h.handlers.push(choose(0), action('Rename'), () => 'Same'); await h.service.manage();
  assert.deepEqual(h.stored, [first, second], 'same-name records never overwritten'); assert.equal(h.writes.length, 1);
});
test('Existing name/URI/cap validation is retained for management and malformed storage cannot be managed', async () => {
  for (const name of ['', '   ', 'x'.repeat(61)]) {
    const h = host(); h.handlers.push(choose(0), action('Rename'), (_, options) => { assert.ok(options.validateInput(name)); return name; });
    await h.service.manage(); assert.equal(h.writes.length, 0);
  }
  const h = host();
  h.group.tabs = ['command:evil', 'https://example.com/a', 'file:///bad?query', 'file:///bad#fragment', 'file:///' + 'x'.repeat(16384), 'file:///ok.txt'].map(uri => ({ input: new h.TabInputText(uri) }));
  h.handlers.push(choose(0), action('Update'), choose(0), choose(0)); await h.service.manage();
  assert.deepEqual(h.stored[0], { ...first, uris: ['file:///ok.txt'], skipped: 5 });
  const capped = host(); capped.group.tabs = Array(501).fill(capped.group.tabs[0]);
  capped.handlers.push(choose(0), action('Update'), choose(0)); await capped.service.manage(); assert.equal(capped.writes.length, 0);
  const full = host(); full.stored = Array.from({ length: 100 }, (_, i) => ({ ...clone(first), id: String(i).padStart(8, '0') + '-1111-4111-8111-111111111111' }));
  full.handlers.push(choose(99), action('Update'), choose(0), choose(0)); await full.service.manage();
  assert.equal(full.stored.length, 100, 'update at cap never appends'); assert.equal(full.writes.length, 1);
  const invalid = host(); invalid.stored = [{ ...first, uris: ['command:evil'] }];
  await invalid.service.manage(); assert.equal(invalid.prompts.length, 0); assert.equal(invalid.writes.length, 0);
});
test('Manage Saved Groups is registered and discoverable from launcher and row menu', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(manifest.contributes.commands.some(c => c.command === 'bays.manageSavedGroups'), 'management command missing');
  assert.ok(manifest.contributes.viewsWelcome.some(v => v.view === 'bays.editorsLauncher' && v.contents.includes('command:bays.manageSavedGroups')), 'launcher management link missing');
  const entry = fs.readFileSync(path.join(root, 'src/extension.ts'), 'utf8');
  assert.match(entry, /registerCommand\('bays\.manageSavedGroups',\s*\(\)\s*=>\s*savedGroups\.manage\(\)\)/);
  const menu = fs.readFileSync(path.join(root, 'src/providers/BayContextMenu.ts'), 'utf8');
  assert.match(menu, /id: 'manageSavedGroups', label: 'Manage Saved Groups…'/);
  assert.match(menu, /case 'manageSavedGroups': await vscode\.commands\.executeCommand\('bays\.manageSavedGroups'\)/);
});
function loadHost(mode = 'normal') {
  const left = { viewColumn: 1, tabs: [{ name: 'dirty-left', isDirty: true }] };
  const right = { viewColumn: 2, tabs: [{ name: 'notes', isDirty: true }, { name: 'terminal' }] };
  const groups = [left, right], originals = [left.tabs.slice(), right.tabs.slice()];
  let active = left, refreshed = 0;
  const calls = [], labels = new Map([[1, 'Left'], [2, 'Do not rename']]);
  const vscode = { Uri: { parse(value) { const u = new URL(value); return { scheme: u.protocol.slice(0, -1), path: u.pathname, query: u.search, fragment: u.hash }; } }, ViewColumn: { Beside: -2 },
    commands: { async executeCommand(id) {
      calls.push(id);
      if (id === 'vscode.getEditorLayout') return { orientation: 0, groups: groups.map(() => ({})) };
      if (id === 'workbench.action.focusSecondEditorGroup') { active = right; return; }
      if (id === 'workbench.action.newGroupRight') {
        if (mode === 'refused-split') return;
        const fresh = { viewColumn: 3, tabs: [] }; groups.push(fresh); active = fresh; return;
      }
      assert.fail('unexpected native command ' + id);
    } },
    workspace: { async openTextDocument(uri) {
      if (mode === 'replace-target') groups[2] = { viewColumn: 3, tabs: [{ name: 'external dirty', isDirty: true }] };
      if (mode === 'missing-file') throw new Error('missing');
      return { uri };
    } },
    window: { tabGroups: { all: groups, get activeTabGroup() { return active; } },
      async showQuickPick(items) { return items[0]; }, showInformationMessage() {}, showWarningMessage() {},
      async showTextDocument(doc, options) {
        const target = options.viewColumn === -2 ? right : groups.find(g => g.viewColumn === options.viewColumn);
        target.tabs.push({ doc }); active = target; return { viewColumn: target.viewColumn };
      } } };
  const built = esbuild.buildSync({ entryPoints: [path.join(root, 'src/services/ui/SavedGroupService.ts')], bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false });
  const module = { exports: {} };
  vm.runInNewContext(built.outputFiles[0].text, { module, exports: module.exports, require: id => id === 'vscode' ? vscode : require(id) });
  const service = new module.exports.SavedGroupService({ workspaceState: { get: () => [clone(first)] } }, {
    get: id => ({ label: labels.get(id) }), async setLabel(column, label) { labels.set(column, label); },
  }, () => refreshed++);
  return { service, left, right, groups, originals, labels, calls, get refreshed() { return refreshed; } };
}
test('Load with occupied adjacent group creates a fresh native identity without merging or renaming notes', async () => {
  const h = loadHost();
  const result = await h.service.load();
  assert.equal(h.groups.length, 3, 'Beside is not a new group');
  assert.notEqual(h.groups[2], h.right); assert.equal(h.groups[2].tabs.length, 1);
  assert.deepEqual(h.left.tabs, h.originals[0]); assert.deepEqual(h.right.tabs, h.originals[1]);
  assert.equal(h.labels.get(2), 'Do not rename'); assert.equal(h.labels.get(3), first.groupName);
  assert.equal(result.opened, 1);
});

test('Load refuses a replaced target before opening or renaming unrelated dirty content', async () => {
  const h = loadHost('replace-target');
  await assert.rejects(h.service.load(), /group.*changed|group.*unavailable/i);
  assert.equal(h.labels.has(3), false);
  assert.equal(h.groups[2].tabs.length, 1);
  assert.equal(h.groups[2].tabs[0].name, 'external dirty');
  assert.deepEqual(h.right.tabs, h.originals[1]);
});
test('Load reports refused native split without opening into adjacent notes', async () => {
  const h = loadHost('refused-split');
  await assert.rejects(h.service.load(), /creation.*identified/i);
  assert.deepEqual(h.right.tabs, h.originals[1]);
  assert.equal(h.labels.get(2), 'Do not rename');
});

test('Rename selects stable ID among duplicate names and only changes snapshot label', async () => {
  const h = host();
  h.handlers.push(items => { assert.notEqual(items[0].description, items[1].description); assert.ok(items[1].description.includes(second.id)); return items[1]; }, action('Rename'), (_, options) => { assert.match(options.prompt, /loaded.*group.*name.*unchanged/i); return '  Renamed  '; });
  assert.equal(typeof h.service.manage, 'function', 'saved snapshot management missing');
  await h.service.manage();
  assert.equal(h.writes.length, 1);
  assert.deepEqual(h.stored, [first, { ...second, name: 'Renamed' }]);
  const copy = h.service.list(); copy[0].uris.push('file:///mutated'); copy[0].name = 'mutated';
  assert.deepEqual(h.stored[0], first, 'list returns deep-enough defensive copies');
});
