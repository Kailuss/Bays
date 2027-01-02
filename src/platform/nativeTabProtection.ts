import * as vscode from 'vscode';

const KEY = 'bays.nativeStickyLeases.v1';
type Item = { key: string; pinned: boolean };
type Lease = { column: number; items: Item[] };

/** Original sticky state only. No editor contents, reopen or process replacement. */
export class NativeTabProtection {
  private leases: Lease[];
  private readonly live = new Map<vscode.TabGroup, Map<vscode.Tab, boolean>>();
  private readonly liveRecords = new Map<vscode.TabGroup, Lease>();
  private operating = false;

  constructor(private readonly context: vscode.ExtensionContext) {
    const stored = context.workspaceState.get<unknown>(KEY);
    this.leases = Array.isArray(stored) ? stored.filter((value): value is Lease => {
      if (!value || typeof value !== 'object') { return false; }
      const lease = value as Lease;
      return Number.isInteger(lease.column) && lease.column > 0 && lease.column <= 9
        && Array.isArray(lease.items) && lease.items.length <= 500
        && lease.items.every(item => item && typeof item.key === 'string' && item.key.length <= 18000 && typeof item.pinned === 'boolean');
    }) : [];
    // Resolve durable resource metadata once, before native objects can move.
    // Columns alone (and opaque labels) cannot establish recovery ownership.
    for (const lease of this.leases) {
      const keys = lease.items.map(item => item.key);
      const supported = keys.length > 0 && keys.every(key => /^(text|notebook|textDiff|notebookDiff):/.test(key));
      if (!supported || new Set(keys).size !== keys.length) { continue; }
      const groups = vscode.window.tabGroups.all;
      const candidates = groups.filter(group => group.tabs.length === keys.length
        && group.tabs.every(tab => keys.includes(this.key(tab)))
        && new Set(group.tabs.map(tab => this.key(tab))).size === keys.length);
      const group = candidates[0];
      if (candidates.length !== 1 || !group || group.viewColumn !== lease.column
        || this.leases.some(other => other !== lease && other.items.some(item => keys.includes(item.key)))
        || groups.some(other => other !== group && other.tabs.some(tab => keys.includes(this.key(tab))))) { continue; }
      const originals = new Map(lease.items.map(item => [item.key, item.pinned]));
      this.live.set(group, new Map(group.tabs.map(tab => [tab, originals.get(this.key(tab))!])));
      this.liveRecords.set(group, lease);
    }
    const changed = () => {
      if (!this.operating && this.live.size) { void this.persist().catch(() => undefined); }
    };
    context.subscriptions.push(vscode.window.tabGroups.onDidChangeTabs(changed),
      vscode.window.tabGroups.onDidChangeTabGroups(changed));
  }

  private key(tab: vscode.Tab): string {
    const input = tab.input;
    if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputNotebook) {
      return `${input instanceof vscode.TabInputText ? 'text' : 'notebook'}:${input.uri.toString()}`;
    }
    if (input instanceof vscode.TabInputTextDiff || input instanceof vscode.TabInputNotebookDiff) {
      return `${input instanceof vscode.TabInputTextDiff ? 'textDiff' : 'notebookDiff'}:${input.original.toString()}|${input.modified.toString()}`;
    }
    if (input instanceof vscode.TabInputWebview) { return `webview:${input.viewType}:${tab.label}`; }
    return `${input && typeof input === 'object' ? input.constructor.name : 'unknown'}:${tab.label}`;
  }

  private async persist() {
    for (const [group, snapshot] of this.live) {
      const lease = this.liveRecords.get(group)!;
      if (!vscode.window.tabGroups.all.includes(group)) {
        // A same-column replacement is not proof the protected tabs were closed.
        // Retain unresolved metadata rather than transferring or discarding it.
        if (!vscode.window.tabGroups.all.some(current => current.viewColumn === lease.column)) {
          this.leases = this.leases.filter(record => record !== lease);
        }
        this.live.delete(group);
        this.liveRecords.delete(group);
        continue;
      }
      lease.column = group.viewColumn;
      lease.items = [...snapshot].filter(([tab]) => group.tabs.includes(tab))
        .map(([tab, pinned]) => ({ key: this.key(tab), pinned }));
    }
    await this.context.workspaceState.update(KEY, this.leases);
  }

  private snapshot(group: vscode.TabGroup): Map<vscode.Tab, boolean> {
    const live = this.live.get(group);
    if (live) { return live; }
    if (this.leases.some(lease => ![...this.liveRecords.values()].includes(lease))) {
      throw new Error('Saved sticky protection no longer matches an unambiguous supported group; original states were not guessed.');
    }
    const snapshot = new Map<vscode.Tab, boolean>();
    for (const tab of group.tabs) { snapshot.set(tab, tab.isPinned); }
    const seen = new Map<string, boolean>();
    for (const [tab, pinned] of snapshot) {
      const key = this.key(tab);
      if (seen.has(key) && seen.get(key) !== pinned) {
        throw new Error('Duplicate tab labels have different original sticky states; rename them before locking.');
      }
      seen.set(key, pinned);
    }
    this.live.set(group, snapshot);
    const record = { column: group.viewColumn, items: [] };
    this.leases.push(record);
    this.liveRecords.set(group, record);
    return snapshot;
  }

  hasLease(group: vscode.TabGroup): boolean {
    return this.live.has(group) || this.leases.some(lease => ![...this.liveRecords.values()].includes(lease));
  }

  validate(group: vscode.TabGroup): void {
    if (group.tabs.length > 500) { throw new Error('Sticky protection supports at most 500 tabs per group; no tab was changed.'); }
    if (vscode.workspace.getConfiguration('workbench.editor').get('preventPinnedEditorClose') !== 'keyboardAndMouse') {
      throw new Error('Native keyboard/mouse protection requires workbench.editor.preventPinnedEditorClose=keyboardAndMouse; no global setting was changed.');
    }
    this.snapshot(group);
  }

  private async settle(predicate: () => boolean) {
    for (let count = 0; count < 40; count++) {
      if (predicate()) { return; }
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error('Native tab state did not settle; original protection state remains saved.');
  }

  async set(group: vscode.TabGroup, locked: boolean): Promise<void> {
    if (this.operating) { throw new Error('A sticky protection operation is already running.'); }
    if (locked) { this.validate(group); }
    const snapshot = this.snapshot(group);
    const active = group.activeTab;
    this.operating = true;
    try {
      // Write recovery metadata before the first sticky mutation.
      await this.persist();
      for (const [tab, original] of snapshot) {
        if (!group.tabs.includes(tab)) { continue; }
        const pinned = locked || original;
        if (tab.isPinned === pinned) { continue; }
        if (!vscode.window.tabGroups.all.includes(group) || vscode.window.tabGroups.activeTabGroup !== group) {
          throw new Error('Group focus changed; no further tab was modified.');
        }
        await vscode.commands.executeCommand('workbench.action.openEditorAtIndex', group.tabs.indexOf(tab));
        await this.settle(() => group.activeTab === tab);
        if (vscode.window.tabGroups.activeTabGroup !== group || !group.tabs.includes(tab)) {
          throw new Error('Native selection changed; no further tab was modified.');
        }
        await vscode.commands.executeCommand(pinned ? 'workbench.action.pinEditor' : 'workbench.action.unpinEditor');
        await this.settle(() => tab.isPinned === pinned);
      }
      if (!locked) {
        const record = this.liveRecords.get(group);
        this.live.delete(group);
        this.liveRecords.delete(group);
        this.leases = this.leases.filter(lease => lease !== record);
      }
      await this.persist();
    } finally {
      this.operating = false;
      if (active && group.tabs.includes(active) && vscode.window.tabGroups.activeTabGroup === group) {
        await vscode.commands.executeCommand('workbench.action.openEditorAtIndex', group.tabs.indexOf(active));
      }
    }
  }
}
