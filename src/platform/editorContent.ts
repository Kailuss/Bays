import * as vscode from 'vscode';

/** User-requested new content belongs outside the dedicated Editors list. */
export async function createEditorContent(kind: 'file' | 'terminal'): Promise<void> {
  const target = vscode.window.tabGroups.all.find(group => !group.tabs.some(tab =>
    tab.input instanceof vscode.TabInputWebview && tab.input.viewType === 'mainThreadWebview-bays.editorsPanel'));
  const viewColumn = target?.viewColumn ?? vscode.ViewColumn.Beside;
  if (kind === 'terminal') {
    vscode.window.createTerminal({ location: { viewColumn } }).show();
  } else if (kind === 'file') {
    const document = await vscode.workspace.openTextDocument({ language: 'plaintext', content: '' });
    await vscode.window.showTextDocument(document, { viewColumn, preview: false });
  }
}
