const vscode=require('vscode'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label){for(let n=0;n<150;n++){if(await fn())return;await wait(100);}throw Error('Timed out: '+label);}
exports.run=async()=>{
 const root=process.env.BAYS_NATIVE_RUNNER_ROOT,marker=path.join(root,'visual-before-reload.json');
 const extension=vscode.extensions.getExtension('Lovervoid.bays')??vscode.extensions.getExtension('local.bays-local-enhancements'),api=await extension.activate();
 const prefix=extension.id==='local.bays-local-enhancements'?'baysLocal.':'bays.';
 const command=(id,...args)=>vscode.commands.executeCommand(id.startsWith('bays.')?prefix+id.slice(5):id,...args);
 const browser=await require('playwright-core').chromium.connectOverCDP('http://127.0.0.1:9537');
 const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
 await page.setViewportSize({width:1800,height:1000});
 const rects=()=>page.locator('.editor-group-container').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return{x:r.x,width:r.width};}).sort((a,b)=>a.x-b.x));
 let frame;
 const ready=()=>until(async()=>{for(const f of page.frames())if(await f.getByRole('button',{name:'Create Native Editor Group…',exact:true}).isVisible().catch(()=>false)){frame=f;return true;}return false;},'list controls after lifecycle');
 if(!fs.existsSync(marker)){
  await vscode.workspace.getConfiguration('window').update('dialogStyle','custom',vscode.ConfigurationTarget.Global);
  const uri=vscode.Uri.file(path.join(root,'workspace','visual-reload.txt'));fs.writeFileSync(uri.fsPath,'original');
  const doc=await vscode.workspace.openTextDocument(uri);await vscode.window.showTextDocument(doc,{preview:false});
  const edit=new vscode.WorkspaceEdit();edit.insert(uri,new vscode.Position(0,0),'VISUAL DIRTY SENTINEL\n');await vscode.workspace.applyEdit(edit);
  const terminal=vscode.window.createTerminal({name:'Visual reload terminal',location:{viewColumn:1}});const pid=await terminal.processId;
  await command('bays.openEditorsPanel');await command('workbench.action.closeSidebar');await ready();
  await frame.getByRole('button',{name:'Create Native Editor Group…',exact:true}).click();
  const input=page.locator('.quick-input-widget input');await input.waitFor({state:'visible'});await input.fill('Research');await input.press('Enter');
  await until(async()=>await frame.locator('.group-label').filter({hasText:/^Research$/}).count()===1,'visual creation finished before assignment');
  await until(()=>api.stateService.getAllBays().some(b=>b.metadata.uri?.toString()===uri.toString()),'file model');
  const bay=api.stateService.getAllBays().find(b=>b.metadata.uri?.toString()===uri.toString());assert.equal(await api.visualGroups.assign(bay,-4),true,'created visual group accepts file assignment');
  await until(async()=>await frame.locator('.group-rows[data-groupid="-4"] .bay-name').count()===1,'assigned file rendered');
  await api.visualGroups.move(-3,-1,'before');
  await until(async()=>JSON.stringify(await frame.locator('.group-label').allTextContents())===JSON.stringify(['Hermes','Workspace','Claude','Research']),'reordered headers before reload');
  await command('workbench.action.focusSecondEditorGroup');await wait(1200);
  const before={uri:uri.toString(),pid,groups:vscode.window.tabGroups.all.length,rects:await rects(),text:doc.getText()};
  fs.writeFileSync(marker,JSON.stringify(before));
  await frame.getByRole('button',{name:'Reload Window',exact:true}).click();
  await page.getByRole('button',{name:'Reload Window',exact:true}).click();
  await new Promise(()=>{});
 }else{
  const before=JSON.parse(fs.readFileSync(marker,'utf8'));
  await command('workbench.action.focusSecondEditorGroup');await ready();
  await until(async()=>await frame.locator('.group-rows[data-groupid="-4"] .bay-name').filter({hasText:/^visual-reload.txt$/}).count()===1,'persisted visual file assignment');
  assert.deepEqual(await frame.locator('.group-label').allTextContents(),['Hermes','Workspace','Claude','Research']);
  assert.equal(vscode.window.tabGroups.all.length,before.groups,'visual groups do not become panes during reload');
  const doc=await vscode.workspace.openTextDocument(vscode.Uri.parse(before.uri));assert.ok(doc.isDirty);assert.equal(doc.getText(),before.text);
  await until(async()=>{const pids=await Promise.all(vscode.window.terminals.map(t=>t.processId));return pids.includes(before.pid);},'same terminal process');
  await wait(1200);const after=await rects();after.forEach((r,i)=>assert.ok(Math.abs(r.width-before.rects[i].width)<=3,'native geometry survives visual-group reload'));
  const result={passed:true,version:extension.packageJSON.version,checks:['visual-labels-persist-through-real-reload','file-membership-persists','no-new-native-pane-after-reload','dirty-contents-and-terminal-process-survive','native-geometry-preserved'],before,after};
  fs.writeFileSync(path.join(__dirname,'visual-reload-runtime.json'),JSON.stringify(result,null,2));
  await page.screenshot({path:path.join(__dirname,'visual-reload.png')});await browser.close();
 }
};
