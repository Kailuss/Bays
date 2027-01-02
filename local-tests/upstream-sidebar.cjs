const vscode=require('vscode'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let n=0;n<120;n++){if(await fn())return;await wait(100);}throw Error('Timed out: '+label);}
exports.run=async()=>{
 const ext=vscode.extensions.getExtension('Lovervoid.bays');assert.ok(ext);await ext.activate();assert.ok(ext.isActive);
 const browser=await chromium.connectOverCDP('http://127.0.0.1:9537');
 const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
 const command=(id,...args)=>vscode.commands.executeCommand(id,...args);
 async function rowsInVisibleFrame(label){
  for(const f of page.frames())if(await f.locator('.bay-label').filter({hasText:label}).isVisible().catch(()=>false))return f;
  // Labels use versioned DOM classes; native-backed text is the contract.
  for(const f of page.frames())if(await f.getByText(label,{exact:true}).isVisible().catch(()=>false))return f;
 }
 try{
  await page.setViewportSize({width:1800,height:1000});
  const uri=vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri,'sidebar-fixture.txt');
  await vscode.workspace.fs.writeFile(uri,Buffer.from('fixture'));
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri),{preview:false});
  await command('bays.focus');
  let sidebar;await until(async()=>{sidebar=await rowsInVisibleFrame('sidebar-fixture.txt');return !!sidebar;},'original sidebar rows');
  assert.equal(await sidebar.getByRole('button',{name:'Centre Editors',exact:true}).count(),0,'panel-only controls must not replace sidebar');
  const sidebarUrl=sidebar.url();
  const panel=await command('bays.openEditorsPanel');
  let movable;await until(async()=>{for(const f of page.frames())if(f.url()!==sidebarUrl && await f.getByRole('button',{name:'Centre Editors',exact:true}).isVisible().catch(()=>false)){movable=f;return true;}return false;},'independent movable provider');
  await until(async()=>await movable.getByText('sidebar-fixture.txt',{exact:true}).isVisible(),'movable mirrored rows');
  const second=vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri,'second-fixture.txt');await vscode.workspace.fs.writeFile(second,Buffer.from('second'));
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(second),{viewColumn:1,preview:false,preserveFocus:true});
  await command('bays.refresh');
  await until(async()=>await sidebar.getByText('second-fixture.txt',{exact:true}).isVisible() && await movable.getByText('second-fixture.txt',{exact:true}).isVisible(),'both independent providers refresh');
  assert.notEqual(sidebar.url(),movable.url());
  panel.dispose();await command('bays.focus');
  await until(async()=>await sidebar.getByText('second-fixture.txt',{exact:true}).isVisible(),'sidebar survives panel disposal');
  await sidebar.getByText('sidebar-fixture.txt',{exact:true}).click();
  await until(()=>vscode.window.activeTextEditor?.document.uri.toString()===uri.toString(),'original sidebar row routes to native file');
  assert.equal(vscode.window.tabGroups.all.flatMap(g=>g.tabs).filter(t=>t.input instanceof vscode.TabInputWebview && t.input.viewType.endsWith('bays.editorsPanel')).length,0);
  console.log('Original sidebar activation, rows, selection, independent simultaneous refresh and panel disposal: PASS');
 }finally{await browser.close();}
};
