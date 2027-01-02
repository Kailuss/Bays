const vscode=require('vscode');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let n=0;n<180;n++){if(await fn())return;await wait(100);}throw Error('Timed out: '+label);}
exports.run=async()=>{
 assert.equal(process.env.BAYS_LOCAL_TEST,'1');
 const root=process.env.BAYS_NATIVE_RUNNER_ROOT;assert.ok(root && path.isAbsolute(root) && fs.existsSync(path.join(root,'extensions','Lovervoid.bays','native-runner.js')));
 const marker=path.join(root,'before-reload.json');
 const ext=vscode.extensions.getExtension('Lovervoid.bays');const api=await ext.activate();
 const {chromium}=require('playwright-core');const browser=await chromium.connectOverCDP('http://127.0.0.1:9537');
 const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
 const command=(id,...args)=>vscode.commands.executeCommand(id,...args);
 const rects=()=>page.locator('.editor-group-container').evaluateAll(ns=>ns.map(n=>{const r=n.getBoundingClientRect();return{x:r.x,width:r.width};}).sort((a,b)=>a.x-b.x));
 const panelGroup=()=>vscode.window.tabGroups.all.find(g=>g.tabs.some(t=>t.label==='Editors'));
 await page.setViewportSize({width:1800,height:1000});
 if(!fs.existsSync(marker)){
  await vscode.workspace.getConfiguration('window').update('dialogStyle','custom',vscode.ConfigurationTarget.Global);
  await vscode.workspace.getConfiguration('workbench.editor').update('doubleClickTabToToggleEditorGroupSizes','off',vscode.ConfigurationTarget.Global);
  const uri=vscode.Uri.file(path.join(root,'workspace','reload-left.txt'));fs.writeFileSync(uri.fsPath,'original\n');
  const doc=await vscode.workspace.openTextDocument(uri);await vscode.window.showTextDocument(doc,{preview:false});
  const edit=new vscode.WorkspaceEdit();edit.insert(uri,new vscode.Position(0,0),'UNSAVED RELOAD SENTINEL\n');await vscode.workspace.applyEdit(edit);
  await command('bays.openEditorsPanel');
  await command('workbench.action.focusSecondEditorGroup');
  const previous=[...vscode.window.tabGroups.all];
  await command('workbench.action.newGroupRight');
  await until(()=>vscode.window.tabGroups.all.length===3,'third native group');
  const created=vscode.window.tabGroups.all.find(g=>!previous.includes(g));assert.ok(created);
  const right=vscode.Uri.file(path.join(root,'workspace','reload-right.txt'));fs.writeFileSync(right.fsPath,'right');
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(right),{viewColumn:created.viewColumn,preview:false});
  const terminal=vscode.window.createTerminal({name:'Confirmed reload terminal fixture',location:{viewColumn:created.viewColumn}});
  const terminalPid=await terminal.processId;assert.ok(terminalPid);
  assert.equal(panelGroup().viewColumn,2,'Editors remains in middle');
  await until(()=>vscode.window.tabGroups.all.length===3,'three native groups before reload');
  await command('bays.repairEditorsColumn');
  await command('vscode.setEditorLayout',{orientation:0,groups:[{size:.35},{size:.02},{size:.63}]});
  await command('bays.rememberEditorsWidth');await wait(1500);
  const bookmarkGeometry=await rects();
  const resizeTrace=[{stage:'before',rects:await rects(),layout:await command('vscode.getEditorLayout'),diagnostics:api.columnController.diagnostics()}];
  await command('vscode.setEditorLayout',{orientation:0,groups:[{size:350},{size:400},{size:450}]});
  resizeTrace.push({stage:'after-set',rects:await rects(),layout:await command('vscode.getEditorLayout'),diagnostics:api.columnController.diagnostics()});
  await wait(1800);
  await until(async()=>{const boxes=await rects(),total=boxes.reduce((n,b)=>n+b.width,0);return Math.abs(boxes[1].width-400)<=2 && Math.abs(api.columnController.diagnostics().width.share-400/total)<.001;},'actual and automatically persisted 400px setup');
  assert.ok(api.columnController.diagnostics().width.share>.2,'latest automatic intent differs from explicit bookmark before reload: '+JSON.stringify({resizeTrace,diagnostics:api.columnController.diagnostics(),rects:await rects()}));
  const protectedGroup=vscode.window.tabGroups.all.find(g=>g.tabs.some(t=>t.input.uri?.toString()===uri.toString()));
  const originalSticky=protectedGroup.tabs.find(t=>t.input.uri?.toString()===uri.toString()).isPinned;
  await command('bays.toggleGroupLock',protectedGroup.viewColumn);await wait(350);
  assert.ok(protectedGroup.tabs.every(t=>t.isPinned),'native close protection armed before reload');
  assert.ok(doc.isDirty,'fixture must still be dirty before native reload');
  const settled=await rects(),settledTotal=settled.reduce((n,b)=>n+b.width,0);
  assert.ok(Math.abs(api.columnController.diagnostics().width.share-settled[1].width/settledTotal)<.001,'pre-reload latest intent must match actual pane geometry');
  fs.writeFileSync(marker,JSON.stringify({version:ext.packageJSON.version,uri:uri.toString(),geometry:await rects(),text:doc.getText(),originalSticky,terminalPid,bookmarkGeometry,diagnostics:api.columnController.diagnostics()}));
  const reloading=command('bays.reloadWindow');
  await page.getByRole('button',{name:'Reload Window',exact:true}).click();
  try { await reloading; }
  catch(error) { if(error?.message !== 'Canceled')throw error; }
  await new Promise(()=>{}); // New extension host resumes the second phase.
 }else{
  const before=JSON.parse(fs.readFileSync(marker,'utf8'));
  await until(()=>!!panelGroup(),'serialized Editors panel');
  await command('workbench.action.focusSecondEditorGroup');
  await until(()=>api.columnController.diagnostics().sourceColumn===2,'lazy native serializer attaches panel');
  await wait(1700);
  const reloadTrace=[{stage:'resumed',rects:await rects(),diagnostics:api.columnController.diagnostics()}];
  const traceFile=path.join(root,'reload-trace.json');fs.writeFileSync(traceFile,JSON.stringify({before,trace:reloadTrace},null,2));
  const diagnostics={controller:api.columnController.diagnostics(),status:await page.locator('.statusbar-item').allTextContents(),exclusive:api.savedGroups.context.workspaceState.get('editorsColumn.exclusive.v1'),width:api.savedGroups.context.workspaceState.get('editorsColumn.width.v1'),groups:vscode.window.tabGroups.all.map(g=>({column:g.viewColumn,tabs:g.tabs.map(t=>t.label)}))};
  assert.ok(await page.locator('.statusbar-item').filter({hasText:'exclusive'}).count(),'prior Repair consent resumed without Repair: '+JSON.stringify(diagnostics));
  const doc=await vscode.workspace.openTextDocument(vscode.Uri.parse(before.uri));
  assert.ok(doc.isDirty);assert.match(doc.getText(),/UNSAVED RELOAD SENTINEL/);
  const restoredTerminals=await Promise.all(vscode.window.terminals.map(async terminal=>({name:terminal.name,pid:await terminal.processId})));
  fs.writeFileSync(path.join(root,'terminal-reload-observation.json'),JSON.stringify({expectedPid:before.terminalPid,restoredTerminals},null,2));
  let terminal;
  await until(async()=>{
   const candidates=await Promise.all(vscode.window.terminals.map(async item=>({terminal:item,pid:await item.processId})));
   const matching=candidates.filter(item=>item.pid===before.terminalPid);
   terminal=matching.length===1?matching[0].terminal:undefined;
   return !!terminal;
  },'existing fixture terminal process restored');
  assert.equal(await terminal.processId,before.terminalPid,'confirmed reload keeps same terminal process, not a recreated shell');
  const protectedGroup=vscode.window.tabGroups.all.find(g=>g.tabs.some(t=>t.input.uri?.toString()===before.uri));
  const protectedTab=protectedGroup.tabs.find(t=>t.input.uri?.toString()===before.uri);
  assert.equal(protectedTab.isPinned,true,'sticky protection survives native reload');
  await command('bays.toggleGroupLock',protectedGroup.viewColumn);await wait(200);
  reloadTrace.push({stage:'after-unlock',rects:await rects(),diagnostics:api.columnController.diagnostics()});fs.writeFileSync(traceFile,JSON.stringify({before,trace:reloadTrace},null,2));
  assert.equal(protectedTab.isPinned,before.originalSticky,'unlock after reload restores original sticky flag');
  for(const id of ['workbench.action.focusFirstEditorGroup','workbench.action.focusSecondEditorGroup','workbench.action.focusThirdEditorGroup','workbench.action.focusSecondEditorGroup']){
   await command(id);await wait(500);const now=await rects();
   reloadTrace.push({stage:id,rects:now,diagnostics:api.columnController.diagnostics()});fs.writeFileSync(traceFile,JSON.stringify({before,trace:reloadTrace},null,2));
   now.forEach((r,i)=>{assert.ok(Math.abs(r.width-before.geometry[i].width)<=3,`reload width ${i}: ${JSON.stringify({before:before.geometry,now})}`);assert.ok(Math.abs(r.x-before.geometry[i].x)<=3,`reload position ${i}`);});
  }
  await page.locator('.activitybar a.action-label[aria-label^="Open Movable Editors"]').click();
  await page.getByRole('region',{name:'Welcome',exact:true}).getByRole('button',{name:'Restore Editors Width',exact:true}).click();await wait(600);
  const bookmarked=await rects();bookmarked.forEach((r,i)=>assert.ok(Math.abs(r.width-before.bookmarkGeometry[i].width)<=3,'explicit bookmark survives reload independently of latest: '+JSON.stringify({before:before.bookmarkGeometry,bookmarked})));
  await command('workbench.action.focusFirstEditorGroup');await wait(400);await command('workbench.action.focusSecondEditorGroup');await wait(400);
  assert.ok(Math.abs((await rects())[1].width-before.bookmarkGeometry[1].width)<=3,'focus cannot undo post-reload explicit bookmark');
  const targeted=await vscode.workspace.openTextDocument(vscode.Uri.parse('untitled:after-reload-targeted.txt'));
  await vscode.window.showTextDocument(targeted,{viewColumn:panelGroup().viewColumn,preview:false});
  await until(()=>panelGroup().tabs.length===1,'targeted routing resumes without Repair after reload');
  const result={passed:true,version:ext.packageJSON.version,runtimeInput:process.env.BAYS_EXTENSION_PATH||path.resolve(__dirname,'..'),profile:root,nativeReload:true,terminalProcessPreserved:true,terminalPid:before.terminalPid,explicitBookmarkSurvivesReload:true,explicitRestoreButtonAfterReload:true,automaticWidthResume:true,widthAndPositionPreserved:true,automaticRoutingResume:true,dirtyContentsPreserved:true,before:before.geometry,after:await rects()};
  fs.writeFileSync(path.join(__dirname,'reload-native-runtime.json'),JSON.stringify(result,null,2));
  await page.screenshot({path:path.join(__dirname,'reload-native.png')});
  await browser.close();
 }
};
