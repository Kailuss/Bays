const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const vm=require('node:vm');
const esbuild=require('esbuild');

function contentFixture() {
  const calls=[];
  class TabInputWebview { constructor(viewType){this.viewType=viewType;} }
  const groups=[{viewColumn:1,tabs:[{input:new TabInputWebview('mainThreadWebview-bays.editorsPanel')}]},{viewColumn:2,tabs:[{input:{},isDirty:true}]}];
  const vscode={TabInputWebview,ViewColumn:{Beside:-2},window:{tabGroups:{all:groups},createTerminal:options=>{calls.push(['terminal',options]);return{show:()=>calls.push(['show-terminal'])};},showTextDocument:async(doc,options)=>calls.push(['file',options])},workspace:{openTextDocument:async()=>({})}};
  const built=esbuild.buildSync({entryPoints:[path.join(__dirname,'../src/platform/editorContent.ts')],bundle:true,platform:'node',format:'cjs',external:['vscode'],write:false});
  const module={exports:{}};
  vm.runInNewContext(built.outputFiles[0].text,{module,exports:module.exports,require:id=>{assert.equal(id,'vscode');return vscode;}});
  return {calls,groups,create:module.exports.createEditorContent};
}

test('new editor terminal targets content, never the dedicated Editors group',async()=>{
  const h=contentFixture();await h.create('terminal');
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls)),[['terminal',{location:{viewColumn:2}}],['show-terminal']]);
  assert.equal(h.groups[1].tabs[0].isDirty,true);
});

function fixture(stored=new Map(),isHermes) {
  const calls=[],inputs=[],picks=[];
  const context={workspaceState:{get:(key,fallback)=>stored.get(key)??fallback,update:async(key,value)=>stored.set(key,structuredClone(value))}};
  const vscode={window:{showInputBox:async()=>inputs.shift(),showQuickPick:async()=>picks.shift()},commands:{executeCommand:async(...args)=>calls.push(args)}};
  const built=esbuild.buildSync({entryPoints:[path.join(__dirname,'../src/services/ui/VisualGroupService.ts')],bundle:true,platform:'node',format:'cjs',external:['vscode'],write:false});
  const module={exports:{}};
  vm.runInNewContext(built.outputFiles[0].text,{module,exports:module.exports,require:id=>{assert.equal(id,'vscode');return vscode;}});
  const service=new module.exports.VisualGroupService(context,()=>calls.push(['refresh']),isHermes);
  return {service,stored,calls,inputs,picks};
}
function bay(id,type='file',viewType='') {
  return {metadata:{id,bayType:type,viewType,tabInstance:type==='file'?undefined:id,uri:type==='file'?{toString:()=>`file:///${id}`} : undefined},state:{groupId:1,isActive:true}};
}
function rows(...bays) {return [{bays:bays.map(b=>({id:b.metadata.id,label:b.metadata.id,groupId:b.state.groupId,active:true,variants:[]}))}];}

test('new untitled file targets content without overwriting existing documents',async()=>{
  const h=contentFixture();await h.create('file');
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls)),[['file',{viewColumn:2,preview:false}]]);
  assert.equal(h.groups[1].tabs[0].isDirty,true);
});

test('visual section order persists without changing native panes',async()=>{
  const h=fixture();await h.service.move(-3,-1,'before');
  assert.deepEqual(Array.from(h.service.groups(),g=>g.id),[-3,-1,-2]);
  assert.deepEqual(Array.from(fixture(h.stored).service.groups(),g=>g.id),[-3,-1,-2]);
  assert.ok(h.calls.every(([id])=>id==='refresh'));
});

test('list-only creation preserves three default categories and never dispatches native commands',async()=>{
  const h=fixture();h.inputs.push('Research');await h.service.create();
  assert.deepEqual(Array.from(h.service.groups(),g=>g.label),['Workspace','Claude','Hermes','Research']);
  assert.ok(h.calls.every(([id])=>id==='refresh'));
  const again=fixture(h.stored);assert.deepEqual(Array.from(again.service.groups(),g=>g.label),['Workspace','Claude','Hermes','Research']);
});

test('visual membership does not mutate native row identity or real pane membership',async()=>{
  const h=fixture(),file=bay('notes'),chat=bay('chat','webview','mainThreadWebview-claudeVSCodePanel'),terminal=bay('terminal','terminal');
  const native=rows(file,chat,terminal),before=JSON.stringify(native);
  await h.service.assign(terminal,-3);
  const projected=h.service.project(native,[file,chat,terminal],1);
  assert.equal(JSON.stringify(native),before);
  assert.deepEqual(Array.from(projected,s=>[s.header.label,Array.from(s.bays,b=>b.id)]),[['Workspace',['notes']],['Claude',['chat']],['Hermes',['terminal']]]);
  assert.equal(projected[2].bays[0].groupId,1);
  assert.equal(projected[2].bays[0].listGroupId,-3);
  terminal.state.groupId=2;native[0].bays[2].groupId=2;
  assert.equal(h.service.project(native,[file,chat,terminal],2)[2].bays[0].groupId,2);
  assert.ok(h.calls.every(([id])=>id==='refresh'));
});

test('visual lock freezes existing membership, diverts new files visibly and survives reconstruction',async()=>{
  const h=fixture(),old=bay('old'),incoming=bay('incoming');
  h.service.project(rows(old),[old],1);
  await h.service.toggleLock(-1);
  const projected=h.service.project(rows(old,incoming),[old,incoming],1);
  assert.equal(projected[0].header.locked,true);
  assert.deepEqual(Array.from(projected[0].bays,b=>b.id),['old']);
  assert.equal(projected.flatMap(s=>s.bays).length,2);
  assert.equal(await h.service.assign(incoming,-1),false,'explicit classification cannot silently bypass lock');
  const again=fixture(h.stored);
  assert.deepEqual(Array.from(again.service.project(rows(old,incoming),[old,incoming],1)[0].bays,b=>b.id),['old']);
  await again.service.toggleLock(-1);
  assert.equal(await again.service.assign(incoming,-1),true);
  assert.equal(again.service.project(rows(old,incoming),[old,incoming],1)[0].bays.length,2);
  assert.ok(h.calls.every(([id])=>id==='refresh'),'no native commands');
});

test('visual incoming lock never marks an outgoing drag as native close/move protected',()=>{
  const fs=require('node:fs');
  const source=fs.readFileSync(path.join(__dirname,'../src/webview/dragdrop.ts'),'utf8');
  const expression=source.match(/\n  lockedSource\s*=\s*([^;]+);/)[1];
  const locked=vm.runInNewContext('(srcHeader)=>'+expression);
  assert.equal(locked({dataset:{locked:'true',visual:'true'}}),false);
  assert.equal(locked({dataset:{locked:'true',visual:'false'}}),true);
  assert.equal(locked({dataset:{locked:'false',visual:'false'}}),false);
});

test('all locked sections keep new rows in a visible overflow without native commands',async()=>{
  const h=fixture(),old=bay('old'),incoming=bay('new');h.service.project(rows(old),[old],1);
  for(const id of [-1,-2,-3])await h.service.toggleLock(id);
  const projected=h.service.project(rows(old,incoming),[old,incoming],1);
  assert.deepEqual(Array.from(projected[0].bays,b=>b.id),['old']);
  assert.equal(projected.at(-1).header.label,'New files (overflow)');
  assert.deepEqual(Array.from(projected.at(-1).bays,b=>b.id),['new']);
  assert.equal(projected.flatMap(s=>s.bays).length,2);
  assert.ok(h.calls.every(([id])=>id==='refresh'));
});

test('locked existing assignment is idempotent; explicit outgoing moves release frozen admission',async()=>{
  const h=fixture(),old=bay('old');h.service.project(rows(old),[old],1);await h.service.toggleLock(-1);
  assert.equal(await h.service.assign(old,-1),true);
  assert.equal(h.service.project(rows(old),[old],1)[0].bays.length,1);
  assert.equal(await h.service.assign(old,-3),true);
  assert.equal(h.service.project(rows(old),[old],1)[2].bays.length,1);
  assert.equal(await h.service.assign(old,-1),false);
});

test('visual freeze retains live opaque members when automatic classification changes, never guesses them after reload',async()=>{
  let linked=false;const h=fixture(new Map(),()=>linked),terminal=bay('opaque','terminal');
  h.service.project(rows(terminal),[terminal],1);await h.service.toggleLock(-1);linked=true;
  assert.equal(h.service.project(rows(terminal),[terminal],1)[0].bays.length,1);
  const again=fixture(h.stored,()=>linked);
  assert.equal(again.service.project(rows(terminal),[terminal],1)[2].bays.length,1);
});

test('explicit Hermes classification follows linked identity across mixed native panes',()=>{
  const terminal=bay('bound-terminal','terminal');terminal.state.groupId=3;
  const h=fixture(new Map(),item=>item===terminal);
  const projected=h.service.project(rows(terminal),[terminal],3);
  assert.equal(projected[2].bays[0].id,'bound-terminal');
  assert.equal(projected[2].bays[0].groupId,3);
});

test('list header rename and colour persist without native operations',async()=>{
  const h=fixture();h.inputs.push('Agents');await h.service.rename(-3);
  h.picks.push('teal');await h.service.color(-3);
  const again=fixture(h.stored),group=again.service.groups().find(item=>item.id===-3);
  assert.equal(group.label,'Agents');assert.equal(group.color,'teal');
  const copy=again.service.groups();copy[0].label='outside mutation';
  assert.equal(again.service.groups()[0].label,'Workspace');
  assert.ok(h.calls.every(([id])=>id==='refresh'));
});

test('cancel, duplicate names and unknown targets cannot create native panes or corrupt membership',async()=>{
  const h=fixture();await h.service.create();h.inputs.push('Hermes');await h.service.create();
  assert.equal(h.service.groups().length,3);
  assert.equal(await h.service.assign(bay('x'),-99),false);
  assert.equal(h.stored.size,0);
});

test('file assignments persist while ambiguous opaque session identities are not guessed after reload',async()=>{
  const h=fixture(),file=bay('notes'),terminal=bay('terminal','terminal');
  await h.service.assign(file,-3);await h.service.assign(terminal,-3);
  const again=fixture(h.stored),projected=again.service.project(rows(file,terminal),[file,terminal],1);
  assert.deepEqual(Array.from(projected[2].bays,b=>b.id),['notes']);
  assert.deepEqual(Array.from(projected[0].bays,b=>b.id),['terminal']);
});
