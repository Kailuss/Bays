import * as vscode from 'vscode';

/** A passive Activity Bar view: only an explicit command opens confirmation. */
export function registerReloadWindow(context: vscode.ExtensionContext): void {
  let pending = false;
  context.subscriptions.push(
    vscode.window.createTreeView<vscode.TreeItem>('bays.reloadLauncher', {
      treeDataProvider: { getChildren: () => [], getTreeItem: item => item },
    }),
    vscode.commands.registerCommand('bays.reloadWindow', async () => {
      if (pending) { return; }
      pending = true;
      try {
        const choice = await vscode.window.showWarningMessage('Reload this VS Code window?', {
          modal: true,
          detail: 'Unsaved edits and running Claude, Hermes or other extensions may be interrupted. Save your work and wait for active tasks to finish before reloading.',
        }, 'Reload Window');
        if (choice === 'Reload Window') {
          await vscode.commands.executeCommand('workbench.action.reloadWindow');
        }
      } finally {
        pending = false;
      }
    }),
  );
}
