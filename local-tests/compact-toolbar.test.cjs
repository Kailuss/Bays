const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const rejected = ['rememberEditorsWidth', 'restoreEditorsWidth', 'repairEditorsColumn', 'manageSavedGroups'];
test('rejected manual workarounds are neither contributed nor registered or linked', () => {
  const manifest = JSON.parse(read('package.json'));
  const contributions = JSON.stringify(manifest.contributes);
  for (const name of rejected) {
    assert.ok(!contributions.includes('.' + name), name + ' still contributed or linked');
    for (const file of ['src/platform/editorsColumn.ts', 'src/extension.ts', 'src/providers/BayContextMenu.ts']) {
      assert.ok(!read(file).includes('.' + name), name + ' still exposed by ' + file);
    }
  }
  const controller = read('src/platform/editorsColumn.ts');
  assert.doesNotMatch(controller, /status\.command\s*=/);
  assert.doesNotMatch(controller, /Click to repair|repair to enable|Repair column|Remember again/);
  for (const name of ['saveNamedGroup', 'loadNamedGroup']) assert.ok(contributions.includes('.' + name));
});
test('four compact icon buttons retain accessible names, distinct visual/physical tooltips and fixed actions', () => {
  const shell = read('src/providers/BaysHtmlBuilder.ts');
  for (const [id, label] of [['centre-editors', 'Centre Editors'], ['reload-window', 'Reload Window'], ['create-native-group', 'Create Native Editor Group'], ['create-editor-group', 'Create Editor Group']]) {
    assert.match(shell, new RegExp('<button[^>]*id="' + id + '"[^>]*aria-label="' + label + '[^"]*"[^>]*><span[^>]*aria-hidden="true"[^>]*><\\/span><\\/button>'));
  }
  assert.match(shell, /visual divider inside Editors only; no window split/);
  assert.match(shell, /actual VS Code pane/);
  const css = read('src/styles/base.css');
  assert.match(css, /nav\[aria-label="Editors column actions"\]\s*\{[^}]*flex-wrap:\s*nowrap;/);
  assert.match(css, /nav\[aria-label="Editors column actions"\] button\s*\{[^}]*width:\s*24px;[^}]*height:\s*24px;/);
  assert.match(css, /button:focus-visible\s*\{[^}]*outline:/);
});
