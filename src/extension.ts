import * as vscode from 'vscode';
import { BaysWebviewProvider     } from './providers/BaysWebviewProvider';
import { GroupActions            } from './providers/GroupActions';
import { SavedGroupService } from './services/ui/SavedGroupService';
import { VisualGroupService } from './services/ui/VisualGroupService';
import { NativeTabProtection } from './platform/nativeTabProtection';
import { BayStateService         } from './services/core/BayStateService';
import { BaySyncService          } from './services/core/BaySyncService';
import { BayDragDropService      } from './services/ui/BayDragDropService';
import { FileActionRegistry      } from './services/registry/FileActionRegistry';
import { BayIconManager          } from './services/ui/BayIconManager';
import { GroupCustomizationService } from './services/ui/GroupCustomizationService';
import { ViewPrefs               } from './services/ui/ViewPrefs';
import { ViewConfiguration       } from './services/ui/ViewConfiguration';
import { ProductIconService      } from './services/ui/ProductIconService';
import { AtriaService           } from './services/integration/AtriaService';
import { ThemeService            } from './services/ui/ThemeService';
import { CopilotService          } from './services/integration/CopilotService';
import { ClaudeConversationService } from './services/integration/ClaudeConversationService';
import { registerBayCommands     } from './commands/bayCommands';
import { registerGroupCommands   } from './commands/groupCommands';
import { registerCopilotCommands } from './commands/copilotCommands';
import { activateLanguageRegistry } from './platform/languageRegistry';
import { preloadWebviewExtensionIcons } from './platform/webviewExtensionIcons';
import { Logger                  } from './platform/logger';
import { TIMINGS }                from './constants/timings';
import { registerReloadWindow } from './platform/reloadWindow';
import { registerNativeGroups } from './platform/nativeGroups';
import { registerEditorsColumn } from './platform/editorsColumn';

export async function activate(context: vscode.ExtensionContext) {
  Logger.initialize();
  Logger.log('Activating Editor Bays…');

  try {
    // Mapa nombre-de-archivo → languageId a partir de `contributes.languages`.
    // Debe existir ANTES de convertir tabs o resolver iconos: los temas que
    // indexan por lenguaje (p.ej. .sh vía `languageIds.shellscript`) dependen
    // de él para no caer al icono por defecto.
    activateLanguageRegistry(context);
    registerReloadWindow(context);

    // Core services
    const stateService       = new BayStateService();
    context.subscriptions.push(stateService);

    // Group name/colour/lock, persisted per workspace. Debe inyectarse ANTES de
    // que syncService haga su primer sync: `setGroups` reconstruye los grupos
    // desde la API nativa y es donde se reaplica la personalización guardada.
    const groupCustomization = new GroupCustomizationService(context);
    stateService.setGroupCustomizationService(groupCustomization);

    const syncService        = new BaySyncService(stateService);
    const dragDropService    = new BayDragDropService(stateService);
    const fileActionRegistry = new FileActionRegistry();
    const iconManager        = new BayIconManager();
    const themeService       = new ThemeService();
    const copilotService     = new CopilotService();
    const groupActions       = new GroupActions(groupCustomization, new NativeTabProtection(context));
    registerNativeGroups(context, (column, label) => groupCustomization.setLabel(column, label),
      () => stateService.refreshGroupCustomizations());
    const visualGroups = new VisualGroupService(context, () => stateService.notifyChange());
    context.subscriptions.push(vscode.commands.registerCommand('bays.createNativeGroup', () => visualGroups.create()));
    const savedGroups = new SavedGroupService(context, groupCustomization, () => stateService.refreshGroupCustomizations());
    context.subscriptions.push(
      vscode.commands.registerCommand('bays.saveNamedGroup', (groupId?: number) => savedGroups.save(groupId)),
      vscode.commands.registerCommand('bays.loadNamedGroup', () => savedGroups.load()),
    );

    // Lo que la vista conmuta desde un control propio se guarda POR PROYECTO en
    // vez de escribir el settings.json del usuario (ver ViewPrefs).
    const viewPrefs          = new ViewPrefs(context);
    context.subscriptions.push(viewPrefs);

    // The six answers the view reads on every render, cached until a
    // configuration change or the per-project layer moves one.
    const viewConfiguration  = new ViewConfiguration(viewPrefs);
    context.subscriptions.push(viewConfiguration);

    // Los glifos del panel siguen al pack de `workbench.productIconTheme`, como
    // el resto del workbench. Apagado (`bays.followProductIconTheme`) no lee
    // nada del disco.
    const productIcons       = new ProductIconService();
    context.subscriptions.push(productIcons);

    // Cómo se llama la VENTANA en Atria, para titular el panel con ese nombre.
    // Es lo único que cruza por `exports`: vive en el `workspaceState` de esa
    // extensión, que es por extensión. Lo demás que las dos comparten son
    // AJUSTES, y un ajuste se lee sin pedirle nada a nadie.
    const atriaService       = new AtriaService();
    context.subscriptions.push(atriaService);

    // Initialise icon manager (loads icon map). Do NOT block activation on the
    // theme-JSON disk read: the first render shows placeholder icons and patches
    // real ones in as they resolve, and onDidInitialize triggers a refresh once
    // the map is ready. The config listener inside initialize() is registered
    // synchronously, so theme-change handling is wired up immediately.
    void iconManager.initialize(context);

    // WebviewView provider
    const createProvider = (isPanel = false) => new BaysWebviewProvider(
      context.extensionUri,
      stateService,
      copilotService,
      iconManager,
      context,
      dragDropService,
      fileActionRegistry,
      groupActions,
      viewConfiguration,
      productIcons,
      atriaService,
      isPanel,
      visualGroups,
    );
    const provider = createProvider();
    const panelProvider = createProvider(true);
    const refreshProviders = () => { provider.refresh(); panelProvider.refresh(); };
    context.subscriptions.push(vscode.window.registerWebviewViewProvider(BaysWebviewProvider.viewType, provider));
    let editorsPanel: vscode.WebviewPanel | undefined;
    const columnController = registerEditorsColumn(context, () => editorsPanel);
    const attachPanel = (panel: vscode.WebviewPanel) => {
      editorsPanel = panel;
      columnController.refresh();
      panelProvider.attachWebview(panel, () => {
        if (editorsPanel === panel) { void columnController.observeGeometry(); }
      });
      panel.onDidDispose(() => {
        if (editorsPanel === panel) { panelProvider.detachWebview(); editorsPanel = undefined; columnController.refresh(); }
      });
      return panel;
    };
    context.subscriptions.push(vscode.window.registerWebviewPanelSerializer('bays.editorsPanel', {
      // Restore only the host-supplied panel. VS Code owns its grid and sizing.
      async deserializeWebviewPanel(panel) { attachPanel(panel); },
    }));
    context.subscriptions.push(vscode.commands.registerCommand('bays.openEditorsPanel', async () => {
      if (editorsPanel) {
        await columnController.revealPanel();
        return editorsPanel;
      }
      const panel = attachPanel(vscode.window.createWebviewPanel('bays.editorsPanel', 'Editors',
        { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
        { enableScripts: true, retainContextWhenHidden: true }));
      await columnController.initializeNewColumn();
      return panel;
    }));

    // An Activity Bar item is a view container, not a command button. Opening
    // this empty launcher view reveals the same movable editor panel.
    const launcher = vscode.window.createTreeView<vscode.TreeItem>('bays.editorsLauncher', {
      treeDataProvider: { getChildren: () => [], getTreeItem: item => item },
    });
    context.subscriptions.push(launcher, launcher.onDidChangeVisibility(event => {
      if (event.visible) { void vscode.commands.executeCommand('bays.openEditorsPanel'); }
    }));

    //· Configuration reload
    context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration(e => {
        // Lo PRIMERO: un ajuste editado a mano tira lo guardado para esa clave,
        // así que el repintado que va detrás lee ya lo que gobierna.
        viewPrefs.forgetConfigured(e);
        if (e.affectsConfiguration('bays')) { refreshProviders(); }
      }),
    );

    //· Rebuild when the extension set changes: the Copilot button del webview
    //  se re-evalúa en cada build (copilotReady), y puede haberse instalado una
    //  extensión cuyo icono de webview renderizamos.
    context.subscriptions.push(
      vscode.extensions.onDidChange(() => {
        void preloadWebviewExtensionIcons().then(() => refreshProviders());
      }),
    );

    //· Unsaved-changes context key (gates the always-visible "Save All" toolbar
    //  button). Read from native tabs so it also covers custom editors/notebooks,
    //  and re-evaluated on every tab change — dirty toggles arrive in the event's
    //  `changed` array, closing the last dirty tab in `closed`.
    const hasUnsavedBays = () =>
      vscode.window.tabGroups.all.some(group => group.tabs.some(tab => tab.isDirty));
    const syncUnsavedContext = () =>
      void vscode.commands.executeCommand('setContext', 'bays.hasUnsavedBays', hasUnsavedBays());
    syncUnsavedContext();
    context.subscriptions.push(
      vscode.window.tabGroups.onDidChangeTabs(syncUnsavedContext),
    );

    //· Activate services
    syncService.activate(context);
    themeService.activate(context);

    //· Preload icons for all open bays in background
    void iconManager.preloadIconsInBackground(context);

    //· Preload extension-owned webview icons (Claude Code, …) then repaint so the
    //  real brand logo replaces the placeholder codicon. Non-blocking.
    void preloadWebviewExtensionIcons().then(() => refreshProviders());

    //· Claude Code chat tabs: replace the 24-char native tab title with the full
    //  conversation title read from Claude's transcripts. Enrich on load, on
    //  structural changes (a chat tab opened), and whenever a transcript is written
    //  (the title updates as the conversation evolves). Coalesced to one run at a
    //  time; each resolved label is patched in place (no full rebuild).
    const claudeConversation = new ClaudeConversationService();
    context.subscriptions.push({ dispose: () => claudeConversation.dispose() });

    let enriching = false, enrichAgain = false;
    const enrichClaudeTitles = async () => {
      if (enriching) { enrichAgain = true; return; }
      enriching = true;
      try {
        do {
          enrichAgain = false;
          const bays = stateService.getAllBays()
            .filter(b => ClaudeConversationService.isClaudeConversationBay(b));
          if (bays.length > 0) {
            const { labels, working } = await claudeConversation.enrichLabels(bays);
            for (const id of labels) { stateService.notifyBayLabelChange(id); }
            // A spinner appearing or going is a change of that row's block.
            if (working.length > 0) { stateService.notifyChange(); }
          }
        } while (enrichAgain);
      } finally {
        enriching = false;
      }
    };

    // Coalesced, because the trigger is a STRUCTURAL change and the work is
    // disk: one tab opening fires `onDidChangeState` several times over (the
    // bay lands, its hierarchy links, its counts settle), and each one would
    // scan the transcript directory. The single-flight guard above only stops
    // them overlapping — it still runs the scan again for the tail of a burst.
    // The window is short enough that a title lands within a frame of the row.
    let enrichTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleEnrich = () => {
      if (enrichTimer) { clearTimeout(enrichTimer); }
      enrichTimer = setTimeout(() => {
        enrichTimer = null;
        void enrichClaudeTitles();
      }, TIMINGS.CLAUDE_TITLE_DEBOUNCE);
    };
    context.subscriptions.push(
      { dispose: () => { if (enrichTimer) { clearTimeout(enrichTimer); } } },
      stateService.onDidChangeState(scheduleEnrich),
      // A session rename is a native label event, not necessarily a row rebuild
      // or a transcript write. Refresh its title through the same guarded queue.
      vscode.window.tabGroups.onDidChangeTabs(event => {
        if (event.changed.some(tab => tab.input instanceof vscode.TabInputWebview
          && tab.input.viewType.toLowerCase().includes('claudevscodepanel'))) {
          scheduleEnrich();
        }
      }),
    );
    // The watcher already coalesces on its own side, and the first pass is the
    // one nobody is waiting behind: both go straight through.
    claudeConversation.watch(() => void enrichClaudeTitles());
    void enrichClaudeTitles();

    //· Register commands
    registerBayCommands(context, stateService, viewPrefs);
    context.subscriptions.push(viewPrefs.onDidChange(() => refreshProviders()));
    registerGroupCommands(context, stateService, groupActions);
    registerCopilotCommands(context, copilotService, stateService);

    context.subscriptions.push(
      vscode.commands.registerCommand('bays.refresh', () => refreshProviders()),
    );

    //· Refresh on theme change
    context.subscriptions.push(
      themeService.onDidChangeTheme(() => refreshProviders()),
    );

    //· Refresh when icons are reloaded (e.g., theme change)
    context.subscriptions.push(
      iconManager.onDidInitialize(() => { provider.refreshTheme(); panelProvider.refreshTheme(); }),
    );

    //· El pack de iconos de producto: lo unico que se mueve es una hoja de
    //  estilo, y cada glifo que nombra ya esta en pantalla con el id contra el
    //  que casa esa regla. Asi que no se vuelve a componer ninguna lista.
    context.subscriptions.push(
      productIcons.onDidChange(() => void Promise.all([provider.sendProductIcons(), panelProvider.sendProductIcons()])),
    );

    Logger.log('Editor Bays activated successfully');
    if (process.env.BAYS_LOCAL_TEST === '1') {
      return { rows: () => panelProvider.snapshotRows(), stateService, dragDropService, provider: panelProvider, sidebarProvider: provider, visualGroups, savedGroups, columnController, claudeConversation };
    }
    return undefined;
  } catch (error) {
    Logger.error('Activation failed', error);
    throw error;
  }
}
