const vscode=require('vscode'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let i=0;i<120;i++){if(await fn())return;await wait(100);}throw Error('Timed out: '+label);}
exports.run=async()=>{
 const ext=vscode.extensions.getExtension('local.bays-local-enhancements')??vscode.extensions.getExtension('Lovervoid.bays');await ext.activate();
 const prefix=ext.id==='local.bays-local-enhancements'?'baysLocal.':'bays.';
 const command=(id,...args)=>vscode.commands.executeCommand(id,...args);
 const browser=await require('playwright-core').chromium.connectOverCDP('http://127.0.0.1:9537');const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
 const result={version:ext.packageJSON.version,checks:[],measurements:[]};const output=path.join(__dirname,'native-sizing-runtime.json');
 const rects=()=>page.locator('.editor-group-container').evaluateAll(ns=>ns.map(n=>{const r=n.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};}).sort((a,b)=>a.x-b.x));
 let frame;
 try{
  await page.setViewportSize({width:1800,height:1000});
  await vscode.workspace.getConfiguration('workbench.editor').update('doubleClickTabToToggleEditorGroupSizes','off',vscode.ConfigurationTarget.Global);
  const doc=await vscode.workspace.openTextDocument({content:'NATIVE SIZING DIRTY SENTINEL'});await vscode.window.showTextDocument(doc,{preview:false});
  const terminal=vscode.window.createTerminal({name:'Preserved sizing terminal',location:{viewColumn:1}}),pid=await terminal.processId;
  await command('workbench.action.closeSidebar');await command(prefix+'openEditorsPanel');
  const panelGroup=()=>vscode.window.tabGroups.all.find(g=>g.tabs.some(t=>t.input instanceof vscode.TabInputWebview&&t.input.viewType==='mainThreadWebview-'+prefix+'editorsPanel'));
  await until(()=>panelGroup(),'panel group');
  await until(async()=>{for(const f of page.frames())if(await f.getByRole('button',{name:'Centre Editors',exact:true}).count().catch(()=>0)){frame=f;return true;}return false;},'rendered toolbar');
  await wait(600);const initial=await rects();result.measurements.push({phase:'initial',rects:initial});
  assert.ok(Math.abs(initial[panelGroup().viewColumn-1].width-240)<=3,'new panel starts at 240px');
  const right=vscode.window.createWebviewPanel('nativeSizingContent','Sizing content',3,{});right.webview.html='<p>Test-owned content</p>';
  await until(()=>vscode.window.tabGroups.all.length===3,'three groups');
  const members=new Map(vscode.window.tabGroups.all.map(g=>[g,[...g.tabs]]));
  const names=['Centre Editors','Reload Window','Create Native Editor Group…','Create Editor Group…'];
  const buttons=await frame.locator('nav[aria-label="Editors column actions"] button').evaluateAll(ns=>ns.map(n=>{const r=n.getBoundingClientRect();return{label:n.getAttribute('aria-label'),width:r.width,height:r.height,top:r.top};}));
  assert.equal(buttons.length,4);for(const b of buttons){assert.ok(names.includes(b.label));assert.equal(b.width,24);assert.equal(b.height,24);assert.equal(b.top,buttons[0].top);}result.toolbar=buttons;result.checks.push('four-compact-accessible-24px-buttons');
  const commands=await vscode.commands.getCommands(true);for(const name of ['rememberEditorsWidth','restoreEditorsWidth','repairEditorsColumn','manageSavedGroups'])assert.ok(!commands.includes(prefix+name));
  result.checks.push('rejected-commands-not-registered');
  for(const width of [240,320,400]){
   const p=panelGroup();await command('workbench.action.focusSecondEditorGroup');
   const total=(await rects()).reduce((s,r)=>s+r.width,0);await command('vscode.setEditorLayout',{orientation:0,groups:[{size:(total-width)/2},{size:width},{size:(total-width)/2}]});await wait(350);
   const before=await rects();assert.ok(Math.abs(before[1].width-width)<=3);
   for(let i=0;i<3;i++){await command('workbench.action.focusFirstEditorGroup');await page.locator('.editor-group-container').nth(p.viewColumn-1).getByRole('tab',{name:/^Editors/}).click();await command('workbench.action.focusThirdEditorGroup');}
   await wait(900);const after=await rects();result.measurements.push({phase:'focus-'+width,before,after});assert.ok(Math.abs(after[1].width-width)<=3,'focus must preserve '+width+'px');
  }
  result.checks.push('focus-cycles-preserve-240-320-400px');
  let before=await rects();await page.mouse.move(before[1].x+before[1].width,450);await page.mouse.down();await page.mouse.move(before[1].x+350,450,{steps:12});await page.mouse.up();await wait(350);
  const dragged=await rects();assert.ok(Math.abs(dragged[1].width-before[1].width)>20,'native sash really resized');
  await command('workbench.action.focusFirstEditorGroup');await page.locator('.editor-group-container').nth(1).getByRole('tab',{name:/^Editors/}).click();await wait(900);let after=await rects();assert.ok(Math.abs(after[1].width-dragged[1].width)<=3,'manual width survives focus');
  result.measurements.push({phase:'manual-sash-focus',before,dragged,after});result.checks.push('actual-native-sash-resize-retained');
  before=await rects();await frame.getByRole('button',{name:'Centre Editors',exact:true}).click();await wait(700);after=await rects();assert.ok(Math.abs(after[1].width-before[1].width)<=3,'Centre keeps chosen width');assert.ok(Math.abs(after[0].width-after[2].width)<=3);result.checks.push('actual-centre-keeps-manual-width');
  const freshUri=vscode.Uri.file(path.join(process.env.BAYS_NATIVE_RUNNER_ROOT,'workspace','close-fixture.txt'));fs.writeFileSync(freshUri.fsPath,'temporary clean-close fixture');const fresh=await vscode.workspace.openTextDocument(freshUri);await vscode.window.showTextDocument(fresh,{viewColumn:1,preview:false});
  const closing=vscode.window.tabGroups.all[0].tabs.find(t=>t.input instanceof vscode.TabInputText&&t.input.uri.toString()===fresh.uri.toString());await vscode.window.tabGroups.close(closing);await page.locator('.editor-group-container').nth(1).getByRole('tab',{name:/^Editors/}).click();await wait(700);assert.ok(Math.abs((await rects())[1].width-after[1].width)<=3);result.checks.push('content-tab-close-within-surviving-pane-keeps-width');
  for(const [g,tabs]of members)assert.deepEqual(g.tabs,tabs,'native identities/order preserved');assert.ok(doc.isDirty);assert.equal(doc.getText(),'NATIVE SIZING DIRTY SENTINEL');assert.equal(await terminal.processId,pid);result.checks.push('dirty-tabs-and-terminal-pid-preserved');
  result.passed=true;await page.screenshot({path:path.join(__dirname,'native-sizing.png')});
 }catch(e){result.error=e.stack;throw e;}finally{fs.writeFileSync(output,JSON.stringify(result,null,2));await browser.close();}
};
