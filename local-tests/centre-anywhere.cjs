const vscode=require('vscode'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let i=0;i<130;i++){if(await fn())return;await wait(100);}throw Error('Timed out: '+label);}
exports.run=async()=>{
 const ext=vscode.extensions.getExtension('Lovervoid.bays')??vscode.extensions.getExtension('local.bays-local-enhancements');await ext.activate();
 const command=(id,...args)=>vscode.commands.executeCommand(id.replace(/^bays\./,ext.id==='local.bays-local-enhancements'?'baysLocal.':'bays.'),...args);
 const browser=await require('playwright-core').chromium.connectOverCDP('http://127.0.0.1:9537'),page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
 const result={version:ext.packageJSON.version,checks:[],measurements:[]};let frame;
 const rects=()=>page.locator('.editor-group-container').evaluateAll(ns=>ns.map(n=>{const r=n.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};}).sort((a,b)=>a.x-b.x));
 const panelGroup=()=>vscode.window.tabGroups.all.find(g=>g.tabs.some(t=>t.input instanceof vscode.TabInputWebview&&t.input.viewType===('mainThreadWebview-'+(ext.id==='local.bays-local-enhancements'?'baysLocal':'bays')+'.editorsPanel')));
 try{
  await page.setViewportSize({width:1800,height:1000});
  const doc=await vscode.workspace.openTextDocument({content:'DIRTY CENTRE EVERYWHERE',language:'plaintext'});await vscode.window.showTextDocument(doc,{preview:false});
  const terminal=vscode.window.createTerminal({name:'Centre preserved terminal',location:{viewColumn:1}}),pid=await terminal.processId;
  await command('bays.openEditorsPanel');await command('workbench.action.closeSidebar');
  async function centre(label){
   await until(async()=>{for(const f of page.frames())if(await f.getByRole('button',{name:'Centre Editors',exact:true}).isVisible().catch(()=>false)){frame=f;return true;}return false;},'Centre button');
   const beforeLayout=await command('vscode.getEditorLayout'),beforeRects=await rects();
   const chosen=beforeLayout.orientation===0&&beforeLayout.groups.length>=2&&beforeLayout.groups.every(g=>!g.groups)?beforeRects[panelGroup().viewColumn-1].width:240;
   await frame.getByRole('button',{name:'Centre Editors',exact:true}).click();await wait(1700);
   const layout=await command('vscode.getEditorLayout'),after=await rects();result.measurements.push({label,layout,after});
   fs.writeFileSync(path.join(__dirname,'centre-anywhere-runtime.json'),JSON.stringify(result,null,2));
   assert.equal(vscode.window.tabGroups.all.length,3,label+' has exactly three physical groups');assert.equal(panelGroup().viewColumn,2);
   assert.equal(layout.orientation,0);assert.ok(layout.groups.every(g=>!g.groups));
   assert.ok(Math.abs(after[0].width-after[2].width)<=3,'balanced content sides');assert.ok(Math.abs(after[1].width-chosen)<=3,'Centre preserves chosen width, with240px initialization only for unsupported starting grids');
   assert.equal(doc.getText(),'DIRTY CENTRE EVERYWHERE');assert.ok(doc.isDirty);assert.equal(await terminal.processId,pid);
   assert.equal(panelGroup().tabs.length,1,'dedicated central list');result.checks.push(label);
  }
  await centre('two-groups-create-missing-side');
  await command('vscode.setEditorLayout',{orientation:0,groups:[{size:1}]});await wait(900);
  await centre('single-mixed-group-preserves-and-separates-content');
  await command('vscode.setEditorLayout',{orientation:0,groups:[{size:1},{size:1},{size:1},{size:1}]});
  await command('workbench.action.focusSecondEditorGroup');await command('workbench.action.moveActiveEditorGroupRight');await command('workbench.action.moveActiveEditorGroupRight');
  const extra=await vscode.workspace.openTextDocument({content:'SURPLUS DIRTY CONTENT',language:'plaintext'});await vscode.window.showTextDocument(extra,{viewColumn:3,preview:false});
  await command('vscode.setEditorLayout',{orientation:1,groups:[{size:1,groups:[{size:1},{size:1}]},{size:1,groups:[{size:1},{size:1}]}]});await wait(900);
  await centre('nested-four-groups-with-Editors-last');assert.equal(extra.getText(),'SURPLUS DIRTY CONTENT');assert.ok(extra.isDirty);
  const current=await command('vscode.getEditorLayout'),total=current.groups.reduce((s,g)=>s+g.size,0);
  await command('vscode.setEditorLayout',{orientation:0,groups:[{size:(total-160)/2},{size:160},{size:(total-160)/2}]});await wait(700);
  result.minimumWidthProbe={requested:160,actual:(await rects())[1].width};
  await centre('centre-restores-stable-native-minimum');result.passed=true;await page.screenshot({path:path.join(__dirname,'centre-anywhere.png')});
 }catch(e){result.error=e.stack;throw e;}finally{fs.writeFileSync(path.join(__dirname,'centre-anywhere-runtime.json'),JSON.stringify(result,null,2));await browser.close();}
};
