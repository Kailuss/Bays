import * as vscode from 'vscode';
import { createEditorContent } from '../platform/editorContent';
import { ViewConfiguration }    from '../services/ui/ViewConfiguration';
import { ProductIconService }   from '../services/ui/ProductIconService';
import { AtriaService } from '../services/integration/AtriaService';
import { TIMINGS }              from '../constants/timings';
import { Bay }                  from '../models/Bay';
import { BayGroup, getGroupLabel } from '../models/BayGroup';
import { BayStateService }      from '../services/core/BayStateService';
import { BayIconManager }       from '../services/ui/BayIconManager';
import { CopilotService }       from '../services/integration/CopilotService';
import { BayDragDropService }   from '../services/ui/BayDragDropService';
import type { MoveRefusal }     from '../services/ui/BayDragDropService';
import { FileActionRegistry }   from '../services/registry/FileActionRegistry';
import { Logger }               from '../platform/logger';
import { activeGroupId } from '../platform/activeGroup';
import { bayStateCode }         from '../utils/stateIndicator';
import { groupRequests }        from '../utils/iconDelta';
import { VariantCloser }        from '../services/core/bay/VariantCloser';
import { BaysHtmlBuilder }      from './BaysHtmlBuilder';
import type { PendingIcon, PendingIconRequest } from './html';
import { BayContextMenu }       from './BayContextMenu';
import { GroupActions }         from './GroupActions';
import { VisualGroupService } from '../services/ui/VisualGroupService';
import type {
  WebviewToHostMessage,
  ContextMenuRequestMessage,
  DropBayMessage,
  ShowContextMenuMessage,
  UpdateActiveBayMessage,
  UpdateBayLabelMessage,
  UpdateIconsMessage,
  BayStateChangedMessage,
  RenderMessage,
  ThemeFontMessage,
  ProductIconsMessage,
} from '../shared/protocol';

/**
 * Un handler por cada `type` del protocolo webview→host. El compilador
 * garantiza cobertura total: añadir un mensaje a `WebviewToHostMessage`
 * rompe la compilación hasta que su handler exista aquí.
 */
type MessageHandlers = {
  [K in WebviewToHostMessage['type']]: (
    msg: Extract<WebviewToHostMessage, { type: K }>
  ) => Promise<void>;
};

/**
 * Proveedor del Webview que coordina la vista de pestañas.
 * Gestiona el ciclo de vida del webview, mensajes y eventos.
 * La generación de HTML se delega a `BaysHtmlBuilder`.
 */
export class BaysWebviewProvider implements vscode.WebviewViewProvider { 
  public static readonly viewType = 'bays';

  private _view?: Pick<vscode.WebviewView, 'webview' | 'title'>;
  private _debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private _fullRefreshPending = false;
  /** El cliente ha mandado su `ready`: antes de eso, un postMessage se pierde. */
  private _clientReady = false;
  private readonly htmlBuilder: BaysHtmlBuilder;
  private readonly variantCloser: VariantCloser;
  private readonly contextMenu: BayContextMenu;
  private readonly groupActions: GroupActions;

  constructor(
    private readonly _extensionUri  : vscode.Uri,
    private readonly stateService   : BayStateService,
    private readonly copilotService : CopilotService,
    private readonly iconManager    : BayIconManager,
    private readonly context        : vscode.ExtensionContext,
    private readonly dragDropService: BayDragDropService,
    private readonly fileActionRegistry: FileActionRegistry,
    groupActions: GroupActions,
    private readonly config: ViewConfiguration,
    private readonly productIcons: ProductIconService,
    private readonly atria: AtriaService,
    private readonly isPanel = false,
    private readonly visualGroups?: VisualGroupService,
  ) {
    this.htmlBuilder  = new BaysHtmlBuilder(_extensionUri, iconManager, context, fileActionRegistry);
    this.variantCloser = new VariantCloser(stateService);
    this.contextMenu  = new BayContextMenu(stateService, copilotService);
    this.groupActions = groupActions;
    context.subscriptions.push(
      // Full rebuild on structural changes
      stateService.onDidChangeState(() => this.refresh()),
      // Partial update for lightweight changes (active bay only)
      stateService.onDidChangeStateSilent(() => this.refreshSilent()),
      // Notify bay state changes for animation
      stateService.onDidChangeBayState((bayId: string) => this.notifyBayStateChanged(bayId)),
      // Partial update when a webview's title is rewritten at runtime (Claude Code, …)
      stateService.onDidChangeBayLabel((bayId: string) => this.notifyBayLabelChanged(bayId)),
      // Rebuild when workspace folders change (updates header title)
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.refresh()),
      // The window renamed in Atria, or Atria itself installed or removed —
      // which reloads no window and moves both the panel's title and the sign
      // every path is written with.
      atria.onDidChange(() => this.refresh()),
    );
  }

  //= WEBVIEW LIFECYCLE

  snapshotRows() {
    // Read-only diagnostics must not consume the live client's icon delta ledger.
    const builder = new BaysHtmlBuilder(this._extensionUri, this.iconManager, this.context, this.fileActionRegistry);
    return builder.buildSections({
      groups: this.stateService.getGroups(),
      getBaysInGroup: id => this.stateService.getBaysByGroupId(id),
      showPath: this.config.current().showFilePath,
      copilotReady: this.copilotService.isAvailable(),
    }).sections.flatMap(section => section.bays);
  }

  resolveWebviewView(
    webviewView : vscode.WebviewView,
    _ctx        : vscode.WebviewViewResolveContext,
    _token      : vscode.CancellationToken,
  ): void {
    this.attachWebview(webviewView);
  }

  attachWebview(webviewView: Pick<vscode.WebviewView, 'webview' | 'title'>, onGeometry?: () => void): void {
    this._view = webviewView;

    // Configure webview options
    // localResourceRoots: Allow access to dist/ folder for CSS, JS, and codicons
    const distUri = vscode.Uri.joinPath(this._extensionUri, 'dist');
    
    webviewView.webview.options = {
      enableScripts      : true,
      localResourceRoots : [this._extensionUri, distUri],
    };

    // Frontera de confianza: lo que llega por postMessage es `any`; a partir
    // de aquí todo el dispatch va tipado contra el protocolo compartido.
    webviewView.webview.onDidReceiveMessage(msg => {
      if (msg?.type === 'editorsGeometry') { onGeometry?.(); return; }
      return this.handleMessage(msg as WebviewToHostMessage);
    });

    // Set initial panel title to the workspace name
    webviewView.title = this.isPanel ? 'Editors' : this.getWorkspaceName();

    // El shell se asigna UNA vez y no se vuelve a tocar. Lo que cambia viaja por
    // postMessage; ver `BaysHtmlBuilder.buildShell`.
    webviewView.webview.html = this.htmlBuilder.buildShell(webviewView.webview, this.isPanel);
    this._clientReady = false;

    // No se pinta nada aquí: un mensaje enviado a un webview que todavía no ha
    // registrado su listener se PIERDE, así que el primer pintado cuelga del
    // `ready` del cliente.
  }

  /**
   * Reconstruye el HTML completo y lo envía al webview.
   * Pequeño debounce para evitar repintados repetidos cuando cambian muchos eventos.
   */
  detachWebview(): void {
    this._view = undefined;
    this._clientReady = false;
    if (this._debounceTimer) { clearTimeout(this._debounceTimer); this._debounceTimer = null; }
  }

  refresh(): void {
    if (!this._view || !this._clientReady) { return; }
    this._fullRefreshPending = true;
    if (this._debounceTimer) { clearTimeout(this._debounceTimer); }
    this._debounceTimer = setTimeout(() => {
      this._debounceTimer = null;
      this._fullRefreshPending = false;
      this.render();
    }, TIMINGS.WEBVIEW_REFRESH_DEBOUNCE);
  }

  /**
   * Compone la lista y la manda. Sin debounce: quien lo necesita es `refresh()`.
   */
  private render(): void {
    if (!this._view) { return; }

    const config       = this.config.current();
    const groups       = this.stateService.getGroups();
    const copilotReady = this.copilotService.isAvailable();

    const { sections: nativeSections, icons, pendingIcons } = this.htmlBuilder.buildSections({
      groups,
      getBaysInGroup     : (groupId: number) => this.stateService.getBaysByGroupId(groupId),
      showPath           : config.showFilePath,
      copilotReady,
      enableHoverActions : config.enableHoverActions,
    });

    const sections = this.isPanel && this.visualGroups
      ? this.visualGroups.project(nativeSections, this.stateService.getAllBays(), activeGroupId()) : nativeSections;
    this._view.webview.postMessage({
      type    : 'render',
      sections,
      icons,
      enableDragDrop: config.enableDragDrop,
      compact : config.compactMode,
      showPath: config.showFilePath,
      hoverDelay: config.hoverDelay,
      motion  : config.motion,
      pathSeparator: config.pathSeparator,
    } satisfies RenderMessage);

    // Also update the native VS Code panel title
    this._view.title = this.isPanel ? 'Editors' : this.getWorkspaceName();

    // Resolve icons that missed the cache in parallel and patch them in
    // (first paint isn't blocked on disk I/O — rows render with a placeholder)
    void this.patchIcons(pendingIcons);
  }

  /**
   * El cliente ha cargado. Es el único momento en que se sabe que hay alguien
   * escuchando, así que es de aquí de donde cuelgan el primer pintado y el
   * `@font-face` del tema.
   */
  private handleReady(): void {
    this._clientReady = true;
    // A client that just loaded holds no icon dictionary, whatever the last one
    // was sent: the first render carries all of it.
    this.htmlBuilder.forgetSentIcons();
    this.render();
    void this.sendThemeFont();
    void this.sendProductIcons();
  }

  /**
   * El tema de iconos de PRODUCTO, que el shell manda vacío.
   *
   * Va por su propio `<style>` y no por el del tema de ficheros: aquél se
   * reasigna entero en cada cambio de tema de iconos, y dos escritores sobre el
   * mismo elemento se turnarían borrándose.
   */
  async sendProductIcons(): Promise<void> {
    const view = this._view;
    if (!view || !this._clientReady) { return; }
    const css = await this.productIcons.getCss();
    if (this._view !== view) { return; }
    view.webview.postMessage({ type: 'productIcons', css } satisfies ProductIconsMessage);
  }

  /**
   * El tema de iconos ha cambiado: hay que repintar las filas Y reenviar el
   * `@font-face`.
   *
   * Con el shell congelado, esa fuente ya no viaja en el `<head>` de cada
   * rebuild: vive en un `<style id="themeFont">` que solo se rellena por mensaje,
   * así que un cambio de tema que no lo reenviara dejaría los glifos del tema
   * nuevo pintados con la fuente del anterior (o como cuadros vacíos).
   */
  refreshTheme(): void {
    // Las claves de icono describen marcadores del tema ANTERIOR: numeradas
    // desde cero con otros marcadores detrás, el cliente pintaría un icono por
    // otro. Se tiran antes de recomponer.
    this.htmlBuilder.clearIconKeys();
    this.refresh();
    void this.sendThemeFont();
  }

  /** El `@font-face` del tema activo, que el shell manda vacío. */
  private async sendThemeFont(): Promise<void> {
    const view = this._view;
    if (!view) { return; }
    const css = await this.htmlBuilder.themeFontCss();
    if (this._view !== view) { return; }
    view.webview.postMessage({ type: 'themeFont', css } satisfies ThemeFontMessage);
  }

  /**
   * Envía una actualización parcial al webview (solo estado activo).
   * Evita reconstruir todo el HTML cuando solo cambia la pestaña activa.
   */
  private refreshSilent(): void {
    if (!this._view || this._fullRefreshPending) { return; }
    if (this.isPanel && this.visualGroups) { this.refresh(); return; }

    // Walked flat, over the store's own map: this runs on every tab switch, and
    // asking group by group copies each group's array to read a flag off it.
    // Which group a bay is in does not matter here — the ids are what travels.
    const activeBayIds: string[] = [];
    for (const bay of this.stateService.eachBay()) {
      if (bay.state.isActive) { activeBayIds.push(bay.metadata.id); }
    }

    this._view.webview.postMessage({
      type: 'updateActiveBay',
      activeBayIds,
      // Read from the platform here and not from the loop above: the bay ids
      // cannot answer it (a tab is active in its own group, so a split editor
      // has one per group), and our own copy of the answer is only as fresh as
      // the last group event.
      activeGroupId: activeGroupId(),
    } satisfies UpdateActiveBayMessage);
  }

  /**
   * Resuelve en paralelo los iconos que fallaron la caché durante el render
   * síncrono y los envía al webview para parchear cada `.bay-icon` en su sitio.
   * Así el primer pintado no se bloquea esperando I/O de disco por cada bay.
   */
  private async patchIcons(pending: PendingIcon[]): Promise<void> {
    if (!this._view || pending.length === 0) { return; }

    const view = this._view;
    // One resolution per distinct icon, not per row: ten tabs of one type that
    // missed the cache read and encoded the same file ten times in parallel.
    const groups = groupRequests(pending, pendingIconKey);
    const resolved = await Promise.all(groups.map(async ({ first, members }) => ({
      key: await this.htmlBuilder.resolveIconKey(first),
      members,
    })));

    // Bail out if a full rebuild replaced the view/DOM while we were resolving:
    // that render carries these keys itself.
    if (this._view !== view || this._fullRefreshPending) { return; }

    // A key, not markup, per row: the markup travels once, in the delta, and only
    // if the client does not have it already. Null is no better than the
    // placeholder already painted, so that row is not patched.
    const patches = resolved.flatMap(({ key, members }) =>
      key === null ? [] : members.map(m => ({ bayId: m.bayId, key })));
    if (patches.length === 0) { return; }

    view.webview.postMessage({
      type: 'updateIcons',
      icons: this.htmlBuilder.takeIcons(),
      patches,
    } satisfies UpdateIconsMessage);
  }

  /**
   * Notifica al webview que el estado de una bay ha cambiado (diagnóstico o git status).
   * Envía el nuevo estado para actualización granular sin reconstruir el HTML.
   */
  notifyBayStateChanged(bayId: string): void {
    if (!this._view || this._fullRefreshPending) { return; }

    const bay = this.stateService.getBayById(bayId);
    if (!bay) { return; }

    this._view.webview.postMessage({
      type : 'bayStateChanged',
      bayId,
      state: bayStateCode(bay.state),
    } satisfies BayStateChangedMessage);
  }

  /**
   * Notifica al webview que el NOMBRE de una bay ha cambiado. Envía el label en
   * crudo; el cliente lo aplica como texto (sin HTML) sobre `.bay-name`, dejando
   * intactos los badges (pin) que le siguen.
   */
  private notifyBayLabelChanged(bayId: string): void {
    if (!this._view || this._fullRefreshPending) { return; }

    const bay = this.stateService.getBayById(bayId);
    if (!bay) { return; }

    this._view.webview.postMessage({
      type: 'updateBayLabel',
      bayId,
      label: bay.metadata.label,
    } satisfies UpdateBayLabelMessage);
  }


  //= MESSAGE HANDLERS

  private readonly messageHandlers: MessageHandlers = {
    reloadWindow: async () => { await vscode.commands.executeCommand('bays.reloadWindow'); },
    centreEditors: async () => { await vscode.commands.executeCommand('bays.centreEditors'); },
    createNativeGroup: async () => { await vscode.commands.executeCommand('bays.createNativeGroup'); },
    createEditorGroup: async () => { await vscode.commands.executeCommand('bays.createEditorGroup'); },
    createContent: async (msg) => { await createEditorContent(msg.kind); },
    moveVisualGroup: async (msg) => { if (this.isPanel) { await this.visualGroups?.move(msg.groupId, msg.targetGroupId, msg.position); } },
    ready          : async () => this.handleReady(),
    openBay        : async (msg) => await this.handleOpenBay     (msg.bayId),
    closeBay       : async (msg) => await this.handleCloseBay    (msg.bayId),
    closeVariant   : async (msg) => await this.handleCloseVariant(msg.bayId),
    addToChat      : async (msg) => await this.handleAddToChat   (msg.bayId),
    contextMenu    : async (msg) => this.handleContextMenu(msg),
    menuAction     : async (msg) => await this.handleMenuAction(msg.bayId, msg.actionId),
    dropBay        : async (msg) => await this.handleDropBay    (msg),
    fileAction     : async (msg) => await this.handleFileAction (msg.bayId, msg.actionId),
    renameGroup    : async (msg) => {
      if (this.isPanel && msg.groupId < 0) { await this.visualGroups?.rename(msg.groupId); return; }
      await this.handleGroupAction(msg.groupId, g => this.groupActions.rename(g));
    },
    setGroupColor  : async (msg) => {
      if (this.isPanel && msg.groupId < 0) { await this.visualGroups?.color(msg.groupId); return; }
      await this.handleGroupAction(msg.groupId, g => this.groupActions.pickColor(g));
    },
    toggleGroupLock: async (msg) => {
      if (this.isPanel && msg.groupId < 0) { await this.visualGroups?.toggleLock(msg.groupId); return; }
      await this.handleGroupAction(msg.groupId, g => this.groupActions.toggleLock(g));
    },
  };

  private async handleMessage(msg: WebviewToHostMessage): Promise<void> {
    const handler = this.messageHandlers[msg.type] as
      | ((m: WebviewToHostMessage) => Promise<void>)
      | undefined;
    if (handler) {
      await handler(msg);
    } else {
      Logger.warn(`[Bays] Unknown message type: ${(msg as { type?: string }).type}`);
    }
  }

  private async handleOpenBay(bayId: string): Promise<void> {
    const bay = this.findBay(bayId);
    if (!bay) {
      Logger.warn('[Bays] Bay not found for activation (likely closed): ' + bayId);
      this.refresh();
      return;
    }

    try {
      await bay.activate();
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      Logger.error('[Bays] Failed to activate bay: ' + bay.metadata.label, err);

      if (errorMsg.includes('not found') ||
          errorMsg.includes('no longer exists') ||
          errorMsg.includes('does not correspond')) {
        Logger.log('[Bays] Bay was closed/removed or mismatch, refreshing to sync state');
        this.refresh();
      }
    }
  }

  private async handleCloseBay(bayId: string): Promise<void> {
    const bay = this.findBay(bayId);
    if (bay && this.stateService.getGroup(bay.state.groupId)?.isLocked) { return; }
    if (bay) {
      await (this.stateService.getHierarchyService()?.closeBayWithVariants(bay) ?? bay.close());
    }
  }

  private async handleCloseVariant(bayId: string): Promise<void> {
    const variant = this.findBay(bayId);
    if (variant && this.stateService.getGroup(variant.state.groupId)?.isLocked) { return; }
    if (!variant) {
      Logger.warn('[Bays] Variant bay not found: ' + bayId);
      this.refresh();
      return;
    }

    // The whole sequence lives in `VariantCloser`: closing a diff can take its
    // source with it, and putting it back is four phases and a poll, none of
    // which is dispatching a message.
    if (await this.variantCloser.close(variant) === 'resync') { this.refresh(); }
  }

  private async handleAddToChat(bayId: string): Promise<void> {
    const bay = this.findBay(bayId);
    if (bay) {
      await this.copilotService.addFileToChat(bay);
    }
  }

  /**
   * Responde al clic derecho con el modelo del menú. Dibujarlo es cosa del
   * webview (`BaysContextMenu`): sólo él sabe dónde está el cursor y sólo ahí
   * puede aparecer un menú bajo el puntero.
   */
  private handleContextMenu(msg: ContextMenuRequestMessage): void {
    if (!this._view) { return; }

    const bay = this.findBay(msg.bayId);
    if (!bay) { return; }

    const items = this.contextMenu.build(bay);
    items.unshift({ id: 'createContent:terminal', label: 'New Terminal' }, { id: 'createContent:file', label: 'New File' }, { type: 'separator' });
    if (this.isPanel && this.visualGroups) {
      const paneGroup = this.stateService.getGroup(bay.state.groupId);
      const nativeScope = paneGroup && this.groupActions.usesNativeProtection(paneGroup)
        ? 'routing + close protection' : 'Bays controls only';
      const paneLabels: Record<string, string> = { closeGroup: 'Close Tabs in This Native Pane',
        closeOthers: 'Close Other Tabs in This Native Pane', closeBelow: 'Close Below in This Native Pane',
        saveNamedGroup: 'Save Native Pane Tabs…' };
      for (const item of items) { if ('id' in item && paneLabels[item.id]) { item.label = paneLabels[item.id]; } }
      items.unshift({ id: 'nativePane', label: 'Native pane controls', submenu: [
        { id: 'nativePane:renameGroup', label: 'Rename Native Pane…' },
        { id: 'nativePane:setGroupColor', label: 'Set Native Pane Colour…' },
        { id: 'nativePane:toggleGroupLock', label: `${paneGroup?.isLocked ? 'Unlock' : 'Lock'} Native Pane (${nativeScope})` },
      ] });
      items.unshift({ id: 'listGroup', label: 'Move to list group (no pane move)',
        submenu: this.visualGroups.groups().map(group => ({ id: 'listGroup:' + group.id,
          label: group.label + (group.locked ? ' (incoming locked)' : ''), enabled: !group.locked })) });
    }
    if (items.length === 0) { return; }

    this._view.webview.postMessage({
      type : 'showContextMenu',
      bayId: bay.metadata.id,
      x    : msg.x,
      y    : msg.y,
      items,
    } satisfies ShowContextMenuMessage);
  }

  private async handleMenuAction(bayId: string, actionId: string): Promise<void> {
    if (actionId === 'createContent:terminal' || actionId === 'createContent:file') {
      await createEditorContent(actionId === 'createContent:terminal' ? 'terminal' : 'file');
      return;
    }
    const bay = this.findBay(bayId);
    if (!bay || !actionId) { return; }
    if (this.isPanel && this.visualGroups && actionId.startsWith('listGroup:')) {
      await this.visualGroups.assign(bay, Number(actionId.slice('listGroup:'.length)));
      return;
    }
    if (this.isPanel && ['nativePane:renameGroup', 'nativePane:setGroupColor', 'nativePane:toggleGroupLock'].includes(actionId)) {
      await vscode.commands.executeCommand('bays.' + actionId.slice('nativePane:'.length), bay.state.groupId);
      return;
    }
    await this.contextMenu.execute(actionId, bay);
  }

  //= GRUPOS

  /**
   * Resuelve el grupo, ejecuta la acción y repinta sólo si cambió algo.
   * Compartido por los tres botones de la cabecera y por el doble clic.
   */
  private async handleGroupAction(
    groupId: number,
    action: (group: BayGroup) => Promise<boolean>,
  ): Promise<void> {
    const group = this.stateService.getGroup(groupId);
    if (!group) {
      Logger.warn(`[Bays] Group not found: ${groupId}`);
      return;
    }

    if (await action(group)) { this.stateService.refreshGroupCustomizations(); }
  }

  private async handleDropBay(msg: DropBayMessage): Promise<void> {
    const { sourceBayId, targetBayId, insertPosition, sourceGroupId, targetGroupId } = msg;
    if (this.isPanel && this.visualGroups) {
      const bay = this.findBay(sourceBayId);
      if (bay && targetGroupId < 0) { await this.visualGroups.assign(bay, targetGroupId); }
      this.refresh();
      return;
    }

    // El primer eslabon del drop, dicho en voz alta: sin esta linea, un gesto que
    // no mueve nada no distingue entre un cliente que no llego a mandar el
    // mensaje y un host que lo rechazo. Todo lo que puede rechazarlo a partir de
    // aqui se lee en el mismo canal.
    Logger.log('[Bays] dropBay: ' + sourceBayId
      + ' | group ' + sourceGroupId + ' -> ' + targetGroupId
      + ' | target ' + (targetBayId ?? 'none') + ' ' + (insertPosition ?? ''));

    if (sourceGroupId === targetGroupId) {
      // The webview already committed the DOM move; only reconcile the model.
      // If the reorder was rejected, refresh to restore the authoritative order.
      // A local reorder always carries target+position (null only happens on
      // cross-group drops); a malformed message just restores the DOM.
      if (!targetBayId || !insertPosition) { this.refresh(); return; }
      const ok = await this.dragDropService.reorderWithinGroup(sourceBayId, targetBayId, insertPosition);
      if (!ok) { this.refresh(); }
      return;
    }

    // A successful move relocates the bay's live tab —and every variant hanging
    // off it— to the target group, which fires native tab events and rebuilds.
    // If it's rejected (a pinned bay, a locked source group, a tab that can no
    // longer be found), nothing rebuilds: refresh to restore the DOM, otherwise
    // the client-faded block would just vanish.
    const refusal = await this.dragDropService.moveBetweenGroups(sourceBayId, targetGroupId, targetBayId ?? undefined, insertPosition ?? 'before');
    if (!refusal) { return; }
    this.refresh();
    this.reportMoveRefusal(refusal, sourceBayId, targetGroupId);
  }

  /**
   * Por qué una bay no se ha ido al grupo al que la llevaron.
   *
   * Un drop que no mueve nada se ve exactamente igual que uno que no ha
   * ocurrido: el bloque se anima de vuelta a su sitio y ahí se acaba. Es la misma
   * regla que ya siguen los chips de una tarjeta —un control que no hace nada se
   * lee como una vista rota— y aquí pesa el doble, porque el motivo más común es
   * ASIMÉTRICO: un grupo de origen bloqueado no deja salir nada de él, así que el
   * arrastre parece funcionar hacia un lado y estar roto hacia el otro.
   *
   * Solo se DICEN los rechazos de política, que son sobre los que se puede
   * actuar; lo demás es un fallo interno y ya está en el canal, que es donde se
   * lee un fallo. La una excepción es `failed`: eso es git —o el workbench—
   * negándose, y tragárselo es lo que esta regla existe para evitar.
   */
  private reportMoveRefusal(refusal: MoveRefusal, sourceBayId: string, targetGroupId: number): void {
    if (refusal === 'locked') {
      void vscode.window.showWarningMessage(
        vscode.l10n.t('A locked group does not let its bays leave it'));
      return;
    }
    if (refusal === 'pinned') {
      void vscode.window.showWarningMessage(
        vscode.l10n.t('A pinned bay cannot be moved to another group'));
      return;
    }
    if (refusal === 'failed') {
      const bay   = this.findBay(sourceBayId);
      const group = this.stateService.getGroup(targetGroupId);
      void vscode.window.showWarningMessage(vscode.l10n.t(
        'Could not move {0} to {1}',
        bay?.metadata.label ?? sourceBayId,
        group ? getGroupLabel(group) : String(targetGroupId),
      ));
    }
  }

  private async handleFileAction(bayId: string, actionId: string): Promise<void> {
    const bay = this.findBay(bayId);
    if (!bay?.metadata.uri || !actionId) {
      return;
    }
    if (actionId === 'copyPath') {
      if (bay.metadata.uri.scheme === 'file') { await bay.copyPath(); }
      return;
    }

    // The markdown "Open Preview" action needs no special-casing here: the
    // preview opens as its own tab, arrives as a variant bay through the normal
    // tab events, and the resulting structural rebuild hides the button.
    //
    // What the context carries besides the view mode is the bay's GROUP, because
    // an order that opens a child has to open it in its parent's group and the
    // commands that do so take no column of their own.
    const shouldFocus = this.fileActionRegistry.shouldSetFocus(actionId);
    await this.fileActionRegistry.execute(actionId, bay.metadata.uri, {
      viewMode   : bay.state.viewMode,
      viewColumn : bay.state.viewColumn,
    });

    if (shouldFocus && !bay.state.isActive) {
      await bay.activate();
    }
  }

  private findBay(id: string): Bay | undefined {
    return this.stateService.getBayById(id);
  }

  //= HELPERS

  /**
   * Cómo se llama la VENTANA en la cabecera.
   *
   * Lo que decide la respuesta es si hay un `workspaceFile`, porque eso es lo que
   * separa un workspace de una carpeta suelta:
   *
   *  - un workspace GUARDADO se llama como su fichero, sin la extensión;
   *  - uno SIN GUARDAR se llama `Workspace` a secas. Su `workspaceFile` lleva
   *    esquema `untitled:` y una marca de tiempo por ruta, así que no hay nombre
   *    que leer; y caer al nombre de la primera carpeta —que es lo que hacía—
   *    nombra la ventana entera por uno de sus proyectos, que en multi-root es
   *    decir algo falso sobre los otros;
   *  - sin fichero de workspace la ventana ES una carpeta, así que su nombre lo
   *    dice. Ahí no hay nada que confundir: solo hay un proyecto.
   */
  /**
   * What the panel is titled: the name this WINDOW goes by.
   *
   * Atria's first, where that extension is installed and the window has been
   * renamed there. That name is chosen by whoever uses Atria and lives in ITS
   * `workspaceState`, which is per extension, so its API is the only way to it
   * — and a window renamed in one panel and not the other is two names for one
   * window, side by side.
   *
   * It is the WINDOW and not a project, which is the question this view
   * actually asks: its paths never name a workspace folder (`asRelativePath` is
   * called without it), so the only thing named here is the window.
   */
  private getWorkspaceName(): string {
    const named = this.atria.windowName();
    if (named !== null) { return named; }

    const wsFile = vscode.workspace.workspaceFile;
    if (wsFile) {
      if (wsFile.scheme === 'untitled') { return 'Workspace'; }
      const base = wsFile.path.split('/').pop() ?? '';
      return base.replace(/\.code-workspace$/i, '') || 'Workspace';
    }
    return vscode.workspace.workspaceFolders?.[0]?.name ?? 'No Folder';
  }

}

/**
 * Which icon a deferred request waits for. Two rows with the same identity draw
 * the same icon, so they share one resolution. A file is keyed by its name in
 * lower case because that is what the icon cache itself is keyed by.
 */
function pendingIconKey(request: PendingIconRequest): string {
  switch (request.kind) {
    case 'file'    : return `file:${request.fileName.toLowerCase()}`;
    case 'webview' : return `webview:${request.viewType ?? ''}:${request.label}`;
    case 'terminal': return `terminal:${request.key}`;
  }
}
