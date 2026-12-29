import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import { GroupCustomizationService } from './GroupCustomizationService';
import { createFreshNativeGroup } from '../../platform/nativeGroups';

const STORAGE_KEY = 'bays.savedGroups.v1';
export type SavedGroup = {
  id: string; name: string; groupName: string; uris: string[]; skipped: number;
};

/** Workspace-local file references only: never editor contents or agent sessions. */
export class SavedGroupService {
  private busy = false;
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly customization: GroupCustomizationService,
    private readonly refresh: () => void,
  ) {}

  list(): SavedGroup[] {
    const stored = this.context.workspaceState.get<unknown>(STORAGE_KEY);
    if (!Array.isArray(stored)) { return []; }
    const ids = new Set<string>();
    return stored.slice(0, 100).flatMap((value: unknown) => {
      if (!value || typeof value !== 'object') { return []; }
      const s = value as Partial<SavedGroup>;
      if (typeof s.id !== 'string' || !/^[a-f0-9-]{36}$/.test(s.id) || ids.has(s.id)
        || typeof s.name !== 'string' || !s.name.trim() || s.name.length > 60
        || typeof s.groupName !== 'string' || s.groupName.length > 60
        || !Number.isSafeInteger(s.skipped) || s.skipped! < 0
        || !Array.isArray(s.uris) || s.uris.length > 500
        || !s.uris.every(uri => this.isFileUri(uri))) { return []; }
      ids.add(s.id);
      return [{ id: s.id, name: s.name, groupName: s.groupName, uris: [...s.uris], skipped: s.skipped! }];
    });
  }

  private isFileUri(value: unknown): value is string {
    if (typeof value !== 'string' || value.length > 16384) { return false; }
    try {
      const uri = vscode.Uri.parse(value, true);
      return uri.scheme === 'file' && uri.path.startsWith('/') && !uri.query && !uri.fragment;
    } catch { return false; }
  }

  async save(groupId?: number): Promise<SavedGroup | undefined> {
    if (this.busy) { return; }
    this.busy = true;
    try {
      const groups = vscode.window.tabGroups.all.filter(g => g.tabs.some(t =>
        !(t.input instanceof vscode.TabInputWebview && t.input.viewType.includes('bays.editorsPanel'))));
      const group = groupId === undefined
        ? (await vscode.window.showQuickPick(groups.map(g => ({
          label: this.customization.get(g.viewColumn)?.label ?? `Group ${g.viewColumn}`, group: g,
        })), { title: 'Save Named Group: choose source group' }))?.group
        : groups.find(g => g.viewColumn === groupId);
      if (!group) { return; }
      const name = await vscode.window.showInputBox({ title: 'Save Named Group',
        value: this.customization.get(group.viewColumn)?.label ?? '',
        prompt: 'Save file references in native order (not unsaved contents or terminal/agent sessions)',
        validateInput: value => !value.trim() || value.trim().length > 60 ? 'Enter a name (1–60 characters)' : undefined });
      if (name === undefined || !name.trim() || name.trim().length > 60) { return; }
      const uris = group.tabs.flatMap(tab => tab.input instanceof vscode.TabInputText
        && this.isFileUri(tab.input.uri.toString()) ? [tab.input.uri.toString()] : []);
      if (group.tabs.length > 500 || this.list().length >= 100) {
        void vscode.window.showWarningMessage('Saved group limit reached (100 sets, 500 items per group).'); return;
      }
      const saved: SavedGroup = { id: randomUUID(), name: name.trim(),
        groupName: this.customization.get(group.viewColumn)?.label ?? name.trim(),
        uris, skipped: group.tabs.length - uris.length };
      await this.context.workspaceState.update(STORAGE_KEY, [...this.list(), saved]);
      void vscode.window.showInformationMessage(`Saved “${saved.name}”: ${uris.length} file references; ${saved.skipped} unsupported items skipped. Unsaved contents are not saved.`);
      return saved;
    } finally { this.busy = false; }
  }

  async manage(): Promise<void> {
    if (this.busy) { return; }
    this.busy = true;
    try {
      const sets = this.list();
      if (!sets.length) { void vscode.window.showInformationMessage('No saved groups in this workspace.'); return; }
      const expected = JSON.stringify(sets);
      const unchanged = (): boolean => {
        if (JSON.stringify(this.list()) === expected) { return true; }
        void vscode.window.showWarningMessage('Saved groups changed while the picker was open. Start Manage Saved Groups again.');
        return false;
      };
      const pick = await vscode.window.showQuickPick(sets.map(set => ({
        label: set.name, description: `${set.uris.length} files · ${set.id}`, id: set.id,
      })), { title: 'Manage Saved Groups: choose snapshot' });
      const selected = sets.find(set => set.id === pick?.id);
      if (!selected || !unchanged()) { return; }
      const action = await vscode.window.showQuickPick([
        { label: 'Rename snapshot label', action: 'rename' },
        { label: 'Update from a live group…', action: 'update' },
        { label: 'Delete saved snapshot…', action: 'delete' },
      ], { title: `Manage “${selected.name}”` });
      if (!action || !unchanged()) { return; }
      if (action?.action === 'rename') {
        const name = await vscode.window.showInputBox({ title: 'Rename Saved Snapshot', value: selected.name,
          prompt: 'Snapshot label only; loaded native group name stays unchanged.',
          validateInput: value => !value.trim() || value.trim().length > 60 ? 'Enter a name (1–60 characters)' : undefined });
        if (name === undefined || !name.trim() || name.trim().length > 60 || !unchanged()) { return; }
        await this.context.workspaceState.update(STORAGE_KEY, sets.map(set => set.id === selected.id ? { ...set, name: name.trim() } : set));
      } else if (action?.action === 'update') {
        const groups = vscode.window.tabGroups.all.filter(g => g.tabs.some(t =>
          !(t.input instanceof vscode.TabInputWebview && t.input.viewType.includes('bays.editorsPanel'))));
        const candidates = groups.map(group => ({ group, column: group.viewColumn,
          label: this.customization.get(group.viewColumn)?.label,
          tabs: group.tabs.map(tab => ({ tab, input: tab.input,
            uri: tab.input instanceof vscode.TabInputText ? tab.input.uri.toString() : undefined })),
        }));
        const pick = await vscode.window.showQuickPick(candidates.map(candidate => ({
          label: candidate.label ?? `Group ${candidate.column}`,
          description: `Native column ${candidate.column}`, candidate,
        })), { title: 'Update Saved Snapshot: choose live source group' });
        const captured = pick?.candidate;
        if (!captured || !candidates.includes(captured) || !unchanged()) { return; }
        const source = captured.group;
        const sourceUnchanged = (): boolean => {
          if (vscode.window.tabGroups.all.includes(source) && source.viewColumn === captured.column
            && this.customization.get(source.viewColumn)?.label === captured.label
            && source.tabs.length === captured.tabs.length
            && source.tabs.every((tab, i) => tab === captured.tabs[i].tab && tab.input === captured.tabs[i].input
              && (tab.input instanceof vscode.TabInputText ? tab.input.uri.toString() : undefined) === captured.tabs[i].uri)) { return true; }
          void vscode.window.showWarningMessage('Live source group changed or is unavailable. Start Manage Saved Groups again.');
          return false;
        };
        if (!sourceUnchanged()) { return; }
        const uris = source.tabs.flatMap(tab => tab.input instanceof vscode.TabInputText
          && this.isFileUri(tab.input.uri.toString()) ? [tab.input.uri.toString()] : []);
        if (source.tabs.length > 500) {
          void vscode.window.showWarningMessage('Saved group limit reached (500 items per group).'); return;
        }
        const skipped = source.tabs.length - uris.length;
        const accept = await vscode.window.showWarningMessage(
          `Replace “${selected.name}” with ${uris.length} file references; ${skipped} unsupported items skipped? Unsaved contents are not saved. Snapshot label and loaded native group name stay unchanged. No live tabs are moved.`,
          { modal: true }, 'Update Snapshot');
        if (accept !== 'Update Snapshot' || !unchanged() || !sourceUnchanged()) { return; }
        await this.context.workspaceState.update(STORAGE_KEY, sets.map(set => set.id === selected.id ? { ...set, uris, skipped } : set));
      } else if (action?.action === 'delete') {
        const accept = await vscode.window.showWarningMessage(
          `Delete “${selected.name}” (${selected.id})? Removes the saved snapshot only, never files or live editors.`,
          { modal: true }, 'Delete Snapshot');
        if (accept !== 'Delete Snapshot' || !unchanged()) { return; }
        await this.context.workspaceState.update(STORAGE_KEY, sets.filter(set => set.id !== selected.id));
      }
    } finally { this.busy = false; }
  }

  async load(): Promise<{ opened: number; skipped: number; failed: number } | undefined> {
    if (this.busy) { return; }
    this.busy = true;
    try {
      const sets = this.list();
      if (!sets.length) { void vscode.window.showInformationMessage('No saved groups in this workspace.'); return; }
      const pick = await vscode.window.showQuickPick(sets.map(set => ({ label: set.name,
        description: `${set.uris.length} files · ${set.skipped} unsupported skipped`, set })),
      { title: 'Load Saved Group into a NEW editor group' });
      if (!pick) { return; }
      const target = pick.set.uris.length ? await createFreshNativeGroup() : undefined;
      let opened = 0, failed = 0;
      const validateTarget = () => {
        if (!target || !vscode.window.tabGroups.all.includes(target)
          || vscode.window.tabGroups.all.some(group => group !== target && group.viewColumn === target.viewColumn)) {
          throw new Error('Saved load target group changed or is unavailable; no unrelated group was renamed.');
        }
      };
      // Open text documents, not generic URI commands: stored data cannot execute a command.
      for (const uri of pick.set.uris) {
        let doc: vscode.TextDocument;
        try { doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(uri, true)); }
        catch { failed++; continue; }
        validateTarget();
        try {
          const editor = await vscode.window.showTextDocument(doc, {
            viewColumn: target!.viewColumn, preview: false, preserveFocus: false,
          });
          if (editor.viewColumn !== target!.viewColumn) { throw new Error('Saved file opened outside the new group.'); }
          opened++;
        } catch { failed++; }
      }
      if (target !== undefined) {
        validateTarget();
        await this.customization.setLabel(target.viewColumn, pick.set.groupName);
        this.refresh();
      }
      void vscode.window.showInformationMessage(`Loaded “${pick.set.name}”: ${opened} files; ${pick.set.skipped} unsupported skipped; ${failed} unavailable files. No terminal or agent processes started.`);
      return { opened, skipped: pick.set.skipped, failed };
    } finally { this.busy = false; }
  }
}
