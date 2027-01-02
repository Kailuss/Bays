const vscode = require('vscode');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
exports.run = async () => {
  await require('./native-sizing.cjs').run();
  const browser = await require('playwright-core').chromium.connectOverCDP('http://127.0.0.1:9537');
  const page = browser.contexts()[0].pages().find(p => p.url().includes('workbench'));
  const rects = () => page.locator('.editor-group-container').evaluateAll(ns => ns.map(n => { const r = n.getBoundingClientRect(); return {x:r.x,width:r.width}; }).sort((a,b) => a.x-b.x));
  const result = {version:vscode.extensions.getExtension('Lovervoid.bays').packageJSON.version, passed:false};
  try {
    const groups = [...vscode.window.tabGroups.all];
    const editors = groups.find(g => g.tabs.some(t => t.input instanceof vscode.TabInputWebview && t.input.viewType === 'mainThreadWebview-bays.editorsPanel'));
    const closing = groups.find(g => g !== editors && g.tabs.length === 1 && g.tabs[0].input instanceof vscode.TabInputWebview && g.tabs[0].label === 'Sizing content');
    assert.ok(closing, 'known test-owned last-tab content group exists');
    result.before = await rects();
    const width = result.before[editors.viewColumn-1].width;
    const survivors = groups.filter(g => g !== closing).map(g => ({group:g,tabs:[...g.tabs]}));
    await vscode.window.tabGroups.close([...closing.tabs]);
    for (let i=0;i<60 && vscode.window.tabGroups.all.length!==2;i++) await new Promise(r => setTimeout(r,100));
    assert.equal(vscode.window.tabGroups.all.length,2,'last-tab close removed content pane');
    result.afterClose = await rects();
    await page.locator('.editor-group-container').nth(editors.viewColumn-1).getByRole('tab',{name:/^Editors/}).click();
    await vscode.commands.executeCommand('workbench.action.focusFirstEditorGroup');
    await page.locator('.editor-group-container').nth(editors.viewColumn-1).getByRole('tab',{name:/^Editors/}).click();
    await new Promise(r => setTimeout(r,900));
    result.afterFocus = await rects();
    for (const {group,tabs} of survivors) assert.deepEqual(group.tabs,tabs,'surviving native identities/order preserved');
    result.expectedWidth = width;
    result.actualWidth = result.afterFocus[editors.viewColumn-1].width;
    assert.ok(Math.abs(result.actualWidth-width)<=3, 'last content pane closure and focus must preserve Editors pixel width: '+width+' -> '+result.actualWidth);
    result.passed = true;
  } catch (error) { result.error = error.stack; throw error; }
  finally { fs.writeFileSync(path.join(__dirname,'native-sizing-last-close-runtime.json'),JSON.stringify(result,null,2)); await browser.close(); }
};
