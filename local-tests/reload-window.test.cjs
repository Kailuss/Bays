const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const vm = require('node:vm');
const esbuild = require('esbuild');

function adapter() {
  const file = path.join(root, 'src/platform/reloadWindow.ts');
  assert.ok(fs.existsSync(file), 'safe Reload Window native-API adapter is missing');
  const callbacks = new Map();
  const calls = [];
  const prompts = [];
  const visibility = [];
  const views = [];
  let answer;
  const disposable = { dispose() {} };
  const context = { subscriptions: [] };
  const vscode = {
    commands: {
      registerCommand(id, fn) { callbacks.set(id, fn); return disposable; },
      async executeCommand(...args) { calls.push(args); },
    },
    window: {
      createTreeView(id, options) {
        views.push({ id, options });
        return { ...disposable, onDidChangeVisibility(fn) { visibility.push(fn); return disposable; } };
      },
      async showWarningMessage(...args) { prompts.push(args); return typeof answer === 'function' ? answer() : answer; },
    },
  };
  const output = esbuild.buildSync({ entryPoints: [file], bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false });
  const module = { exports: {} };
  vm.runInNewContext(output.outputFiles[0].text, { module, exports: module.exports, require(id) {
    assert.equal(id, 'vscode', 'adapter must not read storage, spawn processes or load other dependencies');
    return vscode;
  } });
  module.exports.registerReloadWindow(context);
  return { callbacks, calls, prompts, visibility, views, context, setAnswer(value) { answer = value; } };
}

test('explicit Reload Window click opens modal warning; Cancel or dismissal never reloads', async () => {
  const host = adapter();
  const click = host.callbacks.get('bays.reloadWindow');
  assert.equal(typeof click, 'function');
  for (const answer of [undefined, 'Cancel']) {
    host.setAnswer(answer);
    await click();
    assert.equal(host.calls.length, 0);
  }
  assert.equal(host.prompts.length, 2);
  const [message, options, accept] = host.prompts[0];
  assert.equal(message, 'Reload this VS Code window?');
  assert.equal(options.modal, true);
  assert.match(options.detail, /[Uu]nsaved edits/);
  assert.match(options.detail, /Claude/);
  assert.match(options.detail, /Hermes/);
  assert.match(options.detail, /extensions/);
  assert.match(options.detail, /interrupt/);
  assert.equal(accept, 'Reload Window');
});

test('confirmation dispatches exactly the native reload command once', async () => {
  const host = adapter();
  host.setAnswer('Reload Window');
  await host.callbacks.get('bays.reloadWindow')();
  assert.deepEqual(host.calls, [['workbench.action.reloadWindow']]);
});

test('activation and restored/repeated view visibility never prompt or reload', async () => {
  for (let restart = 0; restart < 3; restart++) {
    const host = adapter();
    assert.equal(host.views[0].id, 'bays.reloadLauncher');
    assert.equal(host.views.length, 1);
    assert.equal(host.context.subscriptions.length, 2);
    const provider = host.views[0].options.treeDataProvider;
    assert.equal((await provider.getChildren()).length, 0);
    const item = {};
    assert.equal(provider.getTreeItem(item), item);
    for (const visible of [true, false, true, true]) {
      for (const callback of host.visibility) { await callback({ visible }); }
    }
    assert.equal(host.visibility.length, 0, 'no visibility handler can replay reload on restore');
    assert.equal(host.prompts.length, 0);
    assert.equal(host.calls.length, 0);
    for (const subscription of host.context.subscriptions) { subscription.dispose(); }
    assert.equal(host.calls.length, 0);
  }
});

test('rapid duplicate clicks cannot queue confirmations or duplicate native reload', async () => {
  const host = adapter();
  let confirm;
  host.setAnswer(() => new Promise(resolve => { confirm = resolve; }));
  const click = host.callbacks.get('bays.reloadWindow');
  const first = click();
  const duplicate = click();
  assert.equal(host.prompts.length, 1);
  assert.equal(host.calls.length, 0);
  confirm('Reload Window');
  await Promise.all([first, duplicate]);
  assert.deepEqual(host.calls, [['workbench.action.reloadWindow']]);
  host.setAnswer(undefined);
  await click();
  assert.equal(host.prompts.length, 2, 'guard is cleared after completion');
});

test('extension activation registers the passive reload adapter', () => {
  const source = fs.readFileSync(path.join(root, 'src/extension.ts'), 'utf8');
  assert.match(source, /import \{ registerReloadWindow \} from '\.\/platform\/reloadWindow';/);
  assert.match(source, /registerReloadWindow\(context\);/);
});

test('left Activity Bar Reload Window opens a view with an explicit safe button', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(process.env.BAYS_EXTENSION_PATH || root, 'package.json'), 'utf8'));
  const container = manifest.contributes.viewsContainers.activitybar.find(item => item.id === 'bays-reload');
  assert.ok(container, 'dedicated Reload Window Activity Bar container is missing');
  assert.equal(container.title, 'Reload Window');
  assert.ok(fs.existsSync(path.join(process.env.BAYS_EXTENSION_PATH || root, container.icon)));
  assert.equal(manifest.contributes.views['bays-reload'][0].id, 'bays.reloadLauncher');
  const welcome = manifest.contributes.viewsWelcome.find(item => item.view === 'bays.reloadLauncher');
  assert.match(welcome.contents, /\[Reload Window…\]\(command:bays.reloadWindow\)/);
  assert.doesNotMatch(welcome.contents, /command:workbench\.action\.reloadWindow/);
  const command = manifest.contributes.commands.find(item => item.command === 'bays.reloadWindow');
  assert.equal(command.title, 'Reload Window…');
  assert.ok(manifest.contributes.menus['view/title'].some(item =>
    item.command === command.command && item.when === 'view == bays.reloadLauncher' && item.group.startsWith('navigation')));
});
