const vscode=require('vscode'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
exports.run=async()=>{
 await require('./native-sizing-last-close.cjs').run();
 const browser=await require('playwright-core').chromium.connectOverCDP('http://127.0.0.1:9537');
 const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
 const rects=()=>page.locator('.editor-group-container').evaluateAll(ns=>ns.map(n=>{const r=n.getBoundingClientRect();return{x:r.x,width:r.width};}).sort((a,b)=>a.x-b.x));
 const ext=vscode.extensions.getExtension('Lovervoid.bays');const result={version:ext.packageJSON.version,passed:false,measurements:[]};
 try{
  const groups=[...vscode.window.tabGroups.all],panel=groups.find(g=>g.tabs.some(t=>t.input instanceof vscode.TabInputWebview&&t.input.viewType==='mainThreadWebview-bays.editorsPanel'));
  assert.equal(groups.length,2);
  for(const width of [220,240,320,400]){
   const total=(await rects()).reduce((n,g)=>n+g.width,0);
   await vscode.commands.executeCommand('vscode.setEditorLayout',{orientation:0,groups:groups.map(g=>({size:g===panel?width:total-width}))});
   await new Promise(r=>setTimeout(r,400));const before=await rects();
   await vscode.commands.executeCommand('workbench.action.focusFirstEditorGroup');
   await page.locator('.editor-group-container').nth(panel.viewColumn-1).getByRole('tab',{name:/^Editors/}).click();
   await new Promise(r=>setTimeout(r,800));const after=await rects();result.measurements.push({width,before,after});
   assert.ok(Math.abs(after[panel.viewColumn-1].width-before[panel.viewColumn-1].width)<=3,'minimum/focus width '+before[panel.viewColumn-1].width+' -> '+after[panel.viewColumn-1].width);
  }
  result.passed=true;
 }catch(e){result.error=e.stack;throw e;}finally{fs.writeFileSync(path.join(__dirname,'native-minimum-focus-runtime.json'),JSON.stringify(result,null,2));await browser.close();}
};
