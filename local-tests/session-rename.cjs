const vscode=require('vscode');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,label){
 for(let attempt=0;attempt<120;attempt++){
  if(await check())return;
  await wait(100);
 }
 throw Error('Timed out: '+label);
}
exports.run=async()=>{
 const extension=vscode.extensions.getExtension('Lovervoid.bays');
 const api=await extension.activate();
 const browser=await require('playwright-core').chromium.connectOverCDP('http://127.0.0.1:9537');
 const page=browser.contexts()[0].pages().find(page=>page.url().includes('workbench'));
 const oldTitle='Earlier planning conversation with a long title';
 const longTitle='Renamed long session title for the fixture';
 const candidates=[oldTitle,longTitle,'digest from another session','triage from another session','Other session'];
 // Transcript discovery is the test seam. No real Claude transcript is changed.
 api.claudeConversation.candidateTitles=async()=>candidates.map(title=>({title,working:false}));
 const document=await vscode.workspace.openTextDocument({content:'KEEP DIRTY\n'});
 await vscode.window.showTextDocument(document,{preview:false});
 const edit=new vscode.WorkspaceEdit();edit.insert(document.uri,new vscode.Position(0,0),'UNSAVED RENAME SENTINEL\n');
 assert.equal(await vscode.workspace.applyEdit(edit),true);
 const originalGroup=vscode.window.tabGroups.activeTabGroup;
 const session=vscode.window.createWebviewPanel('claudeVSCodePanel',oldTitle.slice(0,24)+'…',originalGroup.viewColumn,{});
 const other=vscode.window.createWebviewPanel('claudeVSCodePanel','Other session',originalGroup.viewColumn,{});
 const terminal=vscode.window.createTerminal({name:'Rename survivor',shellPath:'/bin/bash',shellArgs:['--noprofile','--norc'],location:{viewColumn:originalGroup.viewColumn,preserveFocus:true}});
 const pid=await terminal.processId;
 const panel=await vscode.commands.executeCommand('bays.openEditorsPanel');
 let frame;
 try{
  await until(async()=>{
   for(const candidate of page.frames()){
    if(await candidate.getByRole('button',{name:'Centre Editors',exact:true}).isVisible().catch(()=>false)){
     frame=candidate;return true;
    }
   }
   return false;
  },'movable Editors renderer');
  await until(()=>api.rows().some(row=>row.label===oldTitle),'initial full transcript title');
  await until(async()=>await frame.getByText(oldTitle,{exact:true}).isVisible(),'initial rendered title');
  const rowId=api.rows().find(row=>row.label===oldTitle).id;
  await until(()=>originalGroup.tabs.some(tab=>tab.label===terminal.name),'terminal row ready');
  const nativeTabs=[...originalGroup.tabs];
  const originalSession=originalGroup.tabs.find(tab=>tab.label===session.title);
  const checks=[];
  for(const [native,expected]of [['digest','digest'],[longTitle.slice(0,24)+'…',longTitle],['triage','triage'],['Claude Code','Claude Code']]){
   session.title=native;
   await until(()=>api.rows().find(row=>row.id===rowId)?.label===expected,'model rename to '+expected);
   await until(async()=>await frame.getByText(expected,{exact:true}).isVisible(),'rendered rename to '+expected);
   assert.ok(api.rows().some(row=>row.label==='Other session'),'other conversation title stays unchanged');
   assert.equal(await frame.getByText(oldTitle,{exact:true}).count(),0,'old enriched title removed');
   assert.deepEqual(originalGroup.tabs,nativeTabs,'rename must not close, reopen or reorder native tabs');
   assert.ok(originalGroup.tabs.includes(originalSession));
   assert.ok(document.isDirty);assert.match(document.getText(),/UNSAVED RENAME SENTINEL/);
   assert.equal(await terminal.processId,pid);
   checks.push({native,displayed:expected});
  }
  const result={passed:true,fixture:'Claude-like webview with controlled transcript candidates, not the actual Claude extension',checks,stableRowIdentity:true,otherSessionUntouched:true,nativeTabsPreserved:true,dirtyContentsPreserved:true,terminalPidPreserved:true};
  fs.writeFileSync(path.join(__dirname,'session-rename-runtime.json'),JSON.stringify(result,null,2));
  await page.screenshot({path:path.join(__dirname,'session-rename.png')});
 }finally{
  panel.dispose();session.dispose();other.dispose();terminal.dispose();await browser.close();
 }
};
