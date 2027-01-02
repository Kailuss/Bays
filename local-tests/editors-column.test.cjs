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
    async groupEvent(event) { groupEvents.forEach(fn => fn(event)); await controller.whenIdle(); },
    onGet(fn) { onGet = fn; },
    onWarning(fn) { onWarning = fn; },
    onSet(fn) { onSet = fn; },
  };
}


for (const side of ['left', 'right']) {
 test('content pane removal retains latest manual pixel width: '+side, async()=>{
  const h=host();h.groups[1].tabs=[h.panelTab];
  h.layout={orientation:0,groups:[{size:412},{size:263},{size:411}]};
  await h.controller.observeGeometry();
  h.layout={orientation:0,groups:[{size:400},{size:320},{size:366}]};
  await h.controller.observeGeometry();
  const removed=side==='right'?h.groups.pop():h.groups.shift();
  h.groups.forEach((g,i)=>g.viewColumn=i+1);
  h.layout={orientation:0,groups:(side==='right'?[400,686]:[720,366]).map(size=>({size}))};
  const tabs=h.groups.map(g=>[...g.tabs]);
  await h.groupEvent({opened:[],closed:[removed],changed:h.groups});
  assert.equal(h.layout.groups[h.panelTab.group.viewColumn-1].size,320);
  assert.equal(h.layout.groups.reduce((n,g)=>n+g.size,0),1086);
  assert.deepEqual(h.groups.map(g=>g.tabs),tabs);
  assert.ok(h.calls.filter(([id])=>id!=='vscode.getEditorLayout').every(([id])=>id==='vscode.setEditorLayout'));
  assert.equal(h.calls.filter(([id])=>id==='vscode.setEditorLayout').length,1);
 });
}
test('pane-removal correction refuses changed container, replacement, concurrent resize and disposal',async()=>{
 for(const race of ['container','replacement','resize','dispose']){
  const h=host();h.groups[1].tabs=[h.panelTab];h.layout={orientation:0,groups:[{size:412},{size:263},{size:411}]};
  await h.controller.observeGeometry();const removed=h.groups.pop();
  h.layout={orientation:0,groups:[{size:412},{size:674}]};
  if(race==='container')h.layout.groups[0].size=500;
  if(race==='replacement')h.groups[0]={...h.groups[0]};
  if(race==='resize')h.onGet(()=>queueMicrotask(()=>{h.layout.groups[1].size=500;}));
  if(race==='dispose')h.context.subscriptions.forEach(d=>d.dispose());
  await h.groupEvent({opened:[],closed:[removed],changed:h.groups});
  assert.ok(h.calls.every(([id])=>id!=='vscode.setEditorLayout'),race);
 }
});
test('geometry reports only observe and never resize manual sash or focus',async()=>{
 const h=host();h.groups[1].tabs=[h.panelTab];h.layout={orientation:0,groups:[{size:412},{size:263},{size:411}]};
 await h.controller.observeGeometry();h.layout.groups[1].size=400;await h.controller.observeGeometry();
 await h.focus(h.groups[0]);await h.focus(h.panelTab.group);
 assert.equal(h.layout.groups[1].size,400);assert.ok(h.calls.every(([id])=>id!=='vscode.setEditorLayout'));
});

test('minimum-width native focus expansion restores pixels without a width polling loop',async()=>{
 const h=host();h.groups[1].tabs=[h.panelTab];h.groups.pop();
 h.layout={orientation:0,groups:[{size:866},{size:220}]};
 await h.controller.observeGeometry();await h.focus(h.groups[0]);
 h.layout={orientation:0,groups:[{size:220},{size:866}]};
 await h.focus(h.panelTab.group);
 assert.deepEqual(h.layout.groups.map(g=>g.size),[866,220]);
 assert.equal(h.calls.filter(([id])=>id==='vscode.setEditorLayout').length,1);
});
test('minimum-focus guard never reverts a newer manual width or an unrelated layout change',async()=>{
 for(const mode of ['manual','unrelated','race']){
  const h=host();h.groups[1].tabs=[h.panelTab];h.groups.pop();
  h.layout={orientation:0,groups:[{size:866},{size:220}]};await h.controller.observeGeometry();await h.focus(h.groups[0]);
  if(mode==='manual'){h.layout={orientation:0,groups:[{size:686},{size:400}]};await h.controller.observeGeometry();}
  else if(mode==='unrelated')h.layout={orientation:0,groups:[{size:412},{size:674}]};
  else {h.layout={orientation:0,groups:[{size:220},{size:866}]};h.onGet(()=>queueMicrotask(()=>{h.layout.groups[1].size=500;}));}
  await h.focus(h.panelTab.group);
  assert.ok(h.calls.every(([id])=>id!=='vscode.setEditorLayout'),mode);
 }
});

test('saved legacy widths and bookmarks are retained but never replayed or updated', async () => {
  const state = new Map([['editorsColumn.width.v1', {pixels:220,share:.15,column:2,count:3}], ['editorsColumn.bookmark.v1', {pixels:700}], ['editorsColumn.exclusive.v1', true]]);
  const before = JSON.stringify([...state]);
  const h = host(undefined, true, false, state);
  h.groups[1].tabs = [h.panelTab];
  h.controller.refresh();
  for (const pixels of [220,240,320,400]) {
    h.layout = {orientation:0,groups:[{size:500},{size:pixels},{size:500}]};
    await h.tick(); await h.tick(); await h.focus(h.groups[0]); await h.focus(h.panelTab.group);
    assert.equal(h.layout.groups[1].size,pixels);
  }
  assert.equal(JSON.stringify([...h.stored]),before,'no width migration or data deletion');
  assert.ok(h.calls.every(([id])=>id!=='vscode.setEditorLayout'));
});
for (const scenario of ['startup','manual-sash','container','same-group-close','last-content-group-close','group-permutation','replacement','transient-topology','echo','background','dispose']) {
 test('native-owned sizing never writes a layout on '+scenario,async()=>{
  const h=host({pixels:220,share:.15,column:2,count:3},true);
  h.groups[1].tabs=[h.panelTab];h.controller.refresh();
  h.layout={orientation:0,groups:[{size:500},{size:400},{size:500}]};
  if(scenario==='manual-sash')h.layout.groups[1].size=320;
  if(scenario==='container')h.layout.groups[0].size=800;
  if(scenario==='same-group-close')h.groups[0].tabs=[];
  if(scenario==='last-content-group-close'){h.groups.pop();h.layout.groups.pop();}
  if(scenario==='group-permutation'){h.groups.reverse();h.groups.forEach((g,i)=>g.viewColumn=i+1);}
  if(scenario==='replacement')h.groups[0]={...h.groups[0]};
  if(scenario==='transient-topology'){h.groups.push({viewColumn:4,tabs:[]});await h.focus(h.panelTab.group);h.groups.pop();}
  if(scenario==='background')h.tab(h.groups[0],{type:'background'});
  if(scenario==='dispose')h.context.subscriptions.forEach(d=>d.dispose());
  const expected=JSON.stringify(h.layout);
  await h.event();await h.tick();await h.tick();await h.focus(h.groups[0]);await h.focus(h.panelTab.group);
  if(scenario==='echo')for(let n=0;n<5;n++)await h.focus(h.panelTab.group);
  assert.equal(JSON.stringify(h.layout),expected);
  assert.ok(h.calls.every(([id])=>id!=='vscode.setEditorLayout'));
 });
}
test('no width timer or rejected command survives activation',()=>{
 const h=host(undefined,true);
 for(const name of ['rememberEditorsWidth','restoreEditorsWidth','repairEditorsColumn'])assert.ok(!h.callbacks.has('bays.'+name));
 const source=fs.readFileSync(path.join(root,'src/platform/editorsColumn.ts'),'utf8');
 assert.doesNotMatch(source,/setInterval|autoRememberEditorsWidth/);
 assert.equal(h.statuses[0].command,'');
 assert.match(h.statuses[0].text,/test-running-version/);
});
test('native panel publication adopts exclusivity without a manual repair action',async()=>{
 const h=host();h.groups[1].tabs=[];h.controller.refresh();
 assert.equal(h.controller.diagnostics().enabled,false);
 h.groups[1].tabs=[h.panelTab];await h.event();
 assert.equal(h.controller.diagnostics().enabled,true);
 assert.ok(h.calls.every(([id])=>id!=='vscode.setEditorLayout'));
});
test('new-column initialization handles viewColumn publication after native tab events',async()=>{
 const h=host();h.groups[1].tabs=[];h.layout={orientation:0,groups:[{size:500},{size:500},{size:500}]};
 let published=false;Object.defineProperty(h.panel,'viewColumn',{get(){return published?h.panelTab.group.viewColumn:undefined;}});
 const initializing=h.controller.initializeNewColumn();await Promise.resolve();await Promise.resolve();
 h.groups[1].tabs=[h.panelTab];const tabEvent=h.event();await Promise.resolve();await Promise.resolve();
 published=true;h.showPanel();
 const completed=await Promise.race([initializing.then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),60))]);
 if(!completed){await h.event();await initializing;}
 await tabEvent;assert.equal(completed,true,'view-state publication must finish the pending initialization without another tab event');
 assert.equal(h.layout.groups[1].size,240);assert.equal(h.controller.diagnostics().enabled,true);
});

test('new-column initialization waits for its native panel tab rather than missing async creation',async()=>{
 const h=host();h.groups[1].tabs=[];h.layout={orientation:0,groups:[{size:500},{size:500},{size:500}]};
 const initializing=h.controller.initializeNewColumn();await Promise.resolve();await Promise.resolve();
 h.groups[1].tabs=[h.panelTab];await h.event();await initializing;
 assert.equal(h.layout.groups[1].size,240,'async native tab publication still receives one-time initial width');
});
test('pending new-column initialization cancels on panel disposal without a layout write',async()=>{
 const h=host();h.groups[1].tabs=[];
 const initializing=h.controller.initializeNewColumn();await Promise.resolve();await Promise.resolve();
 for(const fn of [...h.disposeEvents])fn();await initializing;
 assert.ok(h.calls.every(([id])=>id!=='vscode.setEditorLayout'));
});
test('new-column initialization requests240 once, only for its exact dedicated group',async()=>{
 const h=host();h.groups[1].tabs=[h.panelTab];h.layout={orientation:0,groups:[{size:500},{size:500},{size:500}]};
 await h.controller.initializeNewColumn();
 assert.equal(h.layout.groups[1].size,240);
 const count=h.calls.filter(([id])=>id==='vscode.setEditorLayout').length;
 h.layout.groups[1].size=400;await h.controller.revealPanel();await h.focus(h.groups[0]);await h.tick();
 assert.equal(h.layout.groups[1].size,400);
 assert.equal(h.calls.filter(([id])=>id==='vscode.setEditorLayout').length,count);
});
test('initial compact sizing refuses mixed panes and concurrent membership, topology or resize',async()=>{
 for(const scenario of ['mixed','tabs','topology','resize']){
  const h=host();if(scenario!=='mixed')h.groups[1].tabs=[h.panelTab];
  h.layout={orientation:0,groups:[{size:500},{size:500},{size:500}]};
  if(scenario!=='mixed')h.onGet(()=>{if(scenario==='tabs')h.tab(h.groups[0],{});if(scenario==='topology'){h.groups.reverse();h.groups.forEach((g,i)=>g.viewColumn=i+1);}if(scenario==='resize')queueMicrotask(()=>h.layout.groups[0].size=400);});
  await h.controller.initializeNewColumn();
  assert.ok(h.calls.every(([id])=>id!=='vscode.setEditorLayout'),scenario);
 }
});
test('Centre preserves current pre-focus width instead of legacy memory or220 target',async()=>{
 for(const width of [150,220,240,320,400,700]){
  const h=host({pixels:220,share:.15,column:2,count:3},true);
  h.layout={orientation:0,groups:[{size:500},{size:width},{size:900}]};
  const tabs=h.groups.map(g=>[...g.tabs]);
  await h.callbacks.get('bays.centreEditors')();
  assert.deepEqual(h.layout.groups.map(g=>g.size),[700,width,700]);
  assert.deepEqual(h.groups.map(g=>g.tabs),tabs);
  const count=h.calls.filter(([id])=>id==='vscode.setEditorLayout').length;
  await h.focus(h.groups[0]);await h.focus(h.groups[1]);await h.tick();
  assert.equal(h.layout.groups[1].size,width);
  assert.equal(h.calls.filter(([id])=>id==='vscode.setEditorLayout').length,count);
 }
});
test('visible-panel launcher is a strict no-op without a native reveal or sizing read', async () => {
  const h=host(undefined,true);h.onReveal(()=>assert.fail('visible panel must not be revealed'));
  await h.controller.revealPanel();assert.deepEqual(h.calls,[]);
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
  await h.callbacks.get('bays.centreEditors')();assert.equal(h.notices.length,1);
});

test('hidden panel disposal cancels pending reveal without a layout write or blocked queue', async () => {
  const h=host();h.panel.visible=false;h.onReveal(()=>h.disposeEvents.forEach(fn=>fn()));
  await h.controller.revealPanel();assert.ok(h.calls.every(([id])=>id!=='vscode.setEditorLayout'));
  assert.equal(h.viewEvents.size,0);assert.equal(h.disposeEvents.size,0);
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

test('Centre normalizes a nested grid into left-content / Editors / right-content',async()=>{
  const h=host(undefined,true);const tabs=h.groups.flatMap(g=>g.tabs);
  h.layout={orientation:1,groups:[{size:500,groups:[{size:250},{size:250}]},{size:500}]};
  h.onReveal(()=>{h.layout={orientation:0,groups:[{size:220},{size:1006},{size:220}]};});
  await h.callbacks.get('bays.centreEditors')();
  assert.equal(h.layout.orientation,0);
  assert.equal(h.layout.groups.length,3);
  assert.ok(h.layout.groups.every(g=>!g.groups));
  assert.deepEqual(new Set(h.groups.flatMap(g=>g.tabs)),new Set(tabs));
  assert.deepEqual(h.panelTab.group.tabs,[h.panelTab]);
  assert.ok(h.layout.groups[1].size<=240,'normalization uses a safe initial default');
});

test('Centre creates the missing content side from two groups',async()=>{
  const h=host(undefined,true);h.groups.pop();h.layout={orientation:0,groups:[{size:500},{size:500}]};
  h.onSet(value=>{if(value.groups.length===3)h.groups.push({viewColumn:3,tabs:[]});});
  await h.callbacks.get('bays.centreEditors')();
  assert.equal(h.groups.length,3);assert.equal(h.panel.viewColumn,2);
  assert.equal(h.layout.groups.length,3);
});

test('Centre refuses off-centre/nested/floating layouts and races without moving groups or tabs' , async () => {
  for (const change of ['offcentre', 'floating', 'tabrace', 'resize']) {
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

test('explicit repair separates pre-existing dirty Untitled and native-locks verified Editors group without close/reopen or pin edits', async () => {
  const h = host();
  assert.equal(h.calls.length, 0, 'passive activation must not touch live tabs');
  await h.controller.ensureExclusive();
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
  await h.controller.ensureExclusive();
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
  await h.controller.ensureExclusive();
  assert.ok(h.groups[1].tabs.includes(h.dirty));
  assert.ok(h.calls.every(([id]) => id === 'vscode.getEditorLayout'));
  assert.equal(h.notices.length, 1);
});

test('incoming relocation collapses native multiselection so it never carries the Editors panel along', async () => {
  const h = host();
  await h.controller.ensureExclusive();
  const incoming = h.tab(h.groups[1], { type: 'targeted-file' });
  h.activate(h.groups[1], incoming);
  h.groups[1].selected = [h.panelTab, incoming];
  await h.event();
  assert.deepEqual(h.groups[1].tabs, [h.panelTab]);
  assert.ok(h.groups[0].tabs.includes(incoming));
});

test('background foreign tabs auto-repair on the next deliberate column focus, never during passive output', async () => {
  const h=host();await h.controller.ensureExclusive();
  await h.focus(h.groups[2]);
  const incoming=h.tab(h.panelTab.group,{type:'background-target'});
  const calls=h.calls.length;await h.event();assert.equal(h.calls.length,calls,'passive output must not steal focus');
  await h.focus(h.panelTab.group);
  assert.deepEqual(h.panelTab.group.tabs,[h.panelTab],'focusing Editors must automatically clear deferred foreign tabs');
  assert.ok(h.groups[0].tabs.includes(incoming));
});

test('background foreign tabs remain passive until deliberate Editors focus',async()=>{
 const h=host();await h.controller.ensureExclusive();await h.focus(h.groups[2]);
 const incoming=h.tab(h.panelTab.group,{type:'background-webview'}),start=h.calls.length;
 await h.event();assert.equal(h.calls.length,start);
 await h.focus(h.panelTab.group);assert.ok(h.groups[0].tabs.includes(incoming));assert.equal(h.notices.length,0);
});
test('undismissed failure notification never blocks the next Centre action',async()=>{
 const h=host();h.onWarning(()=>new Promise(()=>{}));h.layout.orientation=2;
 await h.callbacks.get('bays.centreEditors')();
 h.layout={orientation:0,groups:[{size:500},{size:400},{size:900}]};
 assert.equal(await Promise.race([h.callbacks.get('bays.centreEditors')().then(()=>true),new Promise(r=>setTimeout(()=>r(false),100))]),true);
 assert.equal(h.layout.groups[1].size,400);
});
test('passive attach and disposal never focus, move, resize, close or reload',()=>{
 const h=host();h.controller.refresh();h.context.subscriptions.forEach(d=>d.dispose());assert.equal(h.calls.length,0);
});
