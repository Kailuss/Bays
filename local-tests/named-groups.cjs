const vscode=require('vscode');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f,label){for(let n=0;n<200;n++){if(await f())return;await wait(100);}throw Error('Timed out: '+label);}
exports.run=async()=>{
 const ext=vscode.extensions.getExtension('Lovervoid.bays');
 const api=await ext.activate();
 const {chromium}=require('playwright-core');
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9537');
 const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
 const root=fs.mkdtempSync(path.join(process.env.BAYS_NATIVE_RUNNER_ROOT,'named-files-'));
 const uris=['second.txt','first.txt'].map(n=>{const p=path.join(root,n);fs.writeFileSync(p,n);return vscode.Uri.file(p);});
 const commands=await vscode.commands.getCommands();
 assert.ok(commands.includes('bays.saveNamedGroup'),'Save Named Group command registered');
 for(const uri of uris)await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri),{preview:false});
 const source=vscode.window.tabGroups.activeTabGroup;
 const edit=new vscode.WorkspaceEdit();edit.insert(uris[0],new vscode.Position(0,0),'UNSAVED SENTINEL\n');await vscode.workspace.applyEdit(edit);
 const opaque=vscode.window.createWebviewPanel('bays.savedFixture','Opaque fixture',source.viewColumn,{});
 const input=page.locator('.quick-input-widget input');
 async function enter(pending,text){await until(()=>input.isVisible(),'native input');await input.fill(text);await wait(200);await input.press('Enter');return pending;}
 await enter(vscode.commands.executeCommand('bays.renameGroup',source.viewColumn),'Research');
 await enter(vscode.commands.executeCommand('bays.saveNamedGroup',source.viewColumn),'Research saved');
 const saved=api.savedGroups.list();
 assert.equal(saved.length,1);assert.equal(saved[0].name,'Research saved');
 assert.equal(saved[0].groupName,'Research');assert.equal(saved[0].skipped,1);
 assert.deepEqual(saved[0].uris,uris.map(u=>u.toString()));
 assert.equal(JSON.stringify(saved).includes('Opaque fixture'),false,'opaque content and titles not persisted');
 assert.equal(JSON.stringify(saved).includes('UNSAVED SENTINEL'),false,'dirty contents not persisted');
 const storage=api.savedGroups.context.workspaceState;
 const restored=new api.savedGroups.constructor(api.savedGroups.context,api.savedGroups.customization,()=>{});
 assert.deepEqual(restored.list(),saved,'new service reads persisted workspace sets');
 for(const bad of [null,{},[{...saved[0],uris:['command:workbench.action.closeAllEditors']}],[{...saved[0],uris:['https://example.test/']}],[{...saved[0],skipped:-1}],[{...saved[0],name:7}]]){
  await storage.update('bays.savedGroups.v1',bad);assert.deepEqual(restored.list(),[],'invalid storage rejected');
 }
 await storage.update('bays.savedGroups.v1',saved);
 const original=source.tabs.slice();
 const loaded=await enter(vscode.commands.executeCommand('bays.loadNamedGroup'),'Research saved');
 assert.equal(loaded.opened,2);assert.equal(loaded.skipped,1);assert.equal(loaded.failed,0);
 const target=vscode.window.tabGroups.activeTabGroup;
 assert.notEqual(target,source,'load adds a new group');
 assert.deepEqual(source.tabs,original,'source tabs untouched');
 assert.deepEqual(target.tabs.map(t=>t.input.uri?.toString()),uris.map(u=>u.toString()),'exact URI order');
 await until(()=>api.stateService.getGroup(target.viewColumn)?.customLabel==='Research','saved name restored');
 const id=saved[0].id;
 assert.equal(api.savedGroups.list()[0].id,id,'ID independent of target column');
 const panel=await vscode.commands.executeCommand('bays.openEditorsPanel');
 let frame;await until(async()=>{for(const f of page.frames())if(await f.locator('#bays').count()){frame=f;return true;}},'Editors frame');
 await until(async()=>await frame.locator('.bay').count()>0,'actual Editors rows');
 await frame.locator('.bay').first().click({button:'right'});
 await until(async()=>await frame.getByText('Save Named Group…',{exact:true}).count()>0,'context Save Named Group affordance');
 assert.ok(await frame.getByText('Load Saved Group…',{exact:true}).count(),'context Load affordance');
 assert.ok(await frame.getByText('Manage Saved Groups…',{exact:true}).count(),'context management affordance');
 await page.screenshot({path:path.join(__dirname,'named-groups.png')});
 fs.writeFileSync(path.join(__dirname,'named-groups-runtime.json'),JSON.stringify({passed:true,extensionPath:ext.extensionPath,rename:true,savePrompt:true,loadPicker:true,contextAffordances:true,newGroup:true,exactUrisAndOrder:true,opaqueSkipped:1,stableId:id},null,2));
 panel.dispose();opaque.dispose();await browser.close();
};
