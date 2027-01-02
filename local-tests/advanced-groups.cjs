const vscode=require('vscode'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f,label){for(let n=0;n<100;n++){if(await f())return;await wait(50);}throw Error('Timed out: '+label);}
exports.run=async()=>{
 assert.equal(process.env.BAYS_LOCAL_TEST,'1');const ext=vscode.extensions.getExtension('Lovervoid.bays'),api=await ext.activate();
 const {chromium}=require('playwright-core'),browser=await chromium.connectOverCDP('http://127.0.0.1:9537');
 const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench')),root=process.env.BAYS_NATIVE_RUNNER_ROOT;
 const command=(id,...args)=>vscode.commands.executeCommand(id,...args);
 const input=page.locator('.quick-input-widget input');
 async function enter(name){await until(()=>input.isVisible(),'input');await input.fill(name);await input.press('Enter');}
 const leftUri=vscode.Uri.file(path.join(root,'workspace','left.txt'));fs.writeFileSync(leftUri.fsPath,'left');
 const leftDoc=await vscode.workspace.openTextDocument(leftUri);await vscode.window.showTextDocument(leftDoc,{preview:false});
 const left=vscode.window.tabGroups.activeTabGroup;
 const edit=new vscode.WorkspaceEdit();edit.insert(leftUri,new vscode.Position(0,0),'DIRTY ADVANCED\n');await vscode.workspace.applyEdit(edit);
 let pending=command('bays.renameGroup',left.viewColumn);await enter('Files');await pending;
 await command('bays.openEditorsPanel');await wait(350);
 pending=command('bays.createNativeGroup');await enter('Agent');await pending;
 await until(()=>vscode.window.tabGroups.all.length===3,'three groups');
 const right=vscode.window.tabGroups.all.find(g=>g!==left&&!g.tabs.some(t=>t.label==='Editors'));
 const rightUri=vscode.Uri.file(path.join(root,'workspace','right.txt'));fs.writeFileSync(rightUri.fsPath,'right');
 await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(rightUri),{viewColumn:right.viewColumn,preview:false});
 await command('vscode.setEditorLayout',{orientation:0,groups:[{size:.4},{size:.2},{size:.4}]});await wait(250);
 const panel=()=>vscode.window.tabGroups.all.find(g=>g.tabs.some(t=>t.label==='Editors'));
 const memberships=new Map(vscode.window.tabGroups.all.map(g=>[g,[...g.tabs]]));
 for(const direction of ['Left','Right']){
  await command('workbench.action.focusSecondEditorGroup');await command('workbench.action.moveActiveEditorGroup'+direction);
  await until(()=>panel().viewColumn===(direction==='Left'?1:3),'native off-centre move');
  await command('bays.centreEditors');await until(()=>panel().viewColumn===2,'Centre moves original group to middle');await wait(300);
  assert.equal(api.stateService.getGroup(left.viewColumn).customLabel,'Files','left name follows native identity');
  assert.equal(api.stateService.getGroup(right.viewColumn).customLabel,'Agent','right name follows native identity');
  for(const [group,tabs]of memberships)assert.deepEqual(group.tabs,tabs,'no tab recreation or transfer');
  assert.ok(leftDoc.isDirty);
 }
 // A background targeted file must never focus away from the current content editor.
 await command('bays.repairEditorsColumn');await command('workbench.action.focusFirstEditorGroup');
 const beforeFocus=vscode.window.tabGroups.activeTabGroup;
 const background=vscode.Uri.file(path.join(root,'workspace','background.txt'));fs.writeFileSync(background.fsPath,'background');
 await command('vscode.open',background,{viewColumn:panel().viewColumn,preserveFocus:true,background:true,preview:false});await wait(250);
 assert.equal(vscode.window.tabGroups.activeTabGroup,beforeFocus,'passive target does not steal focus');
 await command('workbench.action.focusSecondEditorGroup');await until(()=>panel().tabs.length===1,'deferred foreign tab auto-cleaned without Repair');
 assert.ok(vscode.window.tabGroups.all.some(g=>g!==panel()&&g.tabs.some(t=>t.input.uri?.toString()===background.toString())));
 fs.writeFileSync(path.join(__dirname,'advanced-groups-runtime.json'),JSON.stringify({passed:true,version:ext.packageJSON.version,centreFromBothSides:true,namesFollowIdentity:true,dirtyAndTabIdentitiesPreserved:true,backgroundPreservesFocus:true,deferredAutomaticRouting:true},null,2));
 await page.screenshot({path:path.join(__dirname,'advanced-groups.png')});await browser.close();
};
