import * as vscode from 'vscode';

const PANEL_TYPE = 'mainThreadWebview-bays.editorsPanel';
const FOCUS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];
interface FlatLayout { orientation: number; groups: { size: number }[] }

/** Native manual sizing, with one guarded pixel-width correction after content-group removal. */
export function registerEditorsColumn(context: vscode.ExtensionContext, getPanel: () => vscode.WebviewPanel | undefined) {
  let pending: Promise<void> = Promise.resolve();
  let disposed = false;
  let enabled = false;
  let exclusiveGroup: vscode.TabGroup | undefined;
  let routing = false;
  let repairing = false;
  let lastFocusedGroup = vscode.window.tabGroups.activeTabGroup;
  const status = vscode.window.createStatusBarItem();
  const version = context.extension.packageJSON.version as string;
  function updateStatus() {
    const source = group();
    if (source !== exclusiveGroup) { exclusiveGroup = source; enabled = !!source; }
    status.text = `Editors ${version}: ${enabled ? 'exclusive' : 'native sizing'}`;
    status.tooltip = `Running Bays ${version}; column ${source?.viewColumn ?? 'closed'}; native manual sizing; ${source?.tabs.filter(t => !isPanel(t)).length ?? 0} other tab(s).`;
    status.show();
  }
  function refresh() {
    // Attach adopts only the exact host-supplied panel; no focus/layout/tab writes.
    exclusiveGroup = group();
    enabled = !!exclusiveGroup;
    updateStatus();
  }
  const group = () => vscode.window.tabGroups.all.find(g => g.viewColumn === getPanel()?.viewColumn
    && g.tabs.some(isPanel));
  function isPanel(tab: vscode.Tab): boolean {
    return tab.input instanceof vscode.TabInputWebview && tab.input.viewType === PANEL_TYPE;
  }
  const enqueue = (work: () => Promise<void>) => {
    pending = pending.then(async () => { if (!disposed) { await work(); } }).catch(error => {
      // A no-button notification resolves only when dismissed; it must never
      // hold the shared command/observer queue hostage.
      void vscode.window.showWarningMessage(`Editors column: ${error instanceof Error ? error.message : String(error)}`);
    });
    return pending;
  };
  async function readFlat(): Promise<FlatLayout | undefined> {
    const value = await vscode.commands.executeCommand<FlatLayout>('vscode.getEditorLayout');
    if (!value || value.orientation !== 0 || !Array.isArray(value.groups)
      || value.groups.length < 2 || value.groups.length !== vscode.window.tabGroups.all.length
      || [...vscode.window.tabGroups.all].sort((a, b) => a.viewColumn - b.viewColumn).some((g, i) => g.viewColumn !== i + 1)
      || value.groups.some(g => !g || 'groups' in g || !Number.isFinite(g.size) || g.size <= 0)) { return undefined; }
    return value;
  }
  function membership() {
    return [...vscode.window.tabGroups.all].sort((a, b) => a.viewColumn - b.viewColumn)
      .map(g => ({ group: g, column: g.viewColumn, tabs: [...g.tabs] }));
  }
  function unchanged(before: ReturnType<typeof membership>) {
    const now = membership();
    return !disposed && now.length === before.length && now.every((m, i) => m.group === before[i].group
      && m.column === before[i].column && m.tabs.length === before[i].tabs.length
      && m.tabs.every((tab, j) => tab === before[i].tabs[j]));
  }
  type Geometry = { source: vscode.TabGroup; members: vscode.TabGroup[]; pixels: number; total: number; sizes: number[] };
  let geometry: Geometry | undefined;
  let geometryEpoch = 0;
  let correctingRemoval = false;
  async function captureGeometry() {
    if (correctingRemoval || disposed) { return; }
    const epoch = geometryEpoch, source = group(), members = membership();
    const layout = await readFlat();
    if (!source || !layout || source.tabs.some(tab => !isPanel(tab))) { return; }
    const latest = await readFlat();
    if (correctingRemoval || epoch !== geometryEpoch || group() !== source || !unchanged(members)
      || JSON.stringify(latest) !== JSON.stringify(layout)) { return; }
    geometry = { source, members: members.map(m => m.group), pixels: layout.groups[source.viewColumn - 1].size,
      total: layout.groups.reduce((n, g) => n + g.size, 0), sizes: layout.groups.map(g => g.size) };
  }
  function minimumFocusExpanded() {
    const saved = geometry;
    if (!saved || saved.pixels > 220 || correctingRemoval || repairing
      || vscode.window.tabGroups.activeTabGroup !== saved.source) { return; }
    const epoch = ++geometryEpoch;
    correctingRemoval = true;
    void enqueue(async () => {
      try {
        const source = group(), members = membership(), layout = await readFlat();
        if (!layout || source !== saved.source || source.tabs.some(tab => !isPanel(tab))
          || members.length !== saved.members.length || members.some((m, i) => m.group !== saved.members[i])) { return; }
        const index = source.viewColumn - 1, total = layout.groups.reduce((n, g) => n + g.size, 0);
        // Native expandView grows the focused group and clamps every neighbour to its minimum.
        // Do not interpret ordinary sash changes or other layouts as that signature.
        if (Math.abs(total - saved.total) > 2 || layout.groups[index].size <= saved.pixels + 1
          || layout.groups.some((g, i) => i !== index && Math.abs(g.size - 220) > 1)) { return; }
        const latest = await readFlat();
        if (epoch !== geometryEpoch || group() !== source || !unchanged(members)
          || JSON.stringify(latest) !== JSON.stringify(layout)) { return; }
        await vscode.commands.executeCommand('vscode.setEditorLayout', { orientation: 0,
          groups: saved.sizes.map(size => ({ size })) });
      } finally {
        correctingRemoval = false;
        await captureGeometry();
      }
    });
  }
  function contentGroupsRemoved(event: vscode.TabGroupChangeEvent) {
    if (!event.closed.length) { return; }
    const saved = geometry;
    geometry = undefined;
    const epoch = ++geometryEpoch;
    if (!saved || repairing || correctingRemoval || event.opened.length || event.closed.includes(saved.source)
      || !event.closed.every(g => saved.members.includes(g))) { return; }
    correctingRemoval = true;
    void enqueue(async () => {
      try {
        const members = membership(), source = group();
        const expected = saved.members.filter(g => !event.closed.includes(g));
        const layout = await readFlat();
        if (!layout || source !== saved.source || members.length !== expected.length
          || members.some((m, i) => m.group !== expected[i]) || source.tabs.some(tab => !isPanel(tab))) { return; }
        const total = layout.groups.reduce((n, g) => n + g.size, 0), index = source.viewColumn - 1;
        const remaining = total - layout.groups[index].size;
        // A simultaneous window/sidebar resize is not the native freed-space redistribution.
        if (Math.abs(total - saved.total) > 2 || remaining <= 0 || saved.pixels >= total
          || Math.abs(layout.groups[index].size - saved.pixels) <= 1) { return; }
        const latest = await readFlat();
        if (epoch !== geometryEpoch || group() !== source || !unchanged(members)
          || JSON.stringify(latest) !== JSON.stringify(layout)) { return; }
        // Exactly one correction for a verified removal; never focus, recreate tabs, or run a width timer.
        await vscode.commands.executeCommand('vscode.setEditorLayout', { ...layout,
          groups: layout.groups.map((g, i) => ({ size: i === index ? saved.pixels : g.size * (total - saved.pixels) / remaining })) });
      } finally {
        correctingRemoval = false;
        await captureGeometry();
      }
    });
  }
  async function initializeNewColumn() {
    const panel = getPanel();
    if (!panel || disposed) { return; }
    // createWebviewPanel can return before the public tab/group model publishes it.
    // Wait only for this new panel; disposal cancels without replaying a layout.
    if (!group()) {
      const ready = await new Promise<boolean>(resolve => {
        let finished = false;
        const cleanup: vscode.Disposable[] = [];
        const finish = (value: boolean) => {
          if (finished) { return; }
          finished = true;
          cleanup.forEach(item => item.dispose());
          resolve(value);
        };
        const check = () => {
          if (disposed || getPanel() !== panel) { finish(false); }
          else if (group()) { finish(true); }
        };
        cleanup.push(vscode.window.tabGroups.onDidChangeTabs(check),
          vscode.window.tabGroups.onDidChangeTabGroups(check), panel.onDidChangeViewState(check),
          panel.onDidDispose(() => finish(false)));
        context.subscriptions.push({ dispose() { finish(false); } });
        check();
      });
      if (!ready) { return; }
    }
    refresh();
    const source = group();
    const members = membership();
    const layout = await readFlat();
    if (!source || !layout || source.tabs.length !== 1 || !isPanel(source.tabs[0])) { return; }
    const latest = await readFlat();
    if (!latest || group() !== source || !unchanged(members) || JSON.stringify(latest) !== JSON.stringify(layout)) { return; }
    const total = layout.groups.reduce((sum, g) => sum + g.size, 0);
    const index = source.viewColumn - 1;
    const pixels = Math.min(240, layout.groups[index].size);
    const remaining = total - layout.groups[index].size;
    if (remaining <= 0 || pixels === layout.groups[index].size) { return; }
    await vscode.commands.executeCommand('vscode.setEditorLayout', { ...layout,
      groups: layout.groups.map((g, i) => ({ size: i === index ? pixels : g.size * (total - pixels) / remaining })) });
  }
  async function centre() {
    const source = group();
    let members = membership();
    let layout = await readFlat();
    let normalized = false;
    const chosenWidth = layout?.groups[(source?.viewColumn ?? 1) - 1]?.size;
    if (!source) { throw new Error('Open Movable Editors first.'); }
    if (!layout || layout.groups.length !== 3) {
      // Explicit Centre normalizes the grid; passive width restoration never does.
      const raw = await vscode.commands.executeCommand<{ orientation: number; groups: unknown[] }>('vscode.getEditorLayout');
      const leaves = (value: unknown): number => {
        if (!value || typeof value !== 'object') { return 0; }
        if (!('groups' in value)) { return 'size' in value && typeof value.size === 'number' && value.size > 0 ? 1 : 0; }
        if (!Array.isArray(value.groups) || !value.groups.length) { return 0; }
        const counts = value.groups.map(leaves);
        return counts.every(count => count > 0) ? counts.reduce((sum, count) => sum + count, 0) : 0;
      };
      if (!raw || ![0, 1].includes(raw.orientation) || members.length > FOCUS.length || leaves(raw) !== members.length
        || members.some((item, index) => item.column !== index + 1)) {
        throw new Error('Centre requires one local editor grid with unambiguous native group identities.');
      }
      const stable = await vscode.commands.executeCommand('vscode.getEditorLayout');
      const current = membership();
      if (JSON.stringify(stable) !== JSON.stringify(raw) || group() !== source || current.length !== members.length
        || current.some((item, index) => item.group !== members[index].group || item.tabs.length !== members[index].tabs.length
          || item.tabs.some((tab, i) => tab !== members[index].tabs[i]))) {
        throw new Error('Layout changed while preparing Centre; no layout was applied.');
      }
      await vscode.commands.executeCommand('vscode.setEditorLayout', { orientation: 0,
        groups: Array.from({ length: Math.max(3, members.length) }, () => ({ size: 1 })) });
      layout = await readFlat();
      if (!layout || group() !== source) { throw new Error('Native grid normalization did not settle; retry Centre.'); }
      members = membership();
      normalized = true;
    }
    const latest = await readFlat();
    const now = membership();
    if (!latest || JSON.stringify(latest) !== JSON.stringify(layout) || group() !== source
      || now.length !== members.length || now.some((m, i) => m.group !== members[i].group
        || m.column !== members[i].column || m.tabs.length !== members[i].tabs.length
        || m.tabs.some((t, j) => t !== members[i].tabs[j]))) {
      throw new Error('Layout changed while centring; retry when stable.');
    }
    // Capture before moving/focusing; native activation may expand a minimum-sized group.
    const total = layout.groups.reduce((sum, g) => sum + g.size, 0);
    const preservedWidth = chosenWidth ?? Math.min(240, total / 3);
    const moved = source.viewColumn !== 2;
    if (moved) {
      const wasExclusive = enabled && exclusiveGroup === source;
      const originalColumn = source.viewColumn;
      for (let step = 0; step < Math.abs(originalColumn - 2); step++) {
        await focus(source);
        await vscode.commands.executeCommand(originalColumn < 2
          ? 'workbench.action.moveActiveEditorGroupRight' : 'workbench.action.moveActiveEditorGroupLeft');
      }
      for (let tries = 0; tries < 40 && (Number(source.viewColumn) !== 2 || group() !== source); tries++) {
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      const movedMembers = membership();
      if (Number(source.viewColumn) !== 2 || group() !== source || movedMembers.length !== members.length
        || members.some(old => !movedMembers.some(current => current.group === old.group
          && current.tabs.length === old.tabs.length && current.tabs.every((tab, i) => tab === old.tabs[i])))) {
        throw new Error('Native group movement did not settle safely; no tabs were closed or recreated.');
      }
      layout = await readFlat();
      if (!layout) { throw new Error('Layout changed during native group movement; retry Centre.'); }
      if (wasExclusive) { enabled = true; exclusiveGroup = source; }
    }
    if (layout.groups.length > 3) {
      // VS Code merges surplus content groups into the right-hand content group.
      // Keep Editors second before reducing; never close/recreate live editors.
      await vscode.commands.executeCommand('vscode.setEditorLayout', { orientation: 0, groups: [{ size: 1 }, { size: 1 }, { size: 1 }] });
      layout = await readFlat();
      if (!layout || layout.groups.length !== 3 || group() !== source || Number(source.viewColumn) !== 2) {
        throw new Error('Native content consolidation did not settle; no stale sizes were applied.');
      }
      members = membership();
    }
    if (normalized && source.tabs.some(tab => !isPanel(tab))) {
      await repair();
      layout = await readFlat();
      if (!layout || group() !== source) { throw new Error('Layout changed during content separation.'); }
      members = membership();
    }
    const currentTotal = layout.groups.reduce((sum, g) => sum + g.size, 0);
    const stable = await readFlat();
    const finalMembers = membership();
    if (!stable || JSON.stringify(stable) !== JSON.stringify(layout) || group() !== source || Number(source.viewColumn) !== 2
      || finalMembers.length !== members.length || members.some(old => !finalMembers.some(current => current.group === old.group
        && current.tabs.length === old.tabs.length && current.tabs.every((tab, i) => tab === old.tabs[i])))) {
      throw new Error('Layout changed before final centring; no stale sizes were applied.');
    }
    const middle = preservedWidth < currentTotal ? preservedWidth : Math.min(240, currentTotal / 3);
    const side = (currentTotal - middle) / 2;
    await vscode.commands.executeCommand('vscode.setEditorLayout', { ...layout,
      groups: [{ size: side }, { size: middle }, { size: side }] });
  }
  async function focus(target: vscode.TabGroup) {
    const ordinal = FOCUS[target.viewColumn - 1];
    if (!ordinal || !vscode.window.tabGroups.all.includes(target)) { throw new Error('Group changed; retry when stable.'); }
    await vscode.commands.executeCommand(`workbench.action.focus${ordinal}EditorGroup`);
    if (vscode.window.tabGroups.activeTabGroup !== target) { throw new Error('Native focus did not reach the expected group; no editor was moved.'); }
  }
  async function move(tab: vscode.Tab, target: vscode.TabGroup) {
    const source = tab.group;
    if (vscode.window.tabGroups.activeTabGroup !== source || source.activeTab !== tab
      || !source.tabs.includes(tab) || !vscode.window.tabGroups.all.includes(target)) {
      throw new Error('Editor selection changed; no editor was moved.');
    }
    await vscode.commands.executeCommand('moveActiveEditor', { to: 'position', by: 'group', value: target.viewColumn });
    if (source.tabs.includes(tab)) { throw new Error('Native editor move did not complete; no close/reopen fallback was attempted.'); }
  }
  async function repair() {
    const source = group();
    if (!source) { throw new Error('Open Movable Editors first.'); }
    if (!await readFlat() || group() !== source) {
      throw new Error('Repair requires one horizontal editor row in one window; ambiguous group ordinals were not used.');
    }
    const target = vscode.window.tabGroups.all.find(g => g !== source && g.viewColumn < source.viewColumn)
      ?? vscode.window.tabGroups.all.find(g => g !== source);
    if (!target) { throw new Error('Create a content split first; repair will not rebuild your layout.'); }
    getPanel()?.reveal(source.viewColumn, false);
    await focus(source);
    // No groupId is guessed from viewColumn. Lock the verified active group.
    await vscode.commands.executeCommand('workbench.action.lockEditorGroup');
    for (const tab of [...source.tabs].filter(t => !isPanel(t))) {
      if (group() !== source || !source.tabs.includes(tab)) { throw new Error('Column changed during repair; retry when the layout is stable.'); }
      await focus(source);
      const index = source.tabs.indexOf(tab);
      await vscode.commands.executeCommand('workbench.action.openEditorAtIndex', index);
      await move(tab, target);
    }
    getPanel()?.reveal(source.viewColumn, false);
    await focus(source);
    exclusiveGroup = source;
    enabled = true;
    updateStatus();
  }
  async function revealPanel() {
    const panel = getPanel();
    if (!panel || panel.visible) { return; }
    // Reveal does not replay any saved or pre-reveal grid. Native sizing stays authoritative.
    await new Promise<boolean>(resolve => {
      const finish = (value: boolean) => { changed.dispose(); closed.dispose(); resolve(value); };
      const changed = panel.onDidChangeViewState(() => { if (panel.visible) { finish(true); } });
      const closed = panel.onDidDispose(() => finish(false));
      try { panel.reveal(undefined, true); }
      catch (error) { changed.dispose(); closed.dispose(); throw error; }
    });
  }
  const changed = (focusIntent = false) => {
    updateStatus();
    if (!enabled || routing || repairing) { return; }
    const source = group();
    const tab = source?.activeTab;
    if (!source || !tab || vscode.window.tabGroups.activeTabGroup !== source) { return; }
    if (isPanel(tab)) {
      if (focusIntent && source.tabs.some(candidate => !isPanel(candidate))) {
        routing = true;
        void enqueue(async () => {
          try {
            if (group() !== source || vscode.window.tabGroups.activeTabGroup !== source) { return; }
            repairing = true;
            await repair();
          } finally { repairing = false; routing = false; updateStatus(); }
        });
      }
      return;
    }
    const target = vscode.window.tabGroups.all.find(g => g !== source && g.viewColumn < source.viewColumn)
      ?? vscode.window.tabGroups.all.find(g => g !== source);
    if (!target) { return; }
    routing = true;
    void enqueue(async () => {
      try {
        if (!await readFlat()) { return; }
        if (vscode.window.tabGroups.activeTabGroup !== source || source.activeTab !== tab || !source.tabs.includes(tab)) { return; }
        // Native moveActiveEditor moves selectedEditors, not only activeTab.
        // Opening the existing index clears inactiveSelection without reopening the input.
        await vscode.commands.executeCommand('workbench.action.openEditorAtIndex', source.tabs.indexOf(tab));
        await move(tab, target);
      } finally { routing = false; updateStatus(); }
    });
  };
  refresh();
  context.subscriptions.push(
    status,
    vscode.window.tabGroups.onDidChangeTabs(() => changed()),
    vscode.window.tabGroups.onDidChangeTabGroups(event => {
      contentGroupsRemoved(event);
      const active = vscode.window.tabGroups.activeTabGroup;
      const focusChanged = active !== lastFocusedGroup;
      lastFocusedGroup = active;
      if (focusChanged && !event.closed.length && !event.opened.length) { minimumFocusExpanded(); }
      changed(focusChanged);
    }),
    vscode.commands.registerCommand('bays.centreEditors', () => enqueue(centre)),
    { dispose() { disposed = true; } },
  );
  return { revealPanel: () => enqueue(revealPanel), whenIdle: () => pending, refresh,
    initializeNewColumn: () => enqueue(initializeNewColumn),
    observeGeometry: () => correctingRemoval ? pending : enqueue(captureGeometry),
    ensureExclusive: () => enqueue(async () => {
      repairing = true;
      try { await repair(); } finally { repairing = false; updateStatus(); }
    }),
    diagnostics: () => ({ enabled, sourceColumn: group()?.viewColumn, sizing: 'native' }) };
}
