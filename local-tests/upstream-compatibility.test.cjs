const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
test('upstream sidebar remains alongside opt-in movable Editors', () => {
  assert.equal(manifest.name, 'bays');
  assert.equal(manifest.publisher, 'Lovervoid');
  assert.equal(manifest.version, '0.4.34');
  assert.ok(manifest.contributes.views.baysContainer.some(v => v.id === 'bays' && v.type === 'webview'));
  assert.ok(manifest.contributes.commands.some(c => c.command === 'bays.openEditorsPanel'));
  const source = fs.readFileSync(path.join(root, 'src/extension.ts'), 'utf8');
  assert.match(source, /registerWebviewViewProvider/);
  assert.match(source, /const panelProvider = createProvider\(true\)/);
  assert.match(source, /const provider = createProvider\(\)/);
});
test('existing public commands and settings keep their namespaces', () => {
  for (const id of ['refresh','openBay','closeBay','closeOthers','closeToRight','closeAll','pinBay','unpinBay','revealInExplorer','copyRelativePath','copyFileContents','compareWithActive','moveToGroup','addToCopilotChat','addMultipleToCopilotChat','closeGroup','copyPath','openTimeline','splitRight','openChanges','revealInFileExplorer','moveToNewWindow','duplicateFile','saveAll','reorder','toggleCompactMode','toggleShowPath','renameGroup','setGroupColor','toggleGroupLock']) {
    assert.ok(manifest.contributes.commands.some(c => c.command === `bays.${id}`), id);
  }
  for (const id of ['showFilePath','compactMode','enableHoverActions','enableDragDrop','syncCursorPosition','paths.separator','paths.separatorSpaced','animations','followProductIconTheme','trace']) {
    assert.ok(manifest.contributes.configuration.properties[`bays.${id}`], id);
  }
});
