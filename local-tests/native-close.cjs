const vscode=require('vscode'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
exports.run=async(vscode=require('vscode'))=>{
 assert.equal(process.env.BAYS_LOCAL_TEST,'1');
 const ext=vscode.extensions.getExtension('Lovervoid.bays');const api=await ext.activate();
 const {chromium}=require('playwright-core');const browser=await chromium.connectOverCDP('http://127.0.0.1:9537');
 const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));

 const root=process.env.BAYS_NATIVE_RUNNER_ROOT,docs=[];
 for(const name of ['guard-a.txt','guard-b.txt']){const file=path.join(root,'workspace',name);fs.writeFileSync(file,name);const doc=await vscode.workspace.openTextDocument(vscode.Uri.file(file));docs.push(doc);await vscode.window.showTextDocument(doc,{preview:false});}
 await vscode.commands.executeCommand('workbench.action.pinEditor');
 const source=vscode.window.tabGroups.activeTabGroup;
 const edit=new vscode.WorkspaceEdit();edit.insert(docs[1].uri,new vscode.Position(0,0),'DIRTY GUARD\n');await vscode.workspace.applyEdit(edit);
 const opaque=vscode.window.createWebviewPanel('bays.guardFixture','Guard opaque',source.viewColumn,{});
 const terminal=vscode.window.createTerminal({name:'Guard terminal',shellPath:'/bin/bash',shellArgs:['--noprofile','--norc'],location:{viewColumn:source.viewColumn,preserveFocus:true}});
 terminal.show(false);
 const terminalPid=await Promise.race([terminal.processId,wait(10000).then(()=>{throw Error('test terminal did not start');})]);
 await wait(300);
 const original=source.tabs.map(tab=>({tab,pinned:tab.isPinned}));
 await vscode.commands.executeCommand('bays.openEditorsPanel');

 await vscode.commands.executeCommand('vscode.setEditorLayout',{orientation:0,groups:[{size:.65},{size:.35}]});await wait(250);
 try{
  await vscode.commands.executeCommand('bays.toggleGroupLock',source.viewColumn);
  assert.equal(api.stateService.getGroup(source.viewColumn).isLocked,true);
  assert.ok(source.tabs.every(t=>t.isPinned),'Lock must apply real sticky protection to every live tab');
  const target=source.tabs.find(t=>t.input.uri?.toString()===docs[0].uri.toString());
  await vscode.commands.executeCommand('workbench.action.focusFirstEditorGroup');
  await vscode.commands.executeCommand('workbench.action.openEditorAtIndex',source.tabs.indexOf(target));
  await page.keyboard.press('Meta+w');await wait(250);assert.ok(source.tabs.includes(target),'native keyboard close must be blocked');
  await page.locator('.editor-group-container .tab').filter({hasText:'guard-a.txt'}).first().click({button:'middle'});
  await wait(250);assert.ok(source.tabs.includes(target),'native mouse close must be blocked');
  await vscode.commands.executeCommand('bays.toggleGroupLock',source.viewColumn);await wait(200);
  assert.equal(api.stateService.getGroup(source.viewColumn).isLocked,false);
  for(const item of original){assert.ok(source.tabs.includes(item.tab));assert.equal(item.tab.isPinned,item.pinned,'Unlock restores exact original sticky state');}
  assert.ok(docs[1].isDirty);assert.match(docs[1].getText(),/DIRTY GUARD/);
  assert.equal(await terminal.processId,terminalPid,'no terminal process replacement');
  fs.writeFileSync(path.join(__dirname,'native-close-runtime.json'),JSON.stringify({passed:true,version:ext.packageJSON.version,keyboard:true,mouse:true,originalStickyRestored:true,dirtyPreserved:true},null,2));
 }finally{terminal.dispose();opaque.dispose();await browser.close();}
};
