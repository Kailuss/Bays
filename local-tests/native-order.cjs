const vscode=require('vscode'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let n=0;n<160;n++){if(await fn())return;await wait(100);}throw Error('Timed out: '+label);}
exports.run=async()=>{
 const ext=vscode.extensions.getExtension('Lovervoid.bays'),api=await ext.activate();
 const browser=await require('playwright-core').chromium.connectOverCDP('http://127.0.0.1:9537');
 const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
 const command=(id,...args)=>vscode.commands.executeCommand(id,...args);
 const output=path.join(__dirname,'native-order-runtime.json'),result={checks:[]};
 const passed=name=>{result.checks.push(name);fs.writeFileSync(output,JSON.stringify(result,null,2));};
 let terminal,opaque;
 try{
  await page.setViewportSize({width:1800,height:1000});
  await vscode.workspace.getConfiguration('bays').update('showFilePath',false,vscode.ConfigurationTarget.Global);
  const docs=[];
  for(const name of ['a.md','b.md','c.md']){const d=await vscode.workspace.openTextDocument(vscode.Uri.parse('untitled:'+name));docs.push(d);await vscode.window.showTextDocument(d,{preview:false});}
  const left=vscode.window.tabGroups.activeTabGroup;
  await command('moveActiveEditor',{to:'position',by:'tab',value:1});await wait(500);
  assert.deepEqual(api.rows().map(r=>r.label),left.tabs.map(t=>t.label));
  const before=api.rows();await api.dragDropService.reorderWithinGroup(before[2].id,before[0].id,'before');await wait(400);
  assert.equal(left.tabs[0].label,before[2].label);
  api.stateService.reorderOnPin(api.rows().at(-1).id);assert.deepEqual(api.rows().map(r=>r.label),left.tabs.map(t=>t.label));passed('native-and-vertical-file-order-no-pin-first');
  await command('vscode.diff',docs[0].uri,docs[1].uri,'Test diff',{preview:false});await vscode.window.showTextDocument(docs[2],{preview:false});await wait(500);
  assert.equal(api.rows().length,left.tabs.length);assert.deepEqual(api.rows().map(r=>r.label),left.tabs.map(t=>t.label));passed('diff-native-slot-not-clustered');
  const panel=await command('bays.openEditorsPanel');await wait(600);
  assert.ok(!api.rows().some(r=>r.label==='Editors'));
  let frame;await until(async()=>{for(const f of page.frames())if(await f.getByRole('button',{name:'Centre Editors',exact:true}).isVisible().catch(()=>false)){frame=f;return true;}return false;},'movable rendered rows');
  await until(async()=>await frame.locator('.bay-name',{hasText:/^a\.md$/}).count()===1,'file row');
  await frame.locator('.bay-name',{hasText:/^a\.md$/}).click();await until(()=>left.activeTab?.label==='a.md','row selects native tab');
  assert.equal(vscode.window.tabGroups.activeTabGroup,left);
  assert.equal(vscode.window.tabGroups.all.find(g=>g.viewColumn===panel.viewColumn).tabs.length,1);
  assert.equal(await frame.locator('.bay-path').count(),0,'filename-only existing setting respected');
  const active=left.activeTab;api.provider.refresh();await wait(300);assert.equal(left.activeTab,active);passed('self-excluded-row-routing-filename-only-refresh-no-focus-change');
  terminal=vscode.window.createTerminal({name:'Order terminal fixture',shellPath:'/bin/bash',shellArgs:['--noprofile','--norc'],location:{viewColumn:1,preserveFocus:true}});const pid=await terminal.processId;
  await until(()=>api.rows().some(r=>r.label===terminal.name),'terminal row');
  let t=api.rows().find(r=>r.label===terminal.name),first=api.rows().find(r=>r.groupId===1);
  await api.dragDropService.reorderWithinGroup(t.id,first.id,'before');await wait(400);assert.equal(left.tabs[0].label,terminal.name);
  await command('moveActiveEditor',{to:'last',by:'tab'});await wait(400);assert.equal(api.rows().filter(r=>r.groupId===1).at(-1).label,terminal.name);passed('live-terminal-reorder-both-directions');
  await command('workbench.action.focusSecondEditorGroup');await command('workbench.action.newGroupRight');
  opaque=vscode.window.createWebviewPanel('bays.orderFixture','Opaque order fixture',3,{});
  await vscode.window.showTextDocument(docs[0],{viewColumn:3,preview:false});await wait(400);
  const opaqueRow=api.rows().find(r=>r.label===opaque.title),fileRow=api.rows().find(r=>r.groupId===3&&r.label==='a.md');
  await api.dragDropService.reorderWithinGroup(opaqueRow.id,fileRow.id,'after');await wait(400);assert.equal(vscode.window.tabGroups.all.find(g=>g.viewColumn===3).tabs.at(-1).label,opaque.title);
  await command('moveActiveEditor',{to:'first',by:'tab'});await wait(400);assert.equal(api.rows().filter(r=>r.groupId===3)[0].label,opaque.title);passed('opaque-reorder-both-directions');
  t=api.rows().find(r=>r.label===terminal.name);await api.dragDropService.moveBetweenGroups(t.id,3,api.rows().find(r=>r.label===opaque.title).id,'before');await wait(500);
  assert.equal(vscode.window.tabGroups.all.find(g=>g.viewColumn===3).tabs[0].label,terminal.name);assert.equal(await terminal.processId,pid);passed('cross-group-before-position-keeps-terminal-process');
  const source=frame.locator('.bay-block').filter({has:frame.locator('.bay-name',{hasText:/^a\.md$/})}).first();
  const target=frame.locator('.bay-block').filter({has:frame.locator('.bay-name',{hasText:/^b\.md$/})}).first();
  const sb=await source.boundingBox(),tb=await target.boundingBox();assert.ok(sb&&tb);
  await page.mouse.move(sb.x+sb.width/2,sb.y+sb.height/2);await page.mouse.down();await page.mouse.move(tb.x+tb.width/2,tb.y+3,{steps:20});await wait(200);await page.mouse.up();
  await until(()=>left.tabs[0].label==='a.md','real pointer drag updates native tab');
  await until(async()=>JSON.stringify(await frame.locator('#bays .bay').evaluateAll(rows=>rows.map(r=>r.dataset.bayId)))===JSON.stringify(api.rows().map(r=>r.id)),'DOM converges to native-backed order');passed('real-pointer-drag-and-rendered-order');
  result.passed=true;
 }finally{if(terminal)terminal.dispose();if(opaque)opaque.dispose();fs.writeFileSync(output,JSON.stringify(result,null,2));await browser.close();}
};
