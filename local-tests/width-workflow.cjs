const vscode=require('vscode');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let i=0;i<100;i++){if(await fn())return;await wait(100);}throw Error('Timed out: '+label);}
exports.run=async()=>{
  assert.equal(process.env.BAYS_LOCAL_TEST,'1');
  const ext=vscode.extensions.getExtension('Lovervoid.bays'),api=await ext.activate();
  const browser=await require('playwright-core').chromium.connectOverCDP('http://127.0.0.1:9537');
  const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
  const result={version:ext.packageJSON.version,scenario:process.env.BAYS_WIDTH_SCENARIO||'warning',checks:[]};
  const output=path.join(__dirname,'width-workflow-runtime.json');
  const passed=name=>{result.checks.push(name);fs.writeFileSync(output,JSON.stringify(result,null,2));};
  const command=(id,...args)=>vscode.commands.executeCommand(id,...args);
  const rects=()=>page.locator('.editor-group-container').evaluateAll(ns=>ns.map(n=>{const r=n.getBoundingClientRect();return{x:r.x,width:r.width};}).sort((a,b)=>a.x-b.x));
  try{
    await page.setViewportSize({width:1800,height:1000});
    await vscode.workspace.getConfiguration('workbench.editor').update('doubleClickTabToToggleEditorGroupSizes','off',vscode.ConfigurationTarget.Global);
    const doc=await vscode.workspace.openTextDocument({content:'DIRTY WIDTH SENTINEL',language:'plaintext'});
    await vscode.window.showTextDocument(doc,{preview:false});
    const left=vscode.window.tabGroups.activeTabGroup;
    const panel=await command('bays.openEditorsPanel');
    let frame;await until(async()=>{for(const f of page.frames())if(await f.locator('#centre-editors').count()){frame=f;return true;}return false;},'Centre button');
    await page.locator('.activitybar a.action-label[aria-label^="Open Movable Editors"]').click();
    const welcome=page.getByRole('region',{name:'Welcome',exact:true});
    const button=name=>welcome.getByRole('button',{name,exact:true});
    await until(()=>button('Remember Editors Width').isVisible(),'launcher width buttons');
    if(result.scenario==='warning'){
      await frame.getByRole('button',{name:'Centre Editors',exact:true}).click();
      await until(()=>page.locator('.notification-toast').filter({hasText:'Centre Editors supports three horizontal groups'}).isVisible(),'unsupported-layout warning');
      passed('actual-Centre-click-invalid-two-group-layout-shows-warning');
    }
    await command('workbench.action.focusSecondEditorGroup');
    await command('workbench.action.newGroupRight');
    const rightDoc=await vscode.workspace.openTextDocument({content:'RIGHT CONTENT',language:'plaintext'});
    await vscode.window.showTextDocument(rightDoc,{preview:false});
    await until(()=>vscode.window.tabGroups.all.length===3,'three horizontal groups');
    // Match the saved editor region, not the full window (sidebars consume space).
    let boxes=await rects(),region=boxes.reduce((n,b)=>n+b.width,0);
    await page.setViewportSize({width:Math.round(1800+1454-region),height:1000});
    await command('vscode.setEditorLayout',{orientation:0,groups:[{size:644},{size:220},{size:590}]});await wait(500);
    boxes=await rects();result.savedGeometry=boxes;
    assert.deepEqual(boxes.map(b=>Math.round(b.width)),[644,220,590],'exact user saved asymmetric minimum-width geometry');
    const originalGroups=[...vscode.window.tabGroups.all],members=originalGroups.map(g=>[g,[...g.tabs]]);
    await button('Remember Editors Width').click();
    await until(()=>Math.abs((api.columnController.diagnostics().width?.share||0)-220/1454)<.001,'Remember completes with warning undismissed');
    await frame.getByRole('button',{name:'Centre Editors',exact:true}).click();await wait(700);
    const centred=await rects();result.centred=centred;
    assert.ok(Math.abs(centred[0].width-centred[2].width)<=3,'Centre must equalize sides after an error without toast dismissal');
    assert.ok(Math.abs(centred[1].width-220)<=3,'Centre retains actual minimum width');
    passed('actual-Centre-click-644-220-590-keeps-220-and-equalizes-sides');
    if(result.scenario==='warning')assert.ok(await page.locator('.notification-toast').filter({hasText:'Centre Editors supports three horizontal groups'}).count(),'warning still present while commands complete');
    // Explicit bookmark predates Centre; auto-tracking now follows a wider size.
    await command('vscode.setEditorLayout',{orientation:0,groups:[{size:500},{size:400},{size:554}]});await wait(1900);
    assert.ok(api.columnController.diagnostics().width.share>.25,'automatic latest-width tracking remains enabled');
    await button('Restore Editors Width').click();await wait(700);
    const restored=await rects();result.restored=restored;
    assert.ok(Math.abs(restored[1].width-220)<=3,'Restore returns to explicit Remember, not automatic latest width');
    assert.ok(Math.abs(restored[0].width-644)<=3 && Math.abs(restored[2].width-590)<=3,'internal Centre must not replace explicit geometry bookmark');
    passed('real-Remember-Restore-controls-preserve-explicit-bookmark-after-auto-resize-and-Centre');
    for(const id of ['workbench.action.focusFirstEditorGroup','workbench.action.focusSecondEditorGroup','workbench.action.focusThirdEditorGroup','workbench.action.focusSecondEditorGroup']){
      await command(id);await wait(450);const current=await rects();assert.ok(Math.abs(current[1].width-220)<=3,'pending focus restore cannot undo explicit bookmark');
    }
    await wait(1500);assert.ok(Math.abs((await rects())[1].width-220)<=3);
    passed('focus-observer-race-cannot-undo-explicit-Restore');
    for(const [g,tabs] of members)assert.deepEqual(g.tabs,tabs);assert.deepEqual([...vscode.window.tabGroups.all],originalGroups);assert.ok(doc.isDirty);assert.equal(left.tabs[0].input.uri.toString(),doc.uri.toString());assert.equal(panel.viewColumn,2);
    passed('group-tab-dirty-and-panel-identities-preserved');
    result.passed=true;
    await page.screenshot({path:path.join(__dirname,'width-workflow.png')});
  }catch(error){result.error=error.stack;await page.screenshot({path:path.join(__dirname,'width-workflow-failed.png')});throw error;}
  finally{fs.writeFileSync(output,JSON.stringify(result,null,2));await browser.close();}
};
