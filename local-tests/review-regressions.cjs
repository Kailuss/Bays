const vscode=require('vscode'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let n=0;n<180;n++){if(await fn())return;await wait(100);}throw Error('Timed out: '+label);}
exports.run=async()=>{
 const ext=vscode.extensions.getExtension('Lovervoid.bays'),api=await ext.activate();
 const browser=await require('playwright-core').chromium.connectOverCDP('http://127.0.0.1:9537');
 const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
 const root=process.env.BAYS_NATIVE_RUNNER_ROOT,marker=path.join(root,'review-before-reload.json');
 const output=path.join(__dirname,'review-regressions-runtime.json');
 const command=(id,...args)=>vscode.commands.executeCommand(id,...args);
 async function enter(promise,text){const input=page.locator('.quick-input-widget input');await until(()=>input.isVisible(),'native input');await input.fill(text);await input.press('Enter');return promise;}
 async function document(name,column){const uri=vscode.Uri.file(path.join(root,'workspace',name));fs.writeFileSync(uri.fsPath,name+'\n');const doc=await vscode.workspace.openTextDocument(uri);await vscode.window.showTextDocument(doc,{viewColumn:column,preview:false});return doc;}
 async function dirty(doc,text){const edit=new vscode.WorkspaceEdit();edit.insert(doc.uri,new vscode.Position(0,0),text);assert.equal(await vscode.workspace.applyEdit(edit),true);}
 const uriOf=tab=>tab.input instanceof vscode.TabInputText ? tab.input.uri.toString() : undefined;
 try{
  await page.setViewportSize({width:1800,height:1000});
  if(!fs.existsSync(marker)){
   const result={checks:[]};const passed=name=>{result.checks.push(name);fs.writeFileSync(output,JSON.stringify(result,null,2));};
   await vscode.workspace.getConfiguration('window').update('dialogStyle','custom',vscode.ConfigurationTarget.Global);
   const a=await document('snapshot-a.txt',1),b=await document('snapshot-b.txt',1);
   await dirty(a,'DIRTY SOURCE\n');const source=vscode.window.tabGroups.activeTabGroup;
   await enter(command('bays.renameGroup',source.viewColumn),'Source');
   await enter(command('bays.saveNamedGroup',source.viewColumn),'Snapshot');
   await command('workbench.action.newGroupRight');
   const neighbor=vscode.window.tabGroups.activeTabGroup,notes=await document('occupied-neighbor.txt',neighbor.viewColumn);
   await dirty(notes,'DO NOT TOUCH\n');
   await until(()=>api.stateService.getGroup(neighbor.viewColumn)?.nativeGroup===neighbor,'rendered neighbor model');
   await enter(command('bays.renameGroup',neighbor.viewColumn),'Occupied neighbor');
   const terminal=vscode.window.createTerminal({name:'Review survivor',shellPath:'/bin/bash',shellArgs:['--noprofile','--norc'],location:{viewColumn:neighbor.viewColumn,preserveFocus:true}});
   const pid=await terminal.processId;await until(()=>neighbor.tabs.some(t=>t.label===terminal.name),'neighbor terminal tab');
   const originalSource=[...source.tabs],originalNeighbor=[...neighbor.tabs],notesText=notes.getText();
   await command('workbench.action.focusFirstEditorGroup');
   const loaded=await enter(command('bays.loadNamedGroup'),'Snapshot');
   assert.equal(loaded.opened,2);const target=vscode.window.tabGroups.activeTabGroup;
   assert.equal(vscode.window.tabGroups.all.length,3);assert.notEqual(target,source);assert.notEqual(target,neighbor);
   assert.equal(target.viewColumn,3);assert.deepEqual(source.tabs,originalSource);assert.deepEqual(neighbor.tabs,originalNeighbor);
   assert.equal(api.stateService.getGroup(neighbor.viewColumn).customLabel,'Occupied neighbor');
   assert.equal(notes.getText(),notesText);assert.ok(notes.isDirty);assert.ok(a.isDirty);assert.equal(await terminal.processId,pid);
   assert.deepEqual(target.tabs.map(uriOf),[a,b].map(d=>d.uri.toString()));passed('saved-load-appends-new-group-preserving-occupied-dirty-neighbor-and-terminal');
   for(const activeSource of [true,false])for(const cross of [false,true]){
    const tag=`${activeSource?'active':'inactive'}-${cross?'cross':'same'}`;
    const one=await document('drag-'+tag+'-a.txt',source.viewColumn),two=await document('drag-'+tag+'-b.txt',source.viewColumn),three=await document('drag-'+tag+'-c.txt',source.viewColumn);
    await dirty(two,'OTHER SELECTED DIRTY\n');
    const oneTab=source.tabs.find(t=>uriOf(t)===one.uri.toString()),twoTab=source.tabs.find(t=>uriOf(t)===two.uri.toString());
    const groupDom=page.locator('.editor-group-container').nth(source.viewColumn-1);
    const nativeTab=doc=>groupDom.locator('.tabs-container > .tab').filter({hasText:path.basename(doc.uri.fsPath)});
    await command('workbench.action.focusFirstEditorGroup');
    await nativeTab(activeSource?two:one).click();
    await nativeTab(activeSource?one:two).click({modifiers:['Meta']});
    await until(async()=>await groupDom.locator('.tab.selected, .tab.active.multi-selected').count()>=2,'two real native tabs selected');
    assert.equal(source.activeTab,activeSource?oneTab:twoTab);
    const sourceBefore=[...source.tabs],targetBefore=[...target.tabs],twoText=two.getText();
    const rows=api.rows(),row=rows.find(r=>r.label===path.basename(one.uri.fsPath));
    const anchor=rows.find(r=>r.label===path.basename(three.uri.fsPath));assert.ok(row&&anchor);
    const moved=cross?await api.dragDropService.moveBetweenGroups(row.id,target.viewColumn):await api.dragDropService.reorderWithinGroup(row.id,anchor.id,'after');
    assert.equal(moved,cross?null:true,tag);
    await wait(200);
    assert.deepEqual(source.tabs.filter(t=>t!==oneTab),sourceBefore.filter(t=>t!==oneTab),tag+': every other selected/source tab stays');
    if(cross){assert.ok(!source.tabs.includes(oneTab));assert.deepEqual(target.tabs.filter(t=>!targetBefore.includes(t)).map(uriOf),[one.uri.toString()]);assert.deepEqual(target.tabs.filter(t=>targetBefore.includes(t)),targetBefore);}
    else{assert.ok(source.tabs.indexOf(oneTab)>source.tabs.findIndex(t=>uriOf(t)===three.uri.toString()));assert.deepEqual(target.tabs,targetBefore);}
    assert.ok(source.tabs.includes(twoTab));assert.ok(two.isDirty);assert.equal(two.getText(),twoText);assert.equal(await terminal.processId,pid);
    passed('native-multiselection-single-row-'+tag);
   }
   await command('workbench.action.focusThirdEditorGroup');await command('workbench.action.newGroupRight');
   const protectedGroup=vscode.window.tabGroups.activeTabGroup;
   const unpinned=await document('recovery-original-unpinned.txt',protectedGroup.viewColumn),pinned=await document('recovery-original-pinned.txt',protectedGroup.viewColumn);
   await command('workbench.action.pinEditor');await dirty(unpinned,'DURABLE DIRTY RECOVERY\n');
   const originals=protectedGroup.tabs.map(t=>({uri:uriOf(t),pinned:t.isPinned}));assert.ok(originals.some(t=>t.pinned)&&originals.some(t=>!t.pinned));
   await command('bays.toggleGroupLock',protectedGroup.viewColumn);assert.ok(protectedGroup.tabs.every(t=>t.isPinned));
   assert.equal(api.savedGroups.context.workspaceState.get('bays.nativeStickyLeases.v1').length,1);
   fs.writeFileSync(marker,JSON.stringify({result,originals,column:protectedGroup.viewColumn,terminalPid:pid,dirtyUri:unpinned.uri.toString()}));
   const reloading=command('bays.reloadWindow');await page.getByRole('button',{name:'Reload Window',exact:true}).click();
   try{await reloading;}catch(error){if(error?.message!=='Canceled')throw error;}
   await new Promise(()=>{});
  }else{
   const before=JSON.parse(fs.readFileSync(marker,'utf8')),result=before.result;
   const recoveryTrace=[];
   async function capture(stage){recoveryTrace.push({stage,leases:api.savedGroups.context.workspaceState.get('bays.nativeStickyLeases.v1'),custom:api.savedGroups.context.workspaceState.get('bays.groupCustomizations'),groups:vscode.window.tabGroups.all.map(g=>({column:g.viewColumn,tabs:g.tabs.map(t=>({uri:uriOf(t),pinned:t.isPinned})),model:api.stateService.getGroup(g.viewColumn)&&{locked:api.stateService.getGroup(g.viewColumn).isLocked,modelNativeColumn:api.stateService.getGroup(g.viewColumn).nativeGroup?.viewColumn}})),notifications:await page.locator('.notifications-toasts').allTextContents()});fs.writeFileSync(path.join(root,'review-recovery-trace.json'),JSON.stringify(recoveryTrace,null,2));}
   await capture('resumed');
   const keys=before.originals.map(t=>t.uri);
   await until(()=>vscode.window.tabGroups.all.some(g=>g.tabs.length===keys.length&&g.tabs.every(t=>keys.includes(uriOf(t)))),'restored protected native group');
   const protectedGroup=vscode.window.tabGroups.all.find(g=>g.tabs.length===keys.length&&g.tabs.every(t=>keys.includes(uriOf(t))));
   assert.ok(protectedGroup.tabs.every(t=>t.isPinned));
   await command('workbench.action.focusFourthEditorGroup');assert.equal(vscode.window.tabGroups.activeTabGroup,protectedGroup);
   await command('workbench.action.moveActiveEditorGroupLeft');await until(()=>protectedGroup.viewColumn===3,'move group after reload before Unlock');
   await capture('after-move');
   await until(()=>api.stateService.getGroup(protectedGroup.viewColumn)?.nativeGroup===protectedGroup
    && api.stateService.getGroup(protectedGroup.viewColumn).isLocked,'rendered moved protected-group model');
   await vscode.workspace.getConfiguration('bays').update('nativeGroupProtection',false,vscode.ConfigurationTarget.Global);
   await capture('opt-out');
   await command('bays.toggleGroupLock',protectedGroup.viewColumn);
   await capture('after-unlock');
   await until(()=>protectedGroup.tabs.every(t=>t.isPinned===before.originals.find(o=>o.uri===uriOf(t)).pinned),'restored original sticky flags after reload/move/opt-out');
   assert.equal(api.savedGroups.context.workspaceState.get('bays.nativeStickyLeases.v1').length,0);
   const dirtyDoc=await vscode.workspace.openTextDocument(vscode.Uri.parse(before.dirtyUri));assert.ok(dirtyDoc.isDirty);assert.match(dirtyDoc.getText(),/DURABLE DIRTY RECOVERY/);
   const survivor=vscode.window.terminals.find(t=>t.name==='Review survivor');assert.ok(survivor);assert.equal(await survivor.processId,before.terminalPid);
   result.checks.push('real-reload-then-native-group-move-and-opt-out-Unlock-restores-original-sticky-flags');
   result.passed=true;result.runtimeInput=path.resolve(__dirname,'..');result.version=ext.packageJSON.version;
   fs.writeFileSync(output,JSON.stringify(result,null,2));await page.screenshot({path:path.join(__dirname,'review-regressions.png')});
  }
 }finally{await browser.close();}
};
