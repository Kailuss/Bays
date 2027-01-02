const vscode=require('vscode');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(f,label){for(let n=0;n<200;n++){if(await f())return;await wait(100);}throw Error('Timed out: '+label);}
exports.run=async()=>{
 const ext=vscode.extensions.getExtension('Lovervoid.bays');await ext.activate();
 const {chromium}=require('playwright-core');const browser=await chromium.connectOverCDP('http://127.0.0.1:9537');
 const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
 const root=fs.mkdtempSync(path.join(process.env.BAYS_NATIVE_RUNNER_ROOT,'copy-path-'));
 const file=path.join(root,'fixture-note.md');fs.writeFileSync(file,'# fixture');
 await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(file)),{preview:false});
 await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({language:'plaintext'}),{preview:false});
 const opaque=vscode.window.createWebviewPanel('bays.copyFixture','Claude fixture',vscode.ViewColumn.Beside,{});
 const terminal=vscode.window.createTerminal({name:'Copy terminal fixture',location:{viewColumn:vscode.ViewColumn.One,preserveFocus:true}});
 const panel=await vscode.commands.executeCommand('bays.openEditorsPanel');
 let frame;await until(async()=>{for(const f of page.frames()){try{if(!f.isDetached() && await f.locator('#bays').count()){frame=f;return true;}}catch(error){if(!f.isDetached())throw error;}}return false;},'Editors frame');
 const row=frame.locator('.bay').filter({has:frame.getByText('fixture-note.md',{exact:true})});
 await until(async()=>await row.count()===1,'markdown row');await row.hover();
 const button=row.getByRole('button',{name:'Copy Path',exact:true});
 await until(async()=>await frame.getByText('Copy terminal fixture',{exact:true}).count()===1,'terminal row');
 await until(async()=>await button.count()===1,'Copy Path hover affordance settles');
 assert.equal(await button.count(),1,'hover action must be Copy Path, not Open Preview');
 assert.equal(await button.getAttribute('data-tip'),'Copy Path');
 assert.equal(await row.getByRole('button',{name:'Close',exact:true}).count(),1,'keep close X');
 // Complete the user's native panel-focus gesture before measuring the Copy action;
 // preserveFocus creation does not imply the public active-group event has settled.
 await page.locator('.editor-group-container .tab[aria-label*="Editors"]').click();
 await until(()=>vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputWebview && vscode.window.tabGroups.activeTabGroup.activeTab.input.viewType==='mainThreadWebview-bays.editorsPanel','native Editors focus settled');
 const active=vscode.window.tabGroups.activeTabGroup.activeTab;
 const tabs=vscode.window.tabGroups.all.flatMap(g=>g.tabs);
 const clipboard=await vscode.env.clipboard.readText();
 try{
  await button.click();await until(async()=>await vscode.env.clipboard.readText()===file,'exact absolute path copied');
  assert.equal(vscode.window.tabGroups.activeTabGroup.activeTab,active,'copy does not activate file');
  assert.deepEqual(vscode.window.tabGroups.all.flatMap(g=>g.tabs),tabs,'no preview or reveal changes');
  assert.equal(await frame.locator('.bay').filter({has:frame.getByText('Claude fixture',{exact:true})}).getByRole('button',{name:'Copy Path',exact:true}).count(),0,'opaque has no bogus path');
  assert.equal(await frame.locator('.bay').filter({has:frame.getByText('Copy terminal fixture',{exact:true})}).getByRole('button',{name:'Copy Path',exact:true}).count(),0,'terminal has no bogus path');
  await row.click({button:'right'});await until(async()=>await frame.getByText('Copy Relative Path',{exact:true}).count()>0,'context actions preserved');
  fs.writeFileSync(path.join(__dirname,'copy-path-runtime.json'),JSON.stringify({passed:true,extensionPath:ext.extensionPath,absolutePath:true,noActivation:true,noPreview:true,keepClose:true,noOpaquePath:true,contextPreserved:true},null,2));
  await page.screenshot({path:path.join(__dirname,'copy-path.png')});
 }finally{await vscode.env.clipboard.writeText(clipboard);panel.dispose();opaque.dispose();terminal.dispose();await browser.close();}
};
