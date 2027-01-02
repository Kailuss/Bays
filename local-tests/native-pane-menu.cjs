const vscode=require('vscode'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let n=0;n<150;n++){if(await fn())return;await wait(100);}throw Error('Timed out: '+label);}
exports.run=async()=>{
 const extension=vscode.extensions.getExtension('Lovervoid.bays')??vscode.extensions.getExtension('local.bays-local-enhancements'),api=await extension.activate(),prefix=extension.id==='local.bays-local-enhancements'?'baysLocal.':'bays.';
 const browser=await require('playwright-core').chromium.connectOverCDP('http://127.0.0.1:9537'),page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
 const command=(id,...args)=>vscode.commands.executeCommand(id,...args);
 const uri=vscode.Uri.file(path.join(process.env.BAYS_NATIVE_RUNNER_ROOT,'workspace','native-lock.txt'));fs.writeFileSync(uri.fsPath,'native original');
 const doc=await vscode.workspace.openTextDocument(uri);await vscode.window.showTextDocument(doc,{preview:false});
 const edit=new vscode.WorkspaceEdit();edit.insert(uri,new vscode.Position(0,0),'NATIVE DIRTY SENTINEL\n');await vscode.workspace.applyEdit(edit);
 await vscode.workspace.getConfiguration('workbench.editor').update('preventPinnedEditorClose','keyboardAndMouse',vscode.ConfigurationTarget.Global);
 if(extension.id==='Lovervoid.bays')await vscode.workspace.getConfiguration('bays').update('nativeGroupProtection',true,vscode.ConfigurationTarget.Global);
 const target=vscode.window.tabGroups.activeTabGroup,original=target.activeTab;
 const terminal=vscode.window.createTerminal({name:'Native menu terminal',location:{viewColumn:1}}),pid=await terminal.processId;
 await command(prefix+'openEditorsPanel');
 const other=vscode.window.createWebviewPanel('nativeLockFixture','Native routing content',3,{});other.webview.html='<html>Disposable native routing target</html>';
 let frame;await until(async()=>{for(const f of page.frames())if(await f.locator('.bay-name').filter({hasText:/^native-lock.txt$/}).count().catch(()=>0)){frame=f;return true;}return false;},'native row rendered');
 await frame.evaluate(()=>{window.__lastNativeResize=performance.now();window.addEventListener('resize',()=>{window.__lastNativeResize=performance.now();});});
 const menu=async(label)=>{
  // Menu dismissal during native split initialization is expected; exercise routing after it settles.
  await command('workbench.action.focusSecondEditorGroup');
  await api.columnController.whenIdle();
  await until(()=>frame.evaluate(()=>performance.now()-window.__lastNativeResize>400),'native split resize settled before context menu');
  await frame.locator('.bay-name').filter({hasText:/^native-lock.txt$/}).click({button:'right'});
  await frame.locator('.bays-menu-item-label').filter({hasText:/^Native pane controls$/}).hover();
  const item=frame.locator('.bays-menu-item-label').filter({hasText:label});await item.waitFor({state:'visible'});await item.click();
 };
 const originalFlags=new Map(target.tabs.map(t=>[t,t.isPinned]));
 await menu(/^Lock Native Pane \(routing \+ close protection\)$/);
 await until(()=>api.stateService.getGroups().some(g=>g.nativeGroup===target&&g.isLocked),'native locked state');
 await command('workbench.action.focusFirstEditorGroup');assert.equal(vscode.window.tabGroups.activeTabGroup,target);
 const incoming=vscode.Uri.file(path.join(process.env.BAYS_NATIVE_RUNNER_ROOT,'workspace','ordinary-routing.txt'));fs.writeFileSync(incoming.fsPath,'ordinary');
 await command('vscode.open',incoming,{preview:false});
 await until(()=>vscode.window.tabGroups.all.some(g=>g.tabs.some(t=>t.input instanceof vscode.TabInputText&&t.input.uri.toString()===incoming.toString())),'ordinary open');
 assert.ok(!target.tabs.some(t=>t.input instanceof vscode.TabInputText&&t.input.uri.toString()===incoming.toString()),'ordinary open routes away from natively locked pane');
 const explicit=vscode.Uri.file(path.join(process.env.BAYS_NATIVE_RUNNER_ROOT,'workspace','explicit-routing.txt'));fs.writeFileSync(explicit.fsPath,'explicit');
 await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(explicit),{viewColumn:target.viewColumn,preview:false});
 await until(()=>target.tabs.some(t=>t.input instanceof vscode.TabInputText&&t.input.uri.toString()===explicit.toString()),'explicit native target may bypass routing');
 await menu(/^Unlock Native Pane \(routing \+ close protection\)$/);
 await until(()=>api.stateService.getGroups().some(g=>g.nativeGroup===target&&!g.isLocked),'native unlocked state');
 assert.ok(target.tabs.includes(original));assert.ok(doc.isDirty);assert.match(doc.getText(),/NATIVE DIRTY SENTINEL/);assert.equal(await terminal.processId,pid);
 for(const [tab,pinned]of originalFlags)assert.equal(tab.isPinned,pinned,'native unlock restores original sticky states');
 const result={passed:true,version:extension.packageJSON.version,checks:['real-native-pane-menu-lock-and-unlock','ordinary-opens-route-away','explicit-target-bypasses-routing','exact-target-dirty-tabs-and-terminal-pid-preserved','native-unlock-restores-original-sticky']};
 fs.writeFileSync(path.join(__dirname,'native-pane-menu-runtime.json'),JSON.stringify(result,null,2));await page.screenshot({path:path.join(__dirname,'native-pane-menu.png')});await browser.close();
};
