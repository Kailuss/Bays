import * as vscode from 'vscode';

const PANEL_TYPE = 'mainThreadWebview-bays.editorsPanel';
const FOCUS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth'];
interface ColumnWidth { share: number; column: number; count: number; sizes?: number[]; pixels?: number; total?: number }
interface FlatLayout { orientation: number; groups: { size: number }[] }
const WIDTH_KEY = 'editorsColumn.width.v1';
const BOOKMARK_KEY = 'editorsColumn.bookmark.v1';
const EXCLUSIVE_KEY = 'editorsColumn.exclusive.v1';

/** User-owned column repair. Never closes/reopens a live editor or starts a process. */
export function registerEditorsColumn(context: vscode.ExtensionContext, getPanel: () => vscode.WebviewPanel | undefined) {
  let pending: Promise<void> = Promise.resolve();
  let disposed = false;
  let enabled = false;
  let exclusiveGroup: vscode.TabGroup | undefined;
  let resumeExclusive = context.workspaceState.get<boolean>(EXCLUSIVE_KEY) === true;
  let resumeTopology: { group: vscode.TabGroup; column: number }[] | undefined;
  let routing = false;
  let repairing = false;
  let sizing = false;
  let widthArmed = false;
  let widthTopology: { group: vscode.TabGroup; column: number }[] | undefined;
  let topologyInvalid = false;
  let lastFocusedGroup = vscode.window.tabGroups.activeTabGroup;
  let lastFocusAt = Date.now();
  let focusEpoch = 0;
  let observedWidth = false;
  let widthCandidate: string | undefined;
  let constrainedContainer: { total: number; layout: string } | undefined;
  let width = context.workspaceState.get<ColumnWidth>(WIDTH_KEY);
  // Legacy width is a one-time fallback; automatic tracking must not replace it.
  let bookmark = context.workspaceState.get<ColumnWidth>(BOOKMARK_KEY) ?? width;
  let intentEpoch = 0;
  async function preserveLegacyBookmark() {
    if (bookmark && !context.workspaceState.get<ColumnWidth>(BOOKMARK_KEY)) {
      await context.workspaceState.update(BOOKMARK_KEY, bookmark);
    }
  }
  const automaticWidth = vscode.workspace?.getConfiguration('bays').get<boolean>('autoRememberEditorsWidth', true) ?? false;
  const status = vscode.window.createStatusBarItem();
  const version = context.extension.packageJSON.version as string;
  status.command = 'bays.repairEditorsColumn';
  function updateStatus() {
    const source = group();
    if (enabled && source !== exclusiveGroup) { enabled = false; }

    const unwanted = source?.tabs.filter(t => !isPanel(t)).length ?? 0;
    status.text = `Editors ${version}: ${unwanted ? 'Repair column' : enabled ? 'exclusive' : 'repair to enable'}`;
    status.tooltip = `Running Bays ${version}; column ${source?.viewColumn ?? 'closed'}; native lock ${enabled ? 'requested by repair' : 'not requested'}; latest width ${width && Number.isFinite(width.share) ? (width.share * 100).toFixed(1) + '%' : 'not set'} of editor region; Remember bookmark ${bookmark && Number.isFinite(bookmark.share) ? (bookmark.share * 100).toFixed(1) + '%' : 'not set'}; sizing ${topologyInvalid ? 'suspended — Remember again' : widthArmed ? 'armed' : 'not armed'}; ${unwanted} other tab(s). Click to repair live tabs without reopening.`;
    status.show();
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
  async function rememberWidth(explicit = true) {
    const source = group();
    const layout = await readFlat();
    if (!source || !layout || group() !== source) { throw new Error('Width memory supports one horizontal row of editor groups only; no layout was changed.'); }
    const total = layout.groups.reduce((sum, g) => sum + g.size, 0);
    width = { share: layout.groups[source.viewColumn - 1].size / total, column: source.viewColumn, count: layout.groups.length,
      pixels: layout.groups[source.viewColumn - 1].size, total };
    if (automaticWidth) { width.sizes = layout.groups.map(g => g.size / total); }
    if (explicit) { bookmark = width; await context.workspaceState.update(BOOKMARK_KEY, bookmark); }
    else { await preserveLegacyBookmark(); }
    await context.workspaceState.update(WIDTH_KEY, width);
    widthArmed = true;
    topologyInvalid = false;
    constrainedContainer = undefined;
    widthTopology = membership();
    updateStatus();
  }
  async function observeWidth() {
    if (disposed || sizing || repairing || routing || topologyInvalid || Date.now() - lastFocusAt < 700) { return; }
    const source = group();
    if (!source) { return; }
    const active = vscode.window.tabGroups.activeTabGroup;
    const epoch = focusEpoch;
    const members = membership();
    const layout = await readFlat();
    if (disposed || !layout || group() !== source || epoch !== focusEpoch || active !== vscode.window.tabGroups.activeTabGroup) { return; }
    if (resumeExclusive && source.tabs.length === 1 && width?.column === source.viewColumn && width.count === members.length) {
      if (resumeTopology?.length === members.length && members.every((m, i) => m.group === resumeTopology![i].group && m.column === resumeTopology![i].column)) {
        exclusiveGroup = source;
        enabled = true;
        resumeExclusive = false;
        updateStatus();
      } else { resumeTopology = members; }
    }
    if (!automaticWidth) { return; }
    const total = layout.groups.reduce((sum, g) => sum + g.size, 0);
    const share = layout.groups[source.viewColumn - 1].size / total;
    // Resume saved intent once per activation, never across an in-session topology replacement.
    if (!observedWidth && width && width.column === source.viewColumn && width.count === layout.groups.length) {
      observedWidth = true;
      widthTopology = members;
      widthArmed = true;
      await restoreWidth();
      updateStatus();
      return;
    }
    observedWidth = true;
    // Available editor-region changes are host/container layout, not sash intent.
    // Preserve the last chosen pixels; retain legacy fraction-only compatibility.
    if (widthArmed && width?.total && width.pixels && width.column === source.viewColumn
      && width.count === layout.groups.length && Math.abs(width.total - total) > .01
      && constrainedContainer?.total !== total) {
      const intended = width;
      constrainedContainer = { total, layout: JSON.stringify(layout) };
      sizing = true;
      try {
        await restoreWidth();
        const applied = await readFlat();
        const now = membership();
        if (!applied || disposed || width !== intended || epoch !== focusEpoch || group() !== source
          || now.length !== members.length || now.some((m, i) => m.group !== members[i].group
            || m.column !== members[i].column || m.tabs.length !== members[i].tabs.length
            || m.tabs.some((tab, j) => tab !== members[i].tabs[j]))) { return; }
        if (Math.abs(applied.groups[source.viewColumn - 1].size - intended.pixels!) > Math.min(2, total * .002)) {
          constrainedContainer = { total, layout: JSON.stringify(applied) };
          return;
        }
        const appliedTotal = applied.groups.reduce((n, g) => n + g.size, 0);
        await preserveLegacyBookmark();
        width = { share: applied.groups[source.viewColumn - 1].size / appliedTotal,
          column: source.viewColumn, count: applied.groups.length,
          pixels: applied.groups[source.viewColumn - 1].size, total: appliedTotal,
          sizes: applied.groups.map(g => g.size / appliedTotal) };
        await context.workspaceState.update(WIDTH_KEY, width);
        updateStatus();
        constrainedContainer = undefined;
      }
      finally { sizing = false; }
      widthCandidate = undefined;
      return;
    }
    const candidate = JSON.stringify(layout);
    if (constrainedContainer?.total === total && constrainedContainer.layout === candidate) { return; }
    if (candidate !== widthCandidate) { widthCandidate = candidate; return; }
    const sizes = layout.groups.map(g => g.size / total);
    if (widthArmed && width && Math.abs(width.share - share) < .0001
      && width.sizes?.length === sizes.length && sizes.every((s, i) => Math.abs(s - width!.sizes![i]) < .0001)) { return; }
    const latest = await readFlat();
    const now = membership();
    if (disposed || !latest || JSON.stringify(latest) !== candidate || epoch !== focusEpoch || group() !== source
      || now.length !== members.length || now.some((m, i) => m.group !== members[i].group || m.column !== members[i].column)) { return; }
    await preserveLegacyBookmark();
    width = { share, column: source.viewColumn, count: layout.groups.length, sizes,
      pixels: layout.groups[source.viewColumn - 1].size, total };
    constrainedContainer = undefined;
    await context.workspaceState.update(WIDTH_KEY, width);
    widthTopology = members;
    widthArmed = true;
    updateStatus();
  }
  function checkWidthTopology() {
    const current = membership();
    if (widthTopology && (current.length !== widthTopology.length || current.some((m, i) =>
      m.group !== widthTopology![i].group || m.column !== widthTopology![i].column))) {
      topologyInvalid = true;
      widthArmed = false;
    }
    return current;
  }
  async function restoreWidth(explicit = false) {
    const refuse = (reason: string) => { if (explicit) { throw new Error(reason); } };
    const current = checkWidthTopology();
    if (topologyInvalid) { return refuse('Sizing is suspended after groups changed. Click Remember Width in the current layout before restoring; no layout was changed.'); }
    widthTopology ??= current;
    const saved = explicit ? bookmark : width;
    const source = group();
    if (!saved || !source || !Number.isFinite(saved.share) || saved.share <= 0 || saved.share >= 1
      || source.viewColumn !== saved.column || vscode.window.tabGroups.all.length !== saved.count) { return refuse('No remembered width matches this Editors column. Click Remember Width in a horizontal editor row first.'); }
    const members = membership();
    const layout = await readFlat();
    if (!layout || layout.groups.length !== saved.count || group() !== source) { return refuse('Restore Width requires the remembered horizontal editor row; no layout was changed.'); }
    const total = layout.groups.reduce((sum, g) => sum + g.size, 0);
    const index = saved.column - 1;
    const share = saved.pixels && Number.isFinite(saved.pixels) && saved.pixels > 0 && saved.pixels < total
      ? saved.pixels / total : saved.share;
    const savedSizes = automaticWidth && (!saved.total || Math.abs(saved.total - total) < .01) && saved.sizes?.length === layout.groups.length
      && saved.sizes.every(s => Number.isFinite(s) && s > 0)
      && Math.abs(saved.sizes.reduce((sum, s) => sum + s, 0) - 1) < .0001
      && Math.abs(saved.sizes[index] - saved.share) < .0001 ? saved.sizes : undefined;
    if (Math.abs(layout.groups[index].size / total - share) < .0001
      && (!savedSizes || savedSizes.every((s, i) => Math.abs(layout.groups[i].size / total - s) < .0001))) {
      if (explicit) { await activateBookmark(saved, current, layout); }
      return;
    }
    const remaining = total - layout.groups[index].size;
    let adjusted: FlatLayout = { ...layout, groups: layout.groups.map((g, i) => ({ ...g,
      size: i === index ? total * share : g.size * total * (1 - share) / remaining,
    })) };
    if (savedSizes) {
      adjusted = { ...layout, groups: savedSizes.map(size => ({ size: size * total })) };
    }
    // A second read rejects concurrent resizes; identity snapshots reject tab/group changes.
    const latest = await readFlat();
    const now = membership();
    if (disposed || !latest || JSON.stringify(latest) !== JSON.stringify(layout) || now.length !== members.length
      || now.some((m, i) => m.group !== members[i].group || m.column !== members[i].column
        || m.tabs.length !== members[i].tabs.length || m.tabs.some((t, j) => t !== members[i].tabs[j]))) { return refuse('Layout changed during Restore Width; retry when stable.'); }
    await vscode.commands.executeCommand('vscode.setEditorLayout', adjusted);
    if (explicit) {
      const applied = await readFlat();
      const after = membership();
      const sum = applied?.groups.reduce((n, g) => n + g.size, 0) ?? 0;
      const expectedTotal = adjusted.groups.reduce((n, g) => n + g.size, 0);
      if (!applied || disposed || group() !== source || after.length !== members.length
        || after.some((m, i) => m.group !== members[i].group || m.column !== members[i].column
          || m.tabs.length !== members[i].tabs.length || m.tabs.some((t, j) => t !== members[i].tabs[j]))
        || applied.groups.some((g, i) => Math.abs(g.size / sum - adjusted.groups[i].size / expectedTotal) > .002)) {
        return refuse('Restore Width could not reach the bookmark because of native minimum constraints or a concurrent layout change. The bookmark was kept; latest sizing intent was not replaced.');
      }
      await activateBookmark(saved, members, applied);
    }
  }
  async function activateBookmark(saved: ColumnWidth, members: ReturnType<typeof membership>, applied: FlatLayout) {
    const total = applied.groups.reduce((n, g) => n + g.size, 0);
    width = { ...saved, share: applied.groups[saved.column - 1].size / total,
      ...(saved.pixels ? { pixels: applied.groups[saved.column - 1].size, total } : {}),
      ...(automaticWidth ? { sizes: applied.groups.map(g => g.size / total) } : {}) };
    widthTopology = members;
    widthArmed = true;
    observedWidth = true;
    widthCandidate = undefined;
    lastFocusAt = Date.now();
    await preserveLegacyBookmark();
    await context.workspaceState.update(WIDTH_KEY, width);
    updateStatus();
    void vscode.window.showInformationMessage(`Editors width restored to ${(saved.share * 100).toFixed(1)}% of the editor region.`);
  }
  async function centre() {
    const source = group();
    const members = membership();
    let layout = await readFlat();
    if (!source || !layout || layout.groups.length !== 3) {
      throw new Error('Centre Editors supports three horizontal groups in one window; no tabs were moved.');
    }
    const latest = await readFlat();
    const now = membership();
    if (!latest || JSON.stringify(latest) !== JSON.stringify(layout) || group() !== source
      || now.length !== members.length || now.some((m, i) => m.group !== members[i].group
        || m.column !== members[i].column || m.tabs.length !== members[i].tabs.length
        || m.tabs.some((t, j) => t !== members[i].tabs[j]))) {
      throw new Error('Layout changed while centring; retry when stable.');
    }
    const total = layout.groups.reduce((sum, g) => sum + g.size, 0);
    // Capture intent before focus: a native minimum-width activation can expand it.
    const intendedWidth = widthArmed && !topologyInvalid && width?.column === source.viewColumn
      && width.count === layout.groups.length ? width.pixels ?? total * width.share : Infinity;
    // Bound by the pre-focus native width too: a recent smaller manual size or
    // changed editor region must not be widened from an older armed fraction.
    const compactWidth = Math.min(layout.groups[source.viewColumn - 1].size, intendedWidth, 220);
    const moved = source.viewColumn !== 2;
    if (moved) {
      const wasExclusive = enabled && exclusiveGroup === source;
      const originalColumn = source.viewColumn;
      await focus(source);
      await vscode.commands.executeCommand(originalColumn < 2
        ? 'workbench.action.moveActiveEditorGroupRight' : 'workbench.action.moveActiveEditorGroupLeft');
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
    const currentTotal = layout.groups.reduce((sum, g) => sum + g.size, 0);
    const stable = await readFlat();
    const finalMembers = membership();
    if (!stable || JSON.stringify(stable) !== JSON.stringify(layout) || group() !== source || Number(source.viewColumn) !== 2
      || finalMembers.length !== members.length || members.some(old => !finalMembers.some(current => current.group === old.group
        && current.tabs.length === old.tabs.length && current.tabs.every((tab, i) => tab === old.tabs[i])))) {
      throw new Error('Layout changed before final centring; no stale sizes were applied.');
    }
    // Centre is also the explicit compact action: do not retain an oversized
    // remembered pane, or widen a pane that is already smaller than the target.
    const middle = compactWidth;
    const side = (currentTotal - middle) / 2;
    await vscode.commands.executeCommand('vscode.setEditorLayout', { ...layout,
      groups: [{ size: side }, { size: middle }, { size: side }] });
    if (automaticWidth || moved) { await rememberWidth(false); }
  }
  async function focus(target: vscode.TabGroup) {
    const ordinal = FOCUS[target.viewColumn - 1];
    if (!ordinal || !vscode.window.tabGroups.all.includes(target)) { throw new Error('Group changed; run Repair Editors Column again.'); }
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
    if (!source) { throw new Error('Open Movable Editors first, then run Repair Editors Column.'); }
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
    resumeExclusive = false;
    await context.workspaceState.update(EXCLUSIVE_KEY, true);
    updateStatus();
  }
  async function revealPanel() {
    const panel = getPanel();
    if (!panel || panel.visible) { return; }
    const layout = await readFlat();
    const members = membership();
    const active = vscode.window.tabGroups.activeTabGroup;
    if (disposed || getPanel() !== panel || panel.visible) { return; }
    const unchanged = () => {
      const now = membership();
      return !disposed && getPanel() === panel && active === vscode.window.tabGroups.activeTabGroup
        && now.length === members.length && now.every((m, i) => m.group === members[i].group
          && m.column === members[i].column && m.tabs.length === members[i].tabs.length
          && m.tabs.every((tab, j) => tab === members[i].tabs[j]));
    };
    sizing = true;
    try {
      // Native reveal can expand even a same-active minimum-width group. Fence
      // observation for this owned operation; visibility is its completion event.
      const visible = await new Promise<boolean>(resolve => {
        const finish = (value: boolean) => { changed.dispose(); closed.dispose(); resolve(value); };
        const changed = panel.onDidChangeViewState(() => { if (panel.visible) { finish(true); } });
        const closed = panel.onDidDispose(() => finish(false));
        try { panel.reveal(undefined, true); }
        catch (error) { changed.dispose(); closed.dispose(); throw error; }
      });
      if (!visible || !layout || !unchanged()) { return; }
      const revealed = await readFlat();
      const latest = await readFlat();
      if (!revealed || !latest || !unchanged() || JSON.stringify(revealed) !== JSON.stringify(latest)
        || revealed.groups.length !== layout.groups.length) { return; }
      // Restore the current pixel geometry, not an older saved fraction. The
      // sidebar already changed the available region before the reveal began.
      if (JSON.stringify(latest) !== JSON.stringify(layout)) {
        await vscode.commands.executeCommand('vscode.setEditorLayout', layout);
      }
      widthCandidate = undefined;
    } finally { sizing = false; }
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
  updateStatus();
  context.subscriptions.push(
    status,
    vscode.window.tabGroups.onDidChangeTabs(() => changed()),
    vscode.window.tabGroups.onDidChangeTabGroups(() => {
      checkWidthTopology();
      const active = vscode.window.tabGroups.activeTabGroup;
      const focusChanged = active !== lastFocusedGroup;
      if (focusChanged) { focusEpoch++; lastFocusAt = Date.now(); widthCandidate = undefined; }
      lastFocusedGroup = active;
      changed(focusChanged);
      if (focusChanged && widthArmed && width && !sizing && !repairing) {
        sizing = true;
        const queuedIntent = intentEpoch;
        void enqueue(async () => { try { if (queuedIntent === intentEpoch) { await restoreWidth(); } } finally { sizing = false; } });
      }
    }),
    vscode.commands.registerCommand('bays.centreEditors', () => enqueue(centre)),
    vscode.commands.registerCommand('bays.rememberEditorsWidth', () => { intentEpoch++; return enqueue(() => rememberWidth()); }),
    vscode.commands.registerCommand('bays.restoreEditorsWidth', () => { intentEpoch++; return enqueue(() => restoreWidth(true)); }),
    vscode.commands.registerCommand('bays.repairEditorsColumn', () => enqueue(async () => {
      repairing = true;
      try { await repair(); } finally { repairing = false; updateStatus(); }
    })),
    { dispose() { disposed = true; } },
  );
  if (automaticWidth || resumeExclusive) {
    let observing = false;
    const observer = setInterval(() => {
      if (observing || disposed || (!automaticWidth && !resumeExclusive)) { return; }
      observing = true;
      void enqueue(async () => { try { await observeWidth(); } finally { observing = false; } });
    }, 250);
    observer.unref();
    context.subscriptions.push({ dispose() { clearInterval(observer); } });
  }
  return { revealPanel: () => enqueue(revealPanel), whenIdle: () => pending, refresh: updateStatus,
    diagnostics: () => ({ enabled, resumeExclusive, topologyInvalid, automaticWidth, sourceColumn: group()?.viewColumn, width }) };
}
