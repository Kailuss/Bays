import { BayStateService } from '../core/BayStateService';
import * as vscode from 'vscode';
import { BayHelpers } from '../../models/BayHelpers';
import { Bay }    from '../../models/Bay';
import { Logger }          from '../../platform/logger';

/**
 * Por qué NO se ha movido una bay a otro grupo.
 *
 * Se devuelve el motivo y no un `false`, porque un drop que no mueve nada tiene
 * que poder decir por qué: los cuatro rechazos de política se veían todos igual
 * —el bloque animándose de vuelta a su sitio— y uno de ellos, el grupo de origen
 * BLOQUEADO, es asimétrico por dirección, así que se lee como que el arrastre
 * funciona hacia un lado y está roto hacia el otro.
 *
 * `null` es que se movió, que es la respuesta que no lleva motivo.
 */
export type MoveRefusal = 'no-bay' | 'variant' | 'pinned' | 'locked' | 'no-group' | 'failed';

/**
 * Dragging a visible row relocates exactly one live native tab. Native tab
 * events reconcile the result; no separate panel ordering is stored.
 * Cross-group moves retain the upstream pinned/locked-group safeguards.
 * 
 * @see services/ui/AGENT.md for detailed patterns
 */
export class BayDragDropService {
  constructor(private readonly stateService: BayStateService) {}

  /** Select one existing native input; activation alone retains native multiselection. */
  private async selectOne(tab: vscode.Tab, activate: () => Promise<void>): Promise<() => void> {
    const group = tab.group;
    const input = tab.input;
    // Native state updates can replace the input wrapper without replacing its
    // resource or owning Tab. Keep identity guards on the Tab and input meaning.
    const sameInput = () => {
      const current = tab.input;
      if (current === input) { return true; }
      if (!current || !input || Object.getPrototypeOf(current) !== Object.getPrototypeOf(input)) { return false; }
      if (current instanceof vscode.TabInputText || current instanceof vscode.TabInputNotebook
        || current instanceof vscode.TabInputCustom) {
        return current.uri.toString() === (input as typeof current).uri.toString();
      }
      if (current instanceof vscode.TabInputTextDiff || current instanceof vscode.TabInputNotebookDiff) {
        const original = input as typeof current;
        return current.original.toString() === original.original.toString()
          && current.modified.toString() === original.modified.toString();
      }
      if (current instanceof vscode.TabInputWebview) {
        return current.viewType === (input as vscode.TabInputWebview).viewType;
      }
      // Terminal inputs carry no resource fields; the captured Tab is their seat.
      return current instanceof vscode.TabInputTerminal;
    };
    const groups = vscode.window.tabGroups.all.map(g => ({ group: g, column: g.viewColumn }));
    const valid = () => groups.length === vscode.window.tabGroups.all.length
      && groups.every((item, i) => vscode.window.tabGroups.all[i] === item.group && item.group.viewColumn === item.column)
      && sameInput() && tab.group === group && group.tabs.includes(tab)
      && vscode.window.tabGroups.activeTabGroup === group && group.activeTab === tab;
    await activate();
    if (!valid()) { throw new Error('Drag source activation changed; no editor was moved.'); }
    await vscode.commands.executeCommand('workbench.action.openEditorAtIndex', group.tabs.indexOf(tab));
    if (!valid()) { throw new Error('Drag selection changed; no editor was moved.'); }
    return () => { if (!valid()) { throw new Error('Drag selection changed before dispatch; no editor was moved.'); } };
  }

  /**
   * Reorders a bay within the same group.
   * @param sourceBayId - ID of the bay being moved
   * @param targetBayId - ID of the bay being dropped on
   * @param insertPosition - 'before' to insert before, 'after' to insert after
   * @returns true if reordering was successful, false if blocked by restrictions
   */
  async reorderWithinGroup(
    sourceBayId: string,
    targetBayId: string,
    insertPosition: 'before' | 'after',
  ): Promise<boolean> {
    const sourceBay = this.stateService.getBayById(sourceBayId);
    const targetBay = this.stateService.getBayById(targetBayId);

    if (!sourceBay || !targetBay) { return false; }
    if (sourceBay.state.groupId !== targetBay.state.groupId) { return false; }
    if (this.stateService.getGroup(sourceBay.state.groupId)?.isLocked) { return false; }

    const tab = BayHelpers.findNativeTab(sourceBay.metadata, sourceBay.state);
    const targetTab = BayHelpers.findNativeTab(targetBay.metadata, targetBay.state);
    if (!tab || !targetTab || tab.group !== targetTab.group) { return false; }
    try {
      const validateSelection = await this.selectOne(tab, () => sourceBay.activate());
      if (!tab.group.tabs.includes(targetTab)) { return false; }
      // Recompute positions after activation; native tab order may have changed.
      const from = tab.group.tabs.indexOf(tab);
      let to = tab.group.tabs.indexOf(targetTab) + (insertPosition === 'after' ? 1 : 0);
      if (from < to) { to--; }
      if (from === to) { return false; }
      validateSelection();
      await vscode.commands.executeCommand('moveActiveEditor', { to: 'position', by: 'tab', value: to + 1 });
      return true;
    } catch { return false; }
  }

  /**
   * Moves a bay from one group to another.
   * @param sourceBayId - ID of the bay being moved
   * @param targetGroupId - ID of target group
   * @param targetBayId - ID of the bay being dropped on (optional)
   * @param insertPosition - 'before' or 'after' if targetBayId specified
   * @returns true if move was successful
   */
  async moveBetweenGroups(
    sourceBayId: string,
    targetGroupId: number,
    targetBayId?: string,
    insertPosition: 'before' | 'after' = 'before',
  ): Promise<MoveRefusal | null> {
    const sourceBay = this.stateService.getBayById(sourceBayId);
    // Los dos rechazos de este metodo que no decian nada, dichos: un drop que no
    // mueve nada se ve igual que uno que no ha ocurrido, y los otros dos motivos
    // —una variante, un grupo bloqueado— ya se leen en el canal.
    if (!sourceBay) {
      Logger.warn('[DragDrop] Blocked: no bay with id ' + sourceBayId);
      return 'no-bay';
    }


    // Restriction: pinned bays cannot be moved
    if (sourceBay.state.isPinned) {
      Logger.log('[DragDrop] Blocked: bay is pinned');
      return 'pinned';
    }

    // Restriction: a locked group doesn't let its bays leave, which is what the
    // lock says and all it has to say. It used to be argued from the mechanics —
    // a move closed the bay in the source and reopened it in the target, so it
    // was a back door to the close button the lock takes away — and that stopped
    // being true when the move became a relocation of the live tab. The
    // restriction did not: taking a bay out of a locked group is taking it out.
    // Reordering inside a locked group is also refused by reorderWithinGroup.
    const sourceGroup = this.stateService.getGroup(sourceBay.state.groupId);
    if (sourceGroup?.isLocked) {
      Logger.log('[DragDrop] Blocked: source group is locked');
      return 'locked';
    }

    const targetGroup = this.stateService.getGroup(targetGroupId);
    if (targetGroup?.isLocked) { return 'locked'; }
    if (!targetGroup) {
      Logger.warn('[DragDrop] Blocked: no group ' + targetGroupId
        + ' (open: ' + this.stateService.getGroups().map(g => g.id).join(', ') + ')');
      return 'no-group';
    }

    // If there's a specific target, check restrictions
    if (targetBayId) {
      const targetBay = this.stateService.getBayById(targetBayId);
      if (targetBay && targetBay.state.isPinned) {
        Logger.log('[DragDrop] Blocked: target bay is pinned');
        return 'pinned';
      }
    }

    // One visible row is one live native tab. Do not move hidden variant clusters.
    try {
      const targetBay = targetBayId ? this.stateService.getBayById(targetBayId) : undefined;
      const tab = BayHelpers.findNativeTab(sourceBay.metadata, sourceBay.state);
      const destination = BayHelpers.nativeGroup(targetGroupId);
      const targetTab = targetBay ? BayHelpers.findNativeTab(targetBay.metadata, targetBay.state) : undefined;
      if (!tab || !destination || destination === tab.group
        || (targetBayId && (!targetTab || targetTab.group !== destination))) { return 'failed'; }
      const validateSelection = await this.selectOne(tab, () => sourceBay.activate());
      if (!vscode.window.tabGroups.all.includes(destination) || destination.viewColumn !== targetGroupId
        || (targetTab && !destination.tabs.includes(targetTab))) { return 'failed'; }
      const previous = [...destination.tabs];
      const source = tab.group;
      validateSelection();
      await BayHelpers.moveActiveEditorToGroup(destination.viewColumn);
      const added = destination.tabs.filter(t => !previous.includes(t));
      const moved = added[0];
      if (source.tabs.includes(tab) || !vscode.window.tabGroups.all.includes(destination)
        || added.length !== 1 || destination.tabs.length !== previous.length + 1
        || previous.some(t => !destination.tabs.includes(t))
        || vscode.window.tabGroups.activeTabGroup !== destination || destination.activeTab !== moved) { return 'failed'; }
      if (targetTab) {
        const validateMoved = await this.selectOne(moved, async () => undefined);
        if (!destination.tabs.includes(targetTab)) { return 'failed'; }
        const tabs = destination.tabs;
        let to = tabs.indexOf(targetTab) + (insertPosition === 'after' ? 1 : 0);
        if (tabs.indexOf(moved) < to) { to--; }
        validateMoved();
        await vscode.commands.executeCommand('moveActiveEditor', { to: 'position', by: 'tab', value: to + 1 });
      }
      return null;
    } catch (error) {
      Logger.error('[BayDragDrop] Failed to move bay between groups:', error);
      return 'failed';
    }
  }

  /**
   * Checks if a drop is valid.
   * @param sourceBayId - Bay being dragged
   * @param targetBayId - Bay being dropped on
   * @returns true if drop is valid
   */
  canDrop(sourceBayId: string, targetBayId: string): boolean {
    const sourceBay = this.stateService.getBayById(sourceBayId);
    const targetBay = this.stateService.getBayById(targetBayId);

    if (!sourceBay || !targetBay) { return false; }

    if (this.stateService.getGroup(sourceBay.state.groupId)?.isLocked
      || this.stateService.getGroup(targetBay.state.groupId)?.isLocked) { return false; }
    // Pinned bays cannot be moved
    if (sourceBay.state.isPinned) { return false; }

    // Cannot drop over pinned bays
    if (targetBay.state.isPinned) { return false; }

    return true;
  }

  /**
   * Finds the index of the last pinned bay in an array of bays.
   * @returns Index of last pinned bay, or -1 if no pinned bays
   */
  private findLastPinnedIndex(bays: Bay[]): number {
    let lastIndex = -1;
    for (let i = 0; i < bays.length; i++) {
      if (bays[i].state.isPinned) {
        lastIndex = i;
      }
    }
    return lastIndex;
  }
}
