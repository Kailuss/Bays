import * as vscode from 'vscode';

const FOCUS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];
// Public enumeration retains creation order after native group movement.
const orderedGroups = () => [...vscode.window.tabGroups.all].sort((a, b) => a.viewColumn - b.viewColumn);

async function focusGroup(target: vscode.TabGroup) {
  const ordinal = FOCUS[target.viewColumn - 1];
  if (!ordinal || !vscode.window.tabGroups.all.includes(target)) { throw new Error('Unsupported or changed group position.'); }
  await vscode.commands.executeCommand(`workbench.action.focus${ordinal}EditorGroup`);
  if (vscode.window.tabGroups.activeTabGroup !== target) { throw new Error('Native focus did not reach the expected group; no lock or split was requested.'); }
}

/** Validate command ordinals against a single-window horizontal native layout. */
async function flatGroups() {
  const groups = orderedGroups();
  const layout = await vscode.commands.executeCommand<{ orientation: number; groups: { size?: number; groups?: unknown[] }[] }>('vscode.getEditorLayout');
  // A lone group has no split direction; the host can report either orientation.
  if (!layout || (groups.length > 1 && layout.orientation !== 0) || layout.groups.length !== groups.length
    || layout.groups.some(g => g.groups) || groups.some((g, i) => g.viewColumn !== i + 1)
    || orderedGroups().some((g, i) => g !== groups[i])) {
    throw new Error('Requires one horizontal editor row in one window; no native group action was performed.');
  }
  return groups;
}

/** Explicit load: append one identifiable empty split without reusing adjacent content. */
export async function createFreshNativeGroup(): Promise<vscode.TabGroup> {
  const before = await flatGroups();
  if (!before.length || before.length >= 8) { throw new Error('No supported position for a fresh editor group.'); }
  await focusGroup(before[before.length - 1]);
  const focused = orderedGroups();
  if (focused.length !== before.length
    || before.some((group, index) => focused[index] !== group || group.viewColumn !== index + 1)) {
    throw new Error('Layout changed before creating the split.');
  }
  await vscode.commands.executeCommand('workbench.action.newGroupRight');
  const after = orderedGroups();
  const created = after.filter(group => !before.includes(group));
  if (after.length !== before.length + 1 || created.length !== 1
    || after[after.length - 1] !== created[0] || created[0].viewColumn !== after.length
    || created[0].tabs.length || vscode.window.tabGroups.activeTabGroup !== created[0]
    || before.some((group, index) => after[index] !== group || group.viewColumn !== index + 1)) {
    throw new Error('Native group creation could not be identified; no group was renamed or closed.');
  }
  return created[0];
}

/** Bays owns lock/unlock only on explicit toggles; no original-lock inference or pin edits. */
export async function setOwnedNativeGroupLock(target: vscode.TabGroup, locked: boolean) {
  const groups = await flatGroups();
  if (!groups.includes(target)) { throw new Error('Native group identity expired; refresh Editors and retry.'); }
  await focusGroup(target);
  if (vscode.window.tabGroups.all.length !== groups.length
    || orderedGroups().some((g, i) => g !== groups[i] || g.viewColumn !== i + 1)) {
    throw new Error('Layout changed before locking; no native lock was requested.');
  }
  await vscode.commands.executeCommand(locked ? 'workbench.action.lockEditorGroup' : 'workbench.action.unlockEditorGroup');
}

/** Explicit native actions only. Never run during activation or restoration. */
export function registerNativeGroups(
  context: vscode.ExtensionContext,
  setLabel: (column: number, label: string) => Promise<void>,
  refresh: () => void,
) {
  let creating = false;
  context.subscriptions.push(vscode.commands.registerCommand('bays.createEditorGroup', async () => {
    if (creating) { return; }
    creating = true;
    try {
      const source = vscode.window.tabGroups.activeTabGroup;
      const before = orderedGroups();
      const name = await vscode.window.showInputBox({
        prompt: 'Create a new empty native editor split at the far right',
        placeHolder: 'Group name (remembered in this workspace)',
        validateInput: value => !value.trim() || value.trim().length > 60 ? 'Enter a name (1–60 characters)' : undefined,
      });
      if (!name?.trim() || name.trim().length > 60) { return; }
      const checked = await flatGroups();
      if (checked.length !== before.length || checked.some((g, i) => g !== before[i])
        || vscode.window.tabGroups.activeTabGroup !== source) {
        throw new Error('Group changed while naming; retry when stable.');
      }
      // Append so existing column-keyed names/locks never change owners.
      await focusGroup(checked[checked.length - 1]);
      if (vscode.window.tabGroups.all.length !== before.length
        || orderedGroups().some((g, i) => g !== before[i] || g.viewColumn !== i + 1)) {
        throw new Error('Layout changed before creating the split.');
      }
      await vscode.commands.executeCommand('workbench.action.newGroupRight');
      const created = vscode.window.tabGroups.all.filter(g => !before.includes(g));
      if (created.length !== 1 || vscode.window.tabGroups.activeTabGroup !== created[0]
        || created[0].tabs.length !== 0 || before.some(g => !vscode.window.tabGroups.all.includes(g))) {
        throw new Error('Native group creation could not be identified; no group was renamed or closed.');
      }
      await setLabel(created[0].viewColumn, name.trim());
      refresh();
    } catch (error) {
      await vscode.window.showWarningMessage(`Editors groups: ${error instanceof Error ? error.message : String(error)}`);
    } finally { creating = false; }
  }));
}
