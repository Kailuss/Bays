const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');

function host(initialWidth, automatic = false, initialExclusive = false, persisted) {
  let clock = 0, interval;
  class Clock extends Date { static now() { return clock; } }
  const file = path.join(root, 'src/platform/editorsColumn.ts');
  assert.ok(fs.existsSync(file), 'exclusive Editors column controller is missing');
  const callbacks = new Map(), calls = [], tabEvents = [], groupEvents = [], notices = [], statuses = [];
  const disposable = { dispose() {} };
  class TabInputWebview { constructor(viewType) { this.viewType = viewType; } }
  const groups = [1, 2, 3].map(viewColumn => ({ viewColumn, tabs: [], isActive: false }));
  function tab(group, input, extra = {}) {
    const t = { group, input, isPinned: false, ...extra }; group.tabs.push(t); return t;
  }
  const left = tab(groups[0], { type: 'file' });
  const panelTab = tab(groups[1], new TabInputWebview('mainThreadWebview-bays.editorsPanel'));
  const dirty = tab(groups[1], { type: 'untitled', text: 'unsaved stays here' }, { isDirty: true });
  const terminal = tab(groups[2], { type: 'terminal', processIdentity: 123 }, { isPinned: true });
  let active = groups[1]; active.isActive = true; groups.forEach(g => { g.activeTab = g.tabs[0]; });
  let layout = { orientation: 0, groups: [{ size: .35 }, { size: .15 }, { size: .5 }] };
  let onGet, onWarning, onSet;
  function activate(g, t = g.activeTab) { groups.forEach(x => { x.isActive = x === g; }); active = g; g.activeTab = t; }
  const stored = new Map(persisted ?? (initialWidth ? [['editorsColumn.width.v1', initialWidth]] : []));
  if (initialExclusive) stored.set('editorsColumn.exclusive.v1', true);
  const context = { subscriptions: [], extension: { packageJSON: { version: 'test-running-version' } }, workspaceState: {
    get(k) { return stored.get(k); }, async update(k, v) { stored.set(k, v); },
  } };
  const vscode = { TabInputWebview, workspace: { getConfiguration() { return { get() { return automatic; } }; } }, window: {
    tabGroups: { get all() { return groups; }, get activeTabGroup() { return active; },
      onDidChangeTabs(fn) { tabEvents.push(fn); return disposable; },
      onDidChangeTabGroups(fn) { groupEvents.push(fn); return disposable; } },
    createStatusBarItem() { const item = { ...disposable, show() {}, text: '', tooltip: '', command: '' }; statuses.push(item); return item; },
    async showWarningMessage(message) { notices.push(message); return onWarning?.(); },
    async showInformationMessage(message) { notices.push(message); },
  }, commands: {
    registerCommand(id, fn) { callbacks.set(id, fn); return disposable; },
    async executeCommand(id, arg) {
      calls.push([id, arg]);
      if (id === 'vscode.getEditorLayout') { if (onGet) { const f = onGet; onGet = undefined; f(); } return structuredClone(layout); }
      if (id === 'vscode.setEditorLayout') { const native=structuredClone(arg); if (onSet) { const fn=onSet; onSet=undefined; fn(native); } layout = native; return; }
      if (id === 'workbench.action.lockEditorGroup') { active.nativeLocked = true; return; }
      if (id === 'workbench.action.moveActiveEditorGroupLeft' || id === 'workbench.action.moveActiveEditorGroupRight') {
        const from=groups.indexOf(active),to=from+(id.endsWith('Left')?-1:1);
        [groups[from],groups[to]]=[groups[to],groups[from]];groups.forEach((g,i)=>{g.viewColumn=i+1;});
        groupEvents.forEach(fn=>fn({opened:[],closed:[],changed:groups}));return;
      }
      const names = ['First', 'Second', 'Third'];
      const index = names.findIndex(n => id === `workbench.action.focus${n}EditorGroup`);
      if (index >= 0) { activate(groups[index]); return; }
      if (id === 'workbench.action.openEditorAtIndex') { activate(active, active.tabs[arg]); active.selected = [active.activeTab]; tabEvents.forEach(fn => fn({ opened: [], changed: [active.activeTab], closed: [] })); return; }
      if (id === 'moveActiveEditor') {
        assert.equal(arg.by, 'group'); assert.equal(arg.to, 'position');
        const source = active, t = source.activeTab, target = groups.find(g => g.viewColumn === arg.value);
        for (const selected of source.selected?.length ? [...source.selected] : [t]) {
          if (source.tabs.includes(selected)) { source.tabs.splice(source.tabs.indexOf(selected), 1); selected.group = target; target.tabs.push(selected); }
        }
        source.selected = []; target.selected = [t]; source.activeTab = source.tabs[0]; activate(target, t);
        tabEvents.forEach(fn => fn({ opened: [], changed: [t], closed: [] })); return;
      }
      throw new Error(`Unexpected/unsafe command: ${id}`);
    },
  } };
  const result = esbuild.buildSync({ entryPoints: [file], bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false });
  const module = { exports: {} };
  vm.runInNewContext(result.outputFiles[0].text, { module, exports: module.exports, require(id) { assert.equal(id, 'vscode'); return vscode; }, Date: Clock, setTimeout, clearTimeout, setInterval(fn) { interval = fn; return { unref() {} }; }, clearInterval() { interval = undefined; } });
  const viewEvents = new Set(), disposeEvents = new Set();
  let onReveal;
  const panel = { visible: true, get viewColumn() { return panelTab.group.viewColumn; },
    onDidChangeViewState(fn) { viewEvents.add(fn); return { dispose() { viewEvents.delete(fn); } }; },
    onDidDispose(fn) { disposeEvents.add(fn); return { dispose() { disposeEvents.delete(fn); } }; },
    reveal() { if (onReveal) { onReveal(); } else { activate(panelTab.group, panelTab); } },
  };
  const controller = module.exports.registerEditorsColumn(context, () => panel);
  return { panel, viewEvents, disposeEvents, onReveal(fn) { onReveal = fn; }, showPanel() { panel.visible = true; viewEvents.forEach(fn => fn({ webviewPanel: panel })); },
    callbacks, calls, groups, dirty, terminal, left, panelTab, notices, controller, stored, statuses, context,
    async tick(ms = 1000) { clock += ms; if (interval) interval(); await controller.whenIdle(); },
    get layout() { return layout; }, set layout(value) { layout = value; },
    tab, activate, async event() { for (const fn of tabEvents) { fn({ opened: [], changed: [], closed: [] }); } await controller.whenIdle(); },
    async focus(g) { activate(g); groupEvents.forEach(fn => fn({ opened: [], changed: [g], closed: [] })); await controller.whenIdle(); },
    onGet(fn) { onGet = fn; },
    onWarning(fn) { onWarning = fn; },
    onSet(fn) { onSet = fn; },
  };
}

test('container width changes preserve chosen pixels while ordinary sash resizing updates intent', async () => {
  const h=host(undefined,true);h.layout={orientation:0,groups:[{size:511},{size:220},{size:423}]};
  await h.tick();await h.tick();await h.callbacks.get('bays.rememberEditorsWidth')();
  h.layout={orientation:0,groups:[{size:644},{size:277},{size:533}]};await h.tick();await h.tick();
  assert.ok(Math.abs(h.layout.groups[1].size-220)<.001,'sidebar growth is not a deliberate pane resize');
  assert.ok(Math.abs(h.stored.get('editorsColumn.width.v1').share-220/1454)<.001);
  h.layout={orientation:0,groups:[{size:600},{size:300},{size:554}]};await h.tick();await h.tick();
  assert.ok(Math.abs(h.stored.get('editorsColumn.width.v1').share-300/1454)<.001,'ordinary same-region manual resize still owns intent');
  await h.callbacks.get('bays.restoreEditorsWidth')();assert.ok(Math.abs(h.layout.groups[1].size-220)<.001,'explicit bookmark retains pixels across sidebar sizes');
});

test('container minimum clamping keeps chosen intent without repeated writes and allows subsequent manual resize', async () => {
  const h=host(undefined,true);h.layout={orientation:0,groups:[{size:511},{size:400},{size:423}]};await h.tick();await h.tick();
  h.layout={orientation:0,groups:[{size:220},{size:300},{size:220}]};
  h.onSet(value=>{value.groups=[{size:220},{size:300},{size:220}];});await h.tick();
  assert.equal(h.stored.get('editorsColumn.width.v1').pixels,400,'native clamp must not become chosen intent');
  const writes=h.calls.filter(([id])=>id==='vscode.setEditorLayout').length;
  await h.tick();await h.tick();assert.equal(h.calls.filter(([id])=>id==='vscode.setEditorLayout').length,writes,'no resize loop against native minimums');
  h.layout={orientation:0,groups:[{size:220},{size:280},{size:240}]};await h.tick();await h.tick();
  assert.equal(h.stored.get('editorsColumn.width.v1').pixels,280,'manual same-region change remains authoritative');
});

test('visible-panel launcher is a strict no-op without a native reveal or sizing read', async () => {
  const h=host(undefined,true);h.onReveal(()=>assert.fail('visible panel must not be revealed'));
  await h.controller.revealPanel();assert.deepEqual(h.calls,[]);
});

test('necessary hidden-panel reveal restores current native pixels, not stale saved shares, before observation', async () => {
  const h=host(undefined,true);h.layout={orientation:0,groups:[{size:644},{size:220},{size:590}]};await h.tick();await h.tick();await h.callbacks.get('bays.rememberEditorsWidth')();
  const bookmark=JSON.stringify(h.stored.get('editorsColumn.bookmark.v1'));
  h.panel.visible=false;h.layout={orientation:0,groups:[{size:511},{size:220},{size:423}]};
  h.onReveal(()=>{h.layout={orientation:0,groups:[{size:220},{size:714},{size:220}]};h.showPanel();});
  await h.controller.revealPanel();assert.deepEqual(h.layout.groups.map(g=>g.size),[511,220,423]);
  assert.equal(JSON.stringify(h.stored.get('editorsColumn.bookmark.v1')),bookmark);
  await h.tick();await h.tick();assert.ok(Math.abs(h.stored.get('editorsColumn.width.v1').share-220/1154)<.0001);
  assert.equal(h.viewEvents.size,0);assert.equal(h.disposeEvents.size,0);
});

test('hidden reveal abandons correction on changed tab membership, topology or active identity', async () => {
  for(const mutate of [h=>h.tab(h.groups[0],{}),h=>h.groups.reverse(),h=>h.activate(h.groups[0])]){
    const h=host();h.panel.visible=false;
    h.onReveal(()=>{mutate(h);h.showPanel();});await h.controller.revealPanel();
    assert.ok(h.calls.every(([id])=>id!=='vscode.setEditorLayout'));
  }
});

test('hidden reveal rejects concurrent user resize between post-reveal readbacks', async () => {
  const h=host();h.panel.visible=false;
  h.onReveal(()=>{h.showPanel();h.onGet(()=>h.onGet(()=>{h.layout.groups[0].size=.5;}));});
  await h.controller.revealPanel();assert.ok(h.calls.every(([id])=>id!=='vscode.setEditorLayout'));
});

test('hidden reveal failure releases listeners and queue for subsequent controls', async () => {
  const h=host();h.panel.visible=false;h.onReveal(()=>{throw Error('native reveal refused');});
  await h.controller.revealPanel();assert.equal(h.viewEvents.size,0);assert.equal(h.disposeEvents.size,0);
  await h.callbacks.get('bays.rememberEditorsWidth')();assert.ok(h.stored.has('editorsColumn.bookmark.v1'));
});

test('hidden panel disposal cancels pending reveal without a layout write or blocked queue', async () => {
  const h=host();h.panel.visible=false;h.onReveal(()=>h.disposeEvents.forEach(fn=>fn()));
  await h.controller.revealPanel();assert.ok(h.calls.every(([id])=>id!=='vscode.setEditorLayout'));
  assert.equal(h.viewEvents.size,0);assert.equal(h.disposeEvents.size,0);
});

test('an undismissed warning cannot stall Centre, Remember, Restore or automatic sizing', async () => {
  const h=host();let warned;
  const shown=new Promise(resolve=>{warned=resolve;});
  h.onWarning(()=>{warned();return new Promise(()=>{});});
  h.layout={orientation:1,groups:[{size:.35},{size:.15},{size:.5}]};
  const rejectedCentre=h.callbacks.get('bays.centreEditors')();await shown;
  h.layout={orientation:0,groups:[{size:.35},{size:.15},{size:.5}]};
  const next=h.callbacks.get('bays.rememberEditorsWidth')();
  const completed=await Promise.race([Promise.all([rejectedCentre,next]).then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),60))]);
  assert.equal(completed,true,'a nonmodal warning must not keep the entire command queue waiting for dismissal');
  assert.equal(h.stored.get('editorsColumn.width.v1').share,.15);
});

test('automatic latest-width tracking must not overwrite the explicit Remember bookmark used by Restore', async () => {
  const h=host(undefined,true);await h.tick();await h.tick();
  await h.callbacks.get('bays.rememberEditorsWidth')();
  h.layout={orientation:0,groups:[{size:.3},{size:.3},{size:.4}]};await h.tick();await h.tick();
  await h.callbacks.get('bays.restoreEditorsWidth')();
  assert.ok(Math.abs(h.layout.groups[1].size-.15)<.0001,'Restore must return to the explicitly remembered width, not the auto-overwritten latest width');
});

test('bookmark survives automatic resize, internal Centre and reconstructed controller independently of latest intent', async () => {
  const h=host(undefined,true);await h.tick();await h.tick();
  await h.callbacks.get('bays.rememberEditorsWidth')();
  h.layout={orientation:0,groups:[{size:.25},{size:.3},{size:.45}]};await h.tick();await h.tick();
  await h.callbacks.get('bays.centreEditors')();
  assert.equal(h.stored.get('editorsColumn.bookmark.v1').share,.15);
  const reloaded=host(undefined,true,false,h.stored);await reloaded.tick();
  assert.ok(Math.abs(reloaded.layout.groups[1].size-.3)<.0001,'reload resumes latest, not the explicit bookmark');
  await reloaded.callbacks.get('bays.restoreEditorsWidth')();
  assert.ok(Math.abs(reloaded.layout.groups[1].size-.15)<.0001);
  await reloaded.focus(reloaded.groups[0]);await reloaded.tick();await reloaded.tick();
  assert.ok(Math.abs(reloaded.layout.groups[1].size-.15)<.0001,'observer/focus cannot undo explicit Restore');
});

test('explicit Restore wins over a queued focus repair and an observer already reading the old latest width', async () => {
  const h=host(undefined,true);await h.tick();await h.tick();await h.callbacks.get('bays.rememberEditorsWidth')();
  h.layout={orientation:0,groups:[{size:.3},{size:.3},{size:.4}]};await h.tick();await h.tick();
  h.onGet(()=>{void h.focus(h.groups[0]);void h.callbacks.get('bays.restoreEditorsWidth')();});
  await h.tick();await h.controller.whenIdle();
  assert.ok(Math.abs(h.layout.groups[1].size-.15)<.0001);
  assert.equal(h.stored.get('editorsColumn.width.v1').share,.15);
  await h.tick();await h.tick();assert.ok(Math.abs(h.layout.groups[1].size-.15)<.0001);
});

test('legacy memory is preserved before automatic tracking can replace it', async () => {
  const h=host({share:.15,column:2,count:3},true);await h.tick();
  h.layout={orientation:0,groups:[{size:.3},{size:.3},{size:.4}]};await h.tick();await h.tick();
  const reloaded=host(undefined,true,false,h.stored);await reloaded.tick();
  await reloaded.callbacks.get('bays.restoreEditorsWidth')();
  assert.ok(Math.abs(reloaded.layout.groups[1].size-.15)<.0001);
});

test('failed explicit Restore preserves both bookmark and latest intent and never poisons the next command', async () => {
  const h=host(undefined,true);await h.tick();await h.tick();await h.callbacks.get('bays.rememberEditorsWidth')();
  h.layout={orientation:0,groups:[{size:.3},{size:.3},{size:.4}]};await h.tick();await h.tick();
  h.onSet(()=>{throw Error('native sizing refused');});h.onWarning(()=>new Promise(()=>{}));
  await h.callbacks.get('bays.restoreEditorsWidth')();
  assert.equal(h.stored.get('editorsColumn.width.v1').share,.3);
  assert.equal(h.stored.get('editorsColumn.bookmark.v1').share,.15);
  await h.callbacks.get('bays.restoreEditorsWidth')();assert.ok(Math.abs(h.layout.groups[1].size-.15)<.0001);
});

test('native minimum constraint cannot claim or persist a successful explicit Restore', async () => {
  const h=host(undefined,true);await h.tick();await h.tick();await h.callbacks.get('bays.rememberEditorsWidth')();
  h.layout={orientation:0,groups:[{size:.3},{size:.3},{size:.4}]};await h.tick();await h.tick();
  h.onSet(arg=>{arg.groups=[{size:.3},{size:.3},{size:.4}];});
  await h.callbacks.get('bays.restoreEditorsWidth')();
  assert.equal(h.stored.get('editorsColumn.width.v1').share,.3,'native refusal must not commit requested latest intent');
  assert.match(h.notices.at(-1),/minimum|constraint/i);
});

test('explicit Restore reports no bookmark and successful no-op without waiting for notification dismissal', async () => {
  const h=host();h.onWarning(()=>new Promise(()=>{}));
  await h.callbacks.get('bays.restoreEditorsWidth')();assert.match(h.notices.at(-1),/Remember Width/);
  await h.callbacks.get('bays.rememberEditorsWidth')();h.notices.length=0;
  await h.callbacks.get('bays.restoreEditorsWidth')();assert.match(h.notices.at(-1)||'',/restored|already/i);
});

test('reloaded dedicated column resumes prior repair consent without passive focus or layout writes', async () => {
  const h = host({ share: .15, column: 2, count: 3 }, false, true);
  h.groups[1].tabs = [h.panelTab];
  h.controller.refresh();
  await h.tick(); await h.tick();
  assert.match(h.statuses[0].text, /exclusive/);
  assert.ok(h.calls.every(([id]) => id === 'vscode.getEditorLayout'), 'resume consent only reads layout, never mutates it or focus');
  const incoming = h.tab(h.groups[1], { type: 'active-targeted-after-reload' });
  h.activate(h.groups[1], incoming);
  await h.event();
  assert.deepEqual(h.groups[1].tabs, [h.panelTab]);
  assert.ok(h.groups[0].tabs.includes(incoming));
});

test('automatic width captures settled manual sizing and restores it on native focus without Remember', async () => {
  const h = host(undefined, true);
  await h.tick(); await h.tick(); await h.tick();
  assert.equal(h.stored.get('editorsColumn.width.v1')?.share, .15, 'automatic initial width capture missing');
  h.layout = { orientation: 0, groups: [{ size: .3 }, { size: .2 }, { size: .5 }] };
  await h.tick(); await h.tick();
  assert.equal(h.stored.get('editorsColumn.width.v1').share, .2, 'settled resize updates saved intent');
  h.layout = { orientation: 0, groups: [{ size: .2 }, { size: .6 }, { size: .2 }] };
  await h.focus(h.groups[0]);
  assert.equal(h.layout.groups[1].size, .2, 'focus expansion must not become saved intent');
  assert.deepEqual(h.layout.groups.map(g => g.size), [.3, .2, .5], 'automatic sizing also preserves the chosen column position');
  assert.equal(h.stored.get('editorsColumn.width.v1').share, .2);
  h.layout = { orientation: 0, groups: [{ size: .6 }, { size: .2 }, { size: .2 }] };
  await h.focus(h.groups[2]);
  assert.deepEqual(h.layout.groups.map(g => g.size), [.3, .2, .5], 'position must restore even when middle width itself did not change');
});

test('automatic width resumes saved intent after reload but refuses topology changes, focus races and disposal', async () => {
  const saved = { share: .12, column: 2, count: 3 };
  const resumed = host(saved, true);
  await resumed.tick();
  assert.equal(resumed.layout.groups[1].size, .12, 'automatic resume must not require Restore');
  const replaced = host(undefined, true);
  await replaced.tick(); await replaced.tick();
  replaced.groups[0] = { ...replaced.groups[0] };
  await replaced.focus(replaced.groups[2]);
  replaced.layout.groups[1].size = .4;
  await replaced.tick(); await replaced.tick();
  assert.equal(replaced.stored.get('editorsColumn.width.v1').share, .15, 'topology replacement cannot inherit sizing consent');
  const raced = host(undefined, true);
  await raced.tick();
  raced.onGet(() => { void raced.focus(raced.groups[0]); });
  await raced.tick();
  assert.equal(raced.stored.size, 0, 'focus race cannot capture expanded width');
  const disposed = host(undefined, true);
  await disposed.tick();
  disposed.onGet(() => disposed.context.subscriptions.forEach(d => d.dispose()));
  await disposed.tick();
  assert.equal(disposed.stored.size, 0, 'disposed observer cannot persist late results');
});

test('Centre also shrinks a wide Editors pane to 220px without replacing the explicit width bookmark', async () => {
  const h=host(undefined,true);
  h.layout={orientation:0,groups:[{size:250},{size:700},{size:504}]};
  await h.callbacks.get('bays.rememberEditorsWidth')();
  const bookmark=JSON.stringify(h.stored.get('editorsColumn.bookmark.v1'));
  await h.callbacks.get('bays.centreEditors')();
  assert.deepEqual(h.layout.groups.map(g=>g.size),[617,220,617],'Centre must both narrow and centre an oversized pane');
  assert.equal(JSON.stringify(h.stored.get('editorsColumn.bookmark.v1')),bookmark,'Centre must not replace the explicit Remember bookmark');
  await h.tick();await h.tick();
  assert.equal(h.layout.groups[1].size,220,'automatic tracking must retain the new compact width');
});

test('Centre adopts native clamped readback as latest intent without changing the explicit bookmark', async () => {
  const h=host(undefined,true);
  h.layout={orientation:0,groups:[{size:250},{size:700},{size:504}]};
  await h.callbacks.get('bays.rememberEditorsWidth')();
  const bookmark=JSON.stringify(h.stored.get('editorsColumn.bookmark.v1'));
  h.onSet(value=>{assert.equal(value.groups[1].size,220);value.groups=[{size:607},{size:240},{size:607}];});
  await h.callbacks.get('bays.centreEditors')();
  assert.equal(h.stored.get('editorsColumn.width.v1').pixels,240,'native constraint readback, not promised universal220 minimum');
  assert.equal(JSON.stringify(h.stored.get('editorsColumn.bookmark.v1')),bookmark);
  await h.tick();await h.tick();assert.equal(h.layout.groups[1].size,240);
});

test('Centre never widens a sub-target pane from stale armed shares or a changed editor region', async () => {
  for (const scenario of ['region-growth','manual-smaller']) {
    const h=host(undefined,true);
    h.layout={orientation:0,groups:[{size:400},{size:150},{size:450}]};
    await h.callbacks.get('bays.rememberEditorsWidth')();
    const bookmark=JSON.stringify(h.stored.get('editorsColumn.bookmark.v1'));
    h.layout=scenario==='region-growth'
      ? {orientation:0,groups:[{size:800},{size:150},{size:1050}]}
      : {orientation:0,groups:[{size:430},{size:100},{size:470}]};
    const smaller=h.layout.groups[1].size;
    await h.callbacks.get('bays.centreEditors')();
    assert.equal(h.layout.groups[1].size,smaller,scenario+': no deliberate widening below220');
    assert.equal(h.layout.groups[0].size,h.layout.groups[2].size);
    assert.equal(JSON.stringify(h.stored.get('editorsColumn.bookmark.v1')),bookmark);
  }
});

test('automatic centring commits the new side geometry instead of replaying the previous position', async () => {
  const h = host(undefined, true);
  await h.tick(); await h.tick();
  h.layout = { orientation: 0, groups: [{ size: .2 }, { size: .6 }, { size: .2 }] };
  await h.callbacks.get('bays.centreEditors')();
  h.layout = { orientation: 0, groups: [{ size: .2 }, { size: .6 }, { size: .2 }] };
  await h.focus(h.groups[0]);
  assert.deepEqual(h.layout.groups.map(g => g.size), [.425, .15, .425]);
});

test('Centre moves a valid off-centre Editors group into the middle without moving or recreating its tabs', async () => {
  for (const side of ['left','right']) {
    const h=host(undefined,true),panel=h.panelTab.group,others=h.groups.filter(g=>g!==panel);
    h.groups.splice(0,3,...(side==='left'?[panel,...others]:[...others,panel]));h.groups.forEach((g,i)=>{g.viewColumn=i+1;});
    h.layout={orientation:0,groups:(side==='left'?[.15,.35,.5]:[.35,.5,.15]).map(size=>({size}))};
    const memberships=new Map(h.groups.map(g=>[g,[...g.tabs]]));
    await h.callbacks.get('bays.centreEditors')();
    assert.equal(panel.viewColumn,2,'Centre must move the whole existing Editors group');
    assert.deepEqual(h.layout.groups.map(g=>g.size),[.425,.15,.425]);
    for(const [group,tabs] of memberships)assert.deepEqual(group.tabs,tabs);
    assert.equal(h.groups.length,3);
  }
});

test('Centre Editors keeps an already-smaller middle width and equalizes sides without focus or tab changes', async () => {
  const h = host();
  const centre = h.callbacks.get('bays.centreEditors');
  assert.equal(typeof centre, 'function', 'explicit Centre Editors action missing');
  const tabs = h.groups.map(g => [...g.tabs]);
  await centre();
  assert.deepEqual(h.layout.groups.map(g => g.size), [.425, .15, .425]);
  assert.deepEqual(h.groups.map(g => g.tabs), tabs);
  assert.ok(h.calls.every(([id]) => /^vscode\.(get|set)EditorLayout$/.test(id)));
});

test('armed width suspends when a native group is replaced despite identical count/columns', async () => {
  const h = host();
  await h.callbacks.get('bays.rememberEditorsWidth')();
  h.groups[0] = { ...h.groups[0], tabs: [...h.groups[0].tabs] };
  h.layout.groups[1].size = .3;
  await h.focus(h.groups[2]);
  assert.equal(h.calls.filter(([id]) => id === 'vscode.setEditorLayout').length, 0);
  assert.match(h.statuses[0].tooltip, /suspended.*Remember/i);
  await h.callbacks.get('bays.restoreEditorsWidth')();
  assert.equal(h.calls.filter(([id]) => id === 'vscode.setEditorLayout').length, 0, 'stale armed topology requires fresh Remember');
  await h.callbacks.get('bays.rememberEditorsWidth')();
  h.layout.groups[1].size = .5;
  await h.focus(h.groups[0]);
  assert.equal(h.calls.filter(([id]) => id === 'vscode.setEditorLayout').length, 1);
});

test('Centre refuses off-centre/nested/floating layouts and races without moving groups or tabs', async () => {
  for (const change of ['offcentre', 'nested', 'floating', 'tabrace', 'resize']) {
    const h = host();
    if (change === 'offcentre') { h.groups[1].viewColumn = 1; }
    if (change === 'nested') { h.layout.groups[0].groups = [{ size: 1 }]; }
    if (change === 'floating') { h.groups.push({ viewColumn: 4, tabs: [] }); }
    if (change === 'tabrace') { h.onGet(() => h.tab(h.groups[0], { type: 'concurrent' })); }
    if (change === 'resize') { h.onGet(() => queueMicrotask(() => { h.layout.groups[0].size = .4; })); }
    await h.callbacks.get('bays.centreEditors')();
    assert.equal(h.calls.filter(([id]) => id !== 'vscode.getEditorLayout').length, 0, change);
    assert.equal(h.notices.length, 1, change);
  }
});

test('transient topology changes suspend sizing even if count and identity return before focus changes', async () => {
  const h = host();
  await h.callbacks.get('bays.rememberEditorsWidth')();
  h.groups.push({ viewColumn: 4, tabs: [] });
  await h.focus(h.groups[1]);
  h.groups.pop();
  h.layout.groups[1].size = .3;
  await h.focus(h.groups[0]);
  assert.equal(h.calls.filter(([id]) => id === 'vscode.setEditorLayout').length, 0);
});

test('recreated Editors native group requires new explicit Repair rather than inheriting routing consent', async () => {
  const h = host();
  await h.callbacks.get('bays.repairEditorsColumn')();
  h.groups[1] = { ...h.groups[1], tabs: [h.panelTab] };
  const incoming = h.tab(h.groups[1], { type: 'new-layout-file' });
  h.activate(h.groups[1], incoming);
  const before = h.calls.length;
  await h.event();
  assert.equal(h.calls.length, before);
  assert.ok(h.groups[1].tabs.includes(incoming));
  assert.match(h.statuses[0].tooltip, /not requested/);
});

test('duplicate or noncontiguous native columns refuse size-only Centre and Repair without native mutations', async () => {
  for (const action of ['centreEditors', 'repairEditorsColumn']) {
    const h = host(); h.groups[2].viewColumn = 2;
    await h.callbacks.get(`bays.${action}`)();
    assert.ok(h.calls.every(([id]) => id === 'vscode.getEditorLayout'));
    assert.equal(h.notices.length, 1);
  }
});

test('explicit repair separates pre-existing dirty Untitled and native-locks verified Editors group without close/reopen or pin edits', async () => {
  const h = host();
  assert.equal(h.calls.length, 0, 'passive activation must not touch live tabs');
  await h.callbacks.get('bays.repairEditorsColumn')();
  assert.deepEqual(h.groups[1].tabs, [h.panelTab]);
  assert.ok(h.groups[0].tabs.includes(h.dirty));
  assert.equal(h.dirty.input.text, 'unsaved stays here');
  assert.equal(h.groups[1].nativeLocked, true);
  assert.equal(h.terminal.input.processIdentity, 123);
  assert.equal(h.terminal.isPinned, true);
  assert.equal(h.dirty.isPinned, false);
  assert.ok(h.calls.every(([id]) => !/close|openWith|vscode.open$|terminal/.test(id)));
});

test('after repair, active ordinary Untitled and explicit targeted opaque tabs relocate live with event-loop reentry bounded', async () => {
  const h = host();
  await h.callbacks.get('bays.repairEditorsColumn')();
  for (const input of [{ type: 'untitled', text: 'new dirty text' }, { type: 'opaque', session: 'same live instance' }]) {
    const incoming = h.tab(h.groups[1], input, { isDirty: true });
    h.activate(h.groups[1], incoming);
    await h.event();
    assert.deepEqual(h.groups[1].tabs, [h.panelTab]);
    assert.ok(h.groups[0].tabs.includes(incoming));
    assert.equal(incoming.input, input);
  }
  assert.ok(h.calls.length < 40, 'own move events must not create an endless routing loop');
});

test('repair refuses ambiguous floating-window group ordinals before native focus, lock or move', async () => {
  const h = host();
  h.groups.push({ viewColumn: 4, tabs: [], isActive: false });
  await h.callbacks.get('bays.repairEditorsColumn')();
  assert.ok(h.groups[1].tabs.includes(h.dirty));
  assert.ok(h.calls.every(([id]) => id === 'vscode.getEditorLayout'));
  assert.equal(h.notices.length, 1);
});

test('incoming relocation collapses native multiselection so it never carries the Editors panel along', async () => {
  const h = host();
  await h.callbacks.get('bays.repairEditorsColumn')();
  const incoming = h.tab(h.groups[1], { type: 'targeted-file' });
  h.activate(h.groups[1], incoming);
  h.groups[1].selected = [h.panelTab, incoming];
  await h.event();
  assert.deepEqual(h.groups[1].tabs, [h.panelTab]);
  assert.ok(h.groups[0].tabs.includes(incoming));
});

test('background foreign tabs auto-repair on the next deliberate column focus, never during passive output', async () => {
  const h=host();await h.callbacks.get('bays.repairEditorsColumn')();
  await h.focus(h.groups[2]);
  const incoming=h.tab(h.panelTab.group,{type:'background-target'});
  const calls=h.calls.length;await h.event();assert.equal(h.calls.length,calls,'passive output must not steal focus');
  await h.focus(h.panelTab.group);
  assert.deepEqual(h.panelTab.group.tabs,[h.panelTab],'focusing Editors must automatically clear deferred foreign tabs');
  assert.ok(h.groups[0].tabs.includes(incoming));
});

test('inactive targeted opens do not steal focus; explicit repair safely relocates them', async () => {
  const h = host();
  await h.callbacks.get('bays.repairEditorsColumn')();
  h.activate(h.groups[2], h.terminal);
  const incoming = h.tab(h.groups[1], { type: 'background-webview' });
  const start = h.calls.length;
  await h.event();
  assert.equal(h.calls.length, start, 'background opens must not focus a terminal or editor');
  assert.ok(h.groups[1].tabs.includes(incoming));
  await h.callbacks.get('bays.repairEditorsColumn')();
  await h.controller.whenIdle();
  assert.ok(h.groups[0].tabs.includes(incoming));
  assert.equal(h.notices.length, 0, 'repair-generated selection events must not queue a duplicate stale move');
});

test('remembered middle width survives plain-focus auto-expansion without equal thirds or membership changes', async () => {
  const h = host();
  const remember = h.callbacks.get('bays.rememberEditorsWidth');
  assert.equal(typeof remember, 'function', 'explicit Remember Editors Width command is missing');
  await remember();
  const before = h.groups.map(g => [...g.tabs]);
  await h.focus(h.groups[0]);
  h.layout = { orientation: 0, groups: [{ size: .2 }, { size: .3 }, { size: .5 }] };
  await h.focus(h.groups[1]);
  assert.ok(Math.abs(h.layout.groups[1].size - .15) < 1e-9);
  assert.ok(Math.abs(h.layout.groups[0].size / h.layout.groups[2].size - .4) < 1e-9, 'preserve current content-side proportions');
  assert.deepEqual(h.groups.map(g => g.tabs), before);
  assert.equal(h.layout.groups.length, 3);
  assert.equal(h.layout.orientation, 0);
  assert.ok(h.calls.every(([id]) => id !== 'moveActiveEditor'));
});

test('concurrent tab/group edits and manual resizes abort size-only restore rather than applying a stale workspace grid', async () => {
  for (const change of ['tab', 'group', 'resize']) {
    const h = host();
    await h.callbacks.get('bays.rememberEditorsWidth')();
    h.layout = { orientation: 0, groups: [{ size: .2 }, { size: .3 }, { size: .5 }] };
    h.onGet(() => {
      if (change === 'tab') { h.tab(h.groups[2], { type: 'new-content' }); }
      if (change === 'group') { h.groups.reverse(); h.groups[0].viewColumn = 1; }
      if (change === 'resize') { queueMicrotask(() => { h.layout.groups[0].size = .23; }); }
    });
    await h.callbacks.get('bays.restoreEditorsWidth')();
    assert.equal(h.calls.filter(([id]) => id === 'vscode.setEditorLayout').length, 0, change);
  }
});

test('nested grids, missing panels, moved columns, floating/mismatched group counts and no content split never rebuild the layout', async () => {
  for (const change of ['nested', 'missing', 'column', 'floating', 'alone']) {
    const h = host();
    await h.callbacks.get('bays.rememberEditorsWidth')();
    h.layout.groups[1].size = .3;
    if (change === 'nested') { h.layout.groups[0] = { groups: [{ size: .1 }, { size: .2 }], size: .3 }; }
    if (change === 'missing') { h.groups[1].tabs = []; }
    if (change === 'column') { h.groups[1].viewColumn = 3; }
    if (change === 'floating') { h.groups.pop(); }
    if (change === 'alone') { h.groups.splice(0, 1); h.groups.pop(); }
    await h.callbacks.get('bays.restoreEditorsWidth')();
    assert.equal(h.calls.filter(([id]) => id === 'vscode.setEditorLayout').length, 0, change);
  }
});

test('width memory never replays a stale width after a new explicit Remember action', async () => {
  const h = host();
  await h.callbacks.get('bays.rememberEditorsWidth')();
  h.layout = { orientation: 0, groups: [{ size: .35 }, { size: .2 }, { size: .45 }] };
  await h.callbacks.get('bays.rememberEditorsWidth')();
  h.layout = { orientation: 0, groups: [{ size: .2 }, { size: .4 }, { size: .4 }] };
  await h.focus(h.groups[2]);
  assert.ok(Math.abs(h.layout.groups[1].size - .2) < 1e-9);
  assert.ok(h.statuses[0].tooltip.includes('20.0%'), 'saved width must be visible in running-version diagnostics');
});

test('repeated same-active-group layout echoes cannot create a native minimum-width resize loop', async () => {
  const h = host();
  await h.callbacks.get('bays.rememberEditorsWidth')();
  await h.focus(h.groups[0]);
  h.layout.groups[1].size = .3;
  await h.focus(h.groups[1]);
  const writes = h.calls.filter(([id]) => id === 'vscode.setEditorLayout').length;
  for (let i = 0; i < 5; i++) {
    h.layout.groups[1].size = .3; // native constraint/echo restores a different actual size
    await h.focus(h.groups[1]); // changed notification, not a new active-group transition
  }
  assert.equal(h.calls.filter(([id]) => id === 'vscode.setEditorLayout').length, writes);
});

test('background output/tab changes never trigger focus-affecting layout writes even with remembered sizing', async () => {
  const h = host();
  await h.callbacks.get('bays.rememberEditorsWidth')();
  h.activate(h.groups[2], h.terminal);
  h.layout.groups[1].size = .3;
  const before = h.calls.length;
  h.tab(h.groups[0], { type: 'passive-output' });
  await h.event();
  assert.equal(h.calls.length, before, 'only explicit Restore or group-focus events may resize');
});

test('persisted width does not mutate a restoring window until an explicit Restore or Remember action arms focus sizing', async () => {
  const h = host({ share: .15, column: 2, count: 3 });
  h.layout.groups[1].size = .3;
  await h.focus(h.groups[0]);
  assert.equal(h.calls.length, 0, 'saved memory alone is not consent to replay commands during activation/restore');
  await h.callbacks.get('bays.restoreEditorsWidth')();
  assert.ok(h.calls.some(([id]) => id === 'vscode.setEditorLayout'));
  h.layout.groups[1].size = .3;
  await h.focus(h.groups[1]);
  assert.ok(Math.abs(h.layout.groups[1].size / h.layout.groups.reduce((s, g) => s + g.size, 0) - .15) < 1e-9);
});

test('passive attach/activation/disposal never moves, resizes, closes or reloads; diagnostics identify running bytes', () => {
  const h = host();
  h.groups[1].tabs.push(h.dirty);
  for (const subscription of h.context.subscriptions) { subscription.dispose(); }
  assert.equal(h.calls.length, 0);
  assert.match(h.statuses[0].text, /test-running-version/);
  assert.equal(h.statuses[0].command, 'bays.repairEditorsColumn');
});

test('extension wires the column controller and contributes discoverable repair/width actions without global config writes', () => {
  const source = fs.readFileSync(path.join(root, 'src/extension.ts'), 'utf8');
  assert.match(source, /registerEditorsColumn\(context, \(\) => editorsPanel\)/);
  assert.match(source, /columnController\.refresh\(\)/, 'panel attach/dispose must refresh diagnostics without native side effects');
  const manifest = JSON.parse(fs.readFileSync(path.join(process.env.BAYS_EXTENSION_PATH || root, 'package.json'), 'utf8'));
  for (const suffix of ['repairEditorsColumn', 'rememberEditorsWidth', 'restoreEditorsWidth']) {
    assert.ok(manifest.contributes.commands.some(c => c.command === `bays.${suffix}`), suffix);
  }
  assert.ok(manifest.contributes.viewsWelcome.some(v => v.view === 'bays.editorsLauncher' && /repairEditorsColumn/.test(v.contents)));
  const adapter = fs.readFileSync(path.join(root, 'src/platform/editorsColumn.ts'), 'utf8');
  assert.doesNotMatch(adapter, /getConfiguration[^\n]*\.update\(|child_process|tabGroups\.close/);
  assert.equal(manifest.contributes.configuration.properties['bays.autoRememberEditorsWidth'].default, true);
  assert.match(adapter, /clearInterval\(observer\)/, 'automatic observer must be disposed');
});
