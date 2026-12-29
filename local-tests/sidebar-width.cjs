const vscode=require('vscode');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let i=0;i<100;i++){if(await fn())return;await wait(100);}throw Error('Timed out: '+label);}
exports.run=async()=>{
 const ext=vscode.extensions.getExtension('Lovervoid.bays'),api=await ext.activate();
 const browser=await require('playwright-core').chromium.connectOverCDP('http://127.0.0.1:9537');
 const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
 const output=path.join(__dirname,'sidebar-width-runtime.json');
 const result={version:ext.packageJSON.version,checks:[],transitions:[]};
 const command=(id,...args)=>vscode.commands.executeCommand(id,...args);
 const rects=()=>page.locator('.editor-group-container').evaluateAll(ns=>ns.map(n=>{const r=n.getBoundingClientRect();return{x:r.x,width:r.width};}).sort((a,b)=>a.x-b.x));
 const sample=async label=>({label,time:Date.now(),rects:await rects(),layout:await command('vscode.getEditorLayout'),active:vscode.window.tabGroups.activeTabGroup.viewColumn,diagnostics:api.columnController.diagnostics()});
 const launcher=page.locator('.activitybar a.action-label[aria-label^="Open Movable Editors"]');
 try{
  await page.setViewportSize({width:1800,height:1000});
  await vscode.workspace.getConfiguration('workbench.editor').update('doubleClickTabToToggleEditorGroupSizes','off',vscode.ConfigurationTarget.Global);
  const doc=await vscode.workspace.openTextDocument({content:'DIRTY SIDEBAR SENTINEL',language:'plaintext'});await vscode.window.showTextDocument(doc,{preview:false});
  const panel=await command('bays.openEditorsPanel');
  await command('workbench.action.focusSecondEditorGroup');await command('workbench.action.newGroupRight');
  const right=await vscode.workspace.openTextDocument({content:'RIGHT',language:'plaintext'});await vscode.window.showTextDocument(right,{preview:false});
  await until(()=>vscode.window.tabGroups.all.length===3,'three groups');
  await command('workbench.action.closeSidebar');
  const region=(await rects()).reduce((n,b)=>n+b.width,0);
  await page.setViewportSize({width:Math.round(1800+1454-region),height:1000});
  await command('workbench.action.focusSecondEditorGroup');await wait(800);
  await command('vscode.setEditorLayout',{orientation:0,groups:[{size:644},{size:220},{size:590}]});await wait(800);
  assert.deepEqual((await rects()).map(b=>Math.round(b.width)),[644,220,590]);
  await command('bays.rememberEditorsWidth');
  const groups=[...vscode.window.tabGroups.all],members=groups.map(g=>[g,[...g.tabs]]);
  result.baseline=await sample('armed220-sidebar-closed');
  async function transition(label,action,expected=220){
   const trace=[await sample('before')];let running=true;
   const poll=(async()=>{while(running){trace.push(await sample('during'));await wait(45);}})();
   try{await action();await wait(1800);}finally{running=false;await poll;}
   trace.push(await sample('settled'));result.transitions.push({label,expected,trace});fs.writeFileSync(output,JSON.stringify(result,null,2));
   assert.ok(Math.abs(trace.at(-1).rects[1].width-expected)<=3,`${label}: pane must stay ${expected}px, actual ${trace.at(-1).rects[1].width}`);
  }
  await transition('launcher-open-same-active-Editors',()=>launcher.click());
  await transition('launcher-close',()=>launcher.click());
  await transition('launcher-reopen-same-active-Editors',()=>launcher.click());
  await transition('Explorer-sidebar-swap-control',()=>page.locator('.activitybar a.action-label[aria-label^="Explorer"]').locator('..').click());
  await transition('Editors-sidebar-swap',()=>launcher.click());
  await transition('Search-sidebar-swap-control',()=>page.locator('.activitybar a.action-label[aria-label^="Search"]').click());
  await transition('Search-to-Editors-sidebar-swap',()=>launcher.click());
  await command('workbench.action.closeSidebar');await command('workbench.action.focusFirstEditorGroup');await wait(800);
  await command('vscode.setEditorLayout',{orientation:0,groups:[{size:644},{size:220},{size:590}]});await command('bays.rememberEditorsWidth');
  await transition('launcher-open-other-active',()=>launcher.click());
  const welcome=page.getByRole('region',{name:'Welcome',exact:true});
  const button=name=>welcome.getByRole('button',{name,exact:true});
  await button('Remember Editors Width').click();await wait(250);
  await command('vscode.setEditorLayout',{orientation:0,groups:[{size:450},{size:300},{size:404}]});await wait(1500);
  assert.ok(Math.abs(api.columnController.diagnostics().width.share-300/1154)<.001,'manual resizing still auto-captured');
  await button('Restore Editors Width').click();await wait(500);assert.ok(Math.abs((await rects())[1].width-220)<=3,'real Restore retains original explicit bookmark after sidebar plus manual resize');
  result.checks.push('real-Remember-manual-resize-auto-capture-Restore-after-sidebar');
  await transition('restored-bookmark-sidebar-close',()=>launcher.click());
  await transition('restored-bookmark-sidebar-reopen',()=>launcher.click());
  for(const id of ['workbench.action.focusThirdEditorGroup','workbench.action.focusSecondEditorGroup','workbench.action.focusFirstEditorGroup']){
   await command(id);await wait(350);assert.ok(Math.abs((await rects())[1].width-220)<=3,'focus after sidebar must retain narrow intent');
  }
  result.checks.push('focus-after-Restore-and-sidebar-keeps220');
  await command('workbench.action.closeSidebar');await wait(1100);
  await transition('Explorer-open-control-armed220',()=>page.locator('.activitybar a.action-label[aria-label^="Explorer"]').locator('..').click());
  await transition('Explorer-to-Editors-armed220',()=>launcher.click());
  await command('workbench.action.closeSidebar');
  await command('workbench.action.focusFirstEditorGroup');await wait(800);
  const cover=await vscode.workspace.openTextDocument({content:'COVER PANEL',language:'plaintext'});
  await vscode.window.showTextDocument(cover,{viewColumn:2,preserveFocus:true,preview:false});
  await until(()=>!panel.visible,'existing Editors hidden behind cover');
  await command('vscode.setEditorLayout',{orientation:0,groups:[{size:644},{size:220},{size:590}]});await wait(800);await command('bays.rememberEditorsWidth');
  await transition('launcher-reveals-hidden-existing-panel',()=>launcher.click());
  assert.ok(panel.visible,'launcher must still reveal a genuinely hidden panel');
  await command('vscode.setEditorLayout',{orientation:0,groups:[{size:350},{size:400},{size:404}]});await wait(1500);
  assert.ok(Math.abs(api.columnController.diagnostics().width.pixels-400)<=2,'manual wider intent captured without Remember');
  await transition('manual400-sidebar-close',()=>launcher.click(),400);
  await transition('manual400-sidebar-reopen',()=>launcher.click(),400);
  for(const t of result.transitions){
   const first=t.trace[0],last=t.trace.at(-1),expected=t.expected;
   assert.ok(Math.abs(last.rects[1].width-expected)<=3,`${t.label}: pane must stay ${expected}px, actual ${last.rects[1].width}`);
   assert.equal(last.active,first.active,`${t.label}: active native group preserved`);
   const total=last.rects.reduce((n,b)=>n+b.width,0);
   assert.ok(Math.abs(last.diagnostics.width.share-expected/total)<.001,`${t.label}: settled observer must retain chosen geometry`);
   if(!t.label.includes('hidden')&&!t.label.includes('sidebar-close'))assert.ok(t.trace.every(s=>s.rects[1].width<=expected+3),`${t.label}: no gratuitous transient expansion`);
   result.checks.push(t.label);
  }
  await page.screenshot({path:path.join(__dirname,'sidebar-width.png')});
  for(const [g,tabs] of members)assert.deepEqual(g.tabs.filter(t=>!(t.input instanceof vscode.TabInputText && t.input.uri.toString()===cover.uri.toString())),tabs);assert.deepEqual([...vscode.window.tabGroups.all],groups);assert.ok(doc.isDirty);assert.equal(panel.viewColumn,2);
  result.checks.push('dirty-tab-group-panel-identities-preserved');result.passed=true;
 }catch(error){result.error=error.stack;throw error;}finally{fs.writeFileSync(output,JSON.stringify(result,null,2));await browser.close();}
};
