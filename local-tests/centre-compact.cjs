const vscode=require('vscode'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let i=0;i<100;i++){if(await fn())return;await wait(100);}throw Error('Timed out: '+label);}
exports.run=async()=>{
 const ext=vscode.extensions.getExtension('Lovervoid.bays'),api=await ext.activate();
 const browser=await require('playwright-core').chromium.connectOverCDP('http://127.0.0.1:9537');
 const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
 const output=path.join(__dirname,'centre-compact-runtime.json'),result={version:ext.packageJSON.version,checks:[],measurements:[]};
 const command=(id,...args)=>vscode.commands.executeCommand(id,...args);
 const rects=()=>page.locator('.editor-group-container').evaluateAll(ns=>ns.map(n=>{const r=n.getBoundingClientRect();return{x:r.x,width:r.width};}).sort((a,b)=>a.x-b.x));
 const passed=name=>{result.checks.push(name);fs.writeFileSync(output,JSON.stringify(result,null,2));};
 const panelGroup=()=>vscode.window.tabGroups.all.find(g=>g.tabs.some(t=>t.label==='Editors'));
 let frame;
 async function centre(label){
  await until(async()=>{for(const f of page.frames())if(await f.getByRole('button',{name:'Centre Editors',exact:true}).isVisible().catch(()=>false)){frame=f;return true;}return false;},'real Centre button visible');
  const before=await rects();await frame.getByRole('button',{name:'Centre Editors',exact:true}).click();await wait(1700);
  const after=await rects();result.measurements.push({label,before,after,diagnostics:api.columnController.diagnostics()});fs.writeFileSync(output,JSON.stringify(result,null,2));
  assert.equal(panelGroup().viewColumn,2,'original Editors group moves to middle');
  assert.ok(Math.abs(after[1].width-220)<=3,`${label}: oversized pane must shrink to220, actual ${after[1].width}`);
  assert.ok(Math.abs(after[0].width-after[2].width)<=3,'equal sides in actual editor region');
  assert.ok(Math.abs(api.columnController.diagnostics().width.pixels-220)<=3,'latest automatic intent becomes actual compact width');
 }
 try{
  await page.setViewportSize({width:1800,height:1000});
  await vscode.workspace.getConfiguration('workbench.editor').update('doubleClickTabToToggleEditorGroupSizes','off',vscode.ConfigurationTarget.Global);
  const doc=await vscode.workspace.openTextDocument({content:'DIRTY CENTRE COMPACT SENTINEL',language:'plaintext'});await vscode.window.showTextDocument(doc,{preview:false});
  const panel=await command('bays.openEditorsPanel');await command('workbench.action.focusSecondEditorGroup');await command('workbench.action.newGroupRight');
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({content:'RIGHT CONTENT',language:'plaintext'}),{preview:false});
  await until(()=>vscode.window.tabGroups.all.length===3,'three groups');await command('workbench.action.closeSidebar');
  const region=(await rects()).reduce((n,b)=>n+b.width,0);await page.setViewportSize({width:Math.round(1800+1454-region),height:1000});
  await command('workbench.action.focusSecondEditorGroup');await wait(800);
  await command('vscode.setEditorLayout',{orientation:0,groups:[{size:250},{size:700},{size:504}]});await wait(1200);
  assert.deepEqual((await rects()).map(b=>Math.round(b.width)),[250,700,504],'wide native pixel starting geometry');
  const groups=[...vscode.window.tabGroups.all],members=groups.map(g=>[g,[...g.tabs]]),originalPanel=panelGroup();
  await command('bays.rememberEditorsWidth');await centre('middle700');passed('real-Centre-wide700-shrinks220-and-balances-sides');
  for(const id of ['workbench.action.focusFirstEditorGroup','workbench.action.focusSecondEditorGroup','workbench.action.focusThirdEditorGroup','workbench.action.focusSecondEditorGroup']){await command(id);await wait(450);assert.ok(Math.abs((await rects())[1].width-220)<=3,'native keyboard-command focus keeps compact width');}
  // Exercise actual native keyboard navigation, not only the command adapter.
  await page.keyboard.press('Meta+1');await wait(500);await page.keyboard.press('Meta+2');await wait(800);assert.ok(Math.abs((await rects())[1].width-220)<=3);
  passed('native-keyboard-and-focus-keep-Centre-compact-intent');
  const launcher=page.locator('.activitybar a.action-label[aria-label^="Open Movable Editors"]');
  for(let i=0;i<3;i++){await launcher.click();await wait(1600);assert.ok(Math.abs((await rects())[1].width-220)<=3,'sidebar open/close/reopen keeps compact intent');}
  passed('sidebar-open-close-reopen-after-Centre-keeps220');
  await command('workbench.action.closeSidebar');await wait(1000);
  // Restore at the bookmark's original region size: narrower sidebars can clamp
  // its asymmetric content groups, a separately reported native constraint.
  await command('bays.restoreEditorsWidth');await wait(900);
  result.restoreAttempt={rects:await rects(),diagnostics:api.columnController.diagnostics()};fs.writeFileSync(output,JSON.stringify(result,null,2));
  assert.deepEqual((await rects()).map(b=>Math.round(b.width)),[250,700,504],'explicit wide geometry bookmark survives Centre and sidebar');passed('Restore-intentionally-returns-explicit700-bookmark');
  await centre('after-restore700');
  for(const direction of ['Left','Right']){
   await command('workbench.action.focusSecondEditorGroup');await command('workbench.action.moveActiveEditorGroup'+direction);
   await until(()=>originalPanel.viewColumn===(direction==='Left'?1:3),'off-centre native group');await wait(1000);
   const sizes=direction==='Left'?[700,250,504]:[250,504,700];
   await command('vscode.setEditorLayout',{orientation:0,groups:sizes.map(size=>({size}))});await wait(1600);
   assert.ok(Math.abs((await rects())[originalPanel.viewColumn-1].width-700)<=3,'off-centre starts wide700');
   await centre('from-'+direction);assert.equal(panelGroup(),originalPanel);passed('real-Centre-moves-and-shrinks-from-'+direction);
  }
  for(const [group,tabs]of members)assert.deepEqual(group.tabs,tabs,'every tab object retained');assert.deepEqual([...vscode.window.tabGroups.all],groups);assert.ok(doc.isDirty);assert.equal(doc.getText(),'DIRTY CENTRE COMPACT SENTINEL');assert.equal(panel.viewColumn,2);
  passed('group-tab-panel-and-dirty-content-identities-preserved');result.passed=true;
  await page.screenshot({path:path.join(__dirname,'centre-compact.png')});
 }catch(error){result.error=error.stack;throw error;}finally{fs.writeFileSync(output,JSON.stringify(result,null,2));await browser.close();}
};
