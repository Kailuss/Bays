/**
 * Compone lo que la vista DICE, y nada de cómo se dibuja.
 *
 * Arquitectura:
 *  - el SHELL (`buildShell`) se asigna una vez y no se vuelve a tocar;
 *  - la LISTA (`buildSections`) viaja como datos, y el markup lo construye el
 *    cliente (`webview/rows.ts`);
 *  - los ICONOS son la excepción y viajan como HTML, deduplicados por clave en
 *    `IconKeyRegistry`: un marcador de tema es un `data:` URI de kilobytes.
 */

import * as vscode from 'vscode';
import { randomBytes } from 'crypto';
import { BayIconManager } from '../services/ui/BayIconManager';
import { Bay } from '../models/Bay';
import { getGroupLabel } from '../models/BayGroup';
import { FileActionRegistry } from '../services/registry/FileActionRegistry';
import { bayStateCode } from '../utils/stateIndicator';
import { getDiffTypeDisplay } from '../constants/diffTypes';
import { relativeAge } from '../utils/relativeAge';
import { ICONS } from '../shared/icons';
import { IconRenderer, StylesBuilder, IconKeyRegistry, BuildSectionsOptions, WebviewResourceUris, PendingIcon, PendingIconRequest, BuildSectionsResult } from './html';
import type { BayView, GroupSection, IconDelta, QuickActionView, VariantView } from '../shared/protocol';
import { IconLedger } from '../utils/iconDelta';
import { activeGroupId } from '../platform/activeGroup';

export class BaysHtmlBuilder {
  private readonly iconRenderer: IconRenderer;
  private readonly stylesBuilder: StylesBuilder;
  private readonly iconKeys = new IconKeyRegistry();
  /** Which of those entries the current client already holds. */
  private readonly iconLedger = new IconLedger();
  // Set per-build from options; buildBay reads it to gate the hover buttons.
  // buildSections runs single-flight (debounced refresh), so a transient field is safe.
  private _enableHoverActions = true;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly iconManager: BayIconManager,
    context: vscode.ExtensionContext,
    private readonly fileActionRegistry?: FileActionRegistry,
  ) {
    this.iconRenderer = new IconRenderer(this.iconManager, context);
    this.stylesBuilder = new StylesBuilder();
  }

  //= EL SHELL, QUE SE ASIGNA UNA VEZ

  /**
   * El documento del webview: la CSP, las hojas, el script y el contenedor
   * vacío. Se asigna UNA vez, en `resolveWebviewView`, y no se vuelve a tocar.
   *
   * Reasignar `webview.html` destruye el documento entero y con él el scroll, el
   * foco, los grupos plegados, el bundle del cliente, el CSS y la fuente del
   * tema en base64, todo eso pagado otra vez en cada pestaña que se abriera o se
   * cerrara. Lo que cambia viaja ahora por `postMessage`.
   *
   * El `<style id="themeFont">` sale VACÍO a propósito: leer la fuente de un
   * tema es I/O de disco, y ponerla aquí dejaría el panel en blanco hasta
   * tenerla. La rellena el mensaje `themeFont`.
   */
  buildShell(webview: vscode.Webview, columnActions = false): string {
    const uris  = this.resolveResourceUris(webview);
    const nonce = this.generateNonce();
    const csp   = this.stylesBuilder.buildCSP(webview, nonce);

    // El cliente no alcanza `vscode.l10n`, así que el bundle cargado se inyecta
    // aquí: síncrono, con nonce y ANTES de `main.js`. Sus etiquetas viven en
    // tablas de nivel de módulo que se leen al importar, y un bundle que llegara
    // por mensaje llegaría tarde a todas ellas.
    //
    // El `<` se escapa para que una traducción no pueda cerrar el `<script>`.
    const bundle = JSON.stringify(vscode.l10n.bundle ?? {}).replace(/</g, '\u003c');

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<link href="${uris.codiconCss}" rel="stylesheet" />
<link href="${uris.webviewCss}" rel="stylesheet" />
<style id="themeFont"></style>
<!-- ULTIMO a proposito: las reglas de un pack de iconos de producto empatan en
     especificidad con las de codicon.css, asi que gana la escrita mas tarde. Es
     lo que hace que un id del que el pack no diga nada se quede con el codicon
     que la extension trae. Movido por encima, el pack se apaga en silencio. -->
<style id="productIcons"></style>
</head>
<body data-enable-dragdrop="false">
  ${columnActions ? `<nav aria-label="Editors column actions">
    <button type="button" id="centre-editors" aria-label="Centre Editors" title="Centre in the editor region without changing your chosen width"><span class="codicon codicon-${ICONS.column.centre}" aria-hidden="true"></span></button>
    <button type="button" id="reload-window" aria-label="Reload Window" title="Reload this VS Code window after confirmation; may interrupt unsaved edits and running tasks"><span class="codicon codicon-${ICONS.column.reload}" aria-hidden="true"></span></button>
    <button type="button" id="create-native-group" aria-label="Create Native Editor Group…" title="Add a visual divider inside Editors only; no window split"><span class="codicon codicon-${ICONS.column.createVisual}" aria-hidden="true"></span></button>
    <button type="button" id="create-editor-group" aria-label="Create Editor Group…" title="Create an actual VS Code pane at the far right"><span class="codicon codicon-${ICONS.column.createPane}" aria-hidden="true"></span></button>
  </nav>` : ''}
  <div id="bays"></div>
  <script nonce="${nonce}">window.__l10n = ${bundle};</script>
  <script nonce="${nonce}" src="${uris.webviewScript}"></script>
</body>
</html>`;
  }

  //= LA LISTA, QUE VIAJA COMO DATOS

  /**
   * Qué dice la lista ahora mismo.
   *
   * El render es SÍNCRONO: los iconos se resuelven solo desde caché para no
   * bloquear el primer pintado. Los que fallan la caché salen con un placeholder
   * y se devuelven en `pendingIcons` para resolverse en paralelo y parchearse
   * por `postMessage`.
   */
  buildSections(options: BuildSectionsOptions): BuildSectionsResult {
    const { groups, getBaysInGroup, showPath, copilotReady, enableHoverActions = true } = options;

    this._enableHoverActions = enableHoverActions;

    const pendingIcons: PendingIcon[] = [];

    // Un grupo sin filas que dibujar no se enseña. Un grupo que solo sostiene la
    // preview de un markdown ("Open Preview to the Side") tiene cero bays en el
    // estado, y su cabecera sola se lee como algo roto.
    const populated = groups
      .map(group => ({ group, bays: getBaysInGroup(group.id) }))
      .filter(({ group, bays }) => bays.length > 0 || (group.customLabel && group.nativeGroup?.tabs.length === 0));

    // Con un solo grupo no hay cabecera ni acento de color: no hay nada de lo
    // que distinguirlo. El bloqueo, en cambio, sí sigue en pie.
    const single = populated.length <= 1;

    // Which group holds the foreground tab, asked once for the whole list.
    const foregroundGroup = activeGroupId();

    const sections: GroupSection[] = populated.map(({ group, bays }) => ({
      header: single && bays.length > 0 ? undefined : {
        id     : group.id,
        label  : getGroupLabel(group),
        color  : group.color,
        locked : group.isLocked,
        // The platform's answer and not the model's copy of it, so that a full
        // render and the partial message agree on one source.
        active : group.id === foregroundGroup,
      },
      bays: this.buildBays(bays, group.isLocked, showPath, copilotReady, pendingIcons),
    }));

    return { sections, icons: this.iconLedger.take(this.iconKeys.entries()), pendingIcons };
  }

  /**
   * El `@font-face` del tema activo. Cadena vacía en los temas SVG (la mayoría);
   * en los basados en fuente trae la fuente incrustada. El manager la cachea,
   * así que volver a pedirla no relee el fichero.
   */
  themeFontCss(): Promise<string> {
    return this.iconManager.getFontFaceCss();
  }

  /**
   * The dictionary key a late-resolved icon draws, or null when it resolved to
   * the placeholder the row already shows — a patch that would change nothing.
   */
  async resolveIconKey(request: PendingIconRequest): Promise<string | null> {
    const { marker, html } = await this.iconRenderer.resolvePending(request);
    const key = marker !== undefined ? this.iconKeys.keyFor(marker) : this.iconKeys.keyForHtml(html as string);
    return key === this.iconKeys.placeholderKey() ? null : key;
  }

  /** The entries minted since the last message that the client does not have. */
  takeIcons(): IconDelta {
    return this.iconLedger.take(this.iconKeys.entries());
  }

  /**
   * A new client holds no dictionary: the next message carries all of it, as a
   * reset. Called on every `ready`, which a reloaded webview also sends.
   */
  forgetSentIcons(): void {
    this.iconLedger.forget();
  }

  /**
   * Al cambiar el TEMA, las claves que el cliente tiene describen marcadores del
   * tema anterior. Se tiran, y el siguiente render las vuelve a acuñar.
   */
  clearIconKeys(): void {
    this.iconKeys.clear();
    // Keys restart at i0 with other markers behind them: what the client holds
    // under them is the previous theme's, so it is replaced, not merged into.
    this.iconLedger.forget();
  }

  //= RESOLUCIÓN DE RECURSOS

  private resolveResourceUris(webview: vscode.Webview): WebviewResourceUris {
    const asUri = (segments: string[]) =>
      webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...segments));

    return {
      codiconCss: asUri(['dist', 'codicons', 'codicon.css']),
      webviewCss: asUri(['dist', 'styles', 'webview.css']),
      webviewScript: asUri(['dist', 'webview', 'main.js']),
    };
  }

  //= LAS FILAS

  private buildBays(
    bays: Bay[],
    locked: boolean,
    showPath: boolean,
    copilotReady: boolean,
    pendingIcons: PendingIcon[],
  ): BayView[] {
    // Native tab order is authoritative: no pin-first sorting or variant clustering.
    // Keep hierarchy metadata for existing actions, but render every native tab once.
    return bays.map(bay => {
      const children = bays.filter(child => child.metadata.sourceBayId === bay.metadata.id);
      const view = this.buildBay(bay, children, locked, showPath, copilotReady, pendingIcons);
      return { ...view, variants: [] };
    });
  }

  private buildBay(
    bay: Bay,
    children: Bay[],
    locked: boolean,
    showPath: boolean,
    copilotReady: boolean,
    pendingIcons: PendingIcon[],
  ): BayView {
    const hover = this._enableHoverActions;


    return {
      id        : bay.metadata.id,
      label     : bay.metadata.label,
      detail    : showPath ? bay.metadata.detailLabel : undefined,
      pathParts : showPath ? bay.metadata.pathParts : undefined,
      tooltip   : bay.metadata.tooltipText || bay.metadata.label,
      iconKey   : this.iconKeyFor(bay, pendingIcons),
      working   : bay.state.integrations.claude?.working || undefined,
      active    : bay.state.isActive,
      pinned    : bay.state.isPinned,
      groupId   : bay.state.groupId,
      state     : bayStateCode(bay.state),
      canClose  : hover && !locked && bay.state.capabilities.canClose,
      canChat   : hover && copilotReady && !!bay.metadata.uri,
      quickAction: hover
        ? this.quickActionFor(bay)
        : undefined,
      variants  : children.map(child => this.buildVariant(child, locked)),
    };
  }

  private buildVariant(bay: Bay, locked: boolean): VariantView {
    const diff = getDiffTypeDisplay(bay.metadata.diffType, bay.metadata.label);

    return {
      id       : bay.metadata.id,
      // Bajo su parent basta el tipo ("Working Tree"): el fichero lo dice él.
      label    : diff?.label ?? 'Diff',
      icon     : (diff?.icon ?? ICONS.variant.generic) as VariantView['icon'],
      diffClass: diff?.cssClass || undefined,
      tooltip  : bay.metadata.tooltipText || bay.metadata.label,
      active   : bay.state.isActive,
      canClose : this._enableHoverActions && !locked && bay.state.capabilities.canClose,
      stats    : variantStats(bay),
    };
  }

  /** La clave del icono de una bay, encolando la resolución si falla la caché. */
  private iconKeyFor(bay: Bay, pendingIcons: PendingIcon[]): string {
    const { marker, html, pending } = this.iconRenderer.resolveImmediate(bay);
    if (pending) {
      pendingIcons.push({ bayId: bay.metadata.id, ...pending });
    }
    return marker !== undefined ? this.iconKeys.keyFor(marker) : this.iconKeys.keyForHtml(html as string);
  }

  private quickActionFor(bay: Bay): QuickActionView | undefined {
    if (!this.fileActionRegistry || !bay.metadata.uri) { return undefined; }

    if (bay.metadata.uri.scheme !== 'file') { return undefined; }
    return { actionId: 'copyPath', icon: ICONS.menu.copyPath, tooltip: vscode.l10n.t('Copy Path') };
  }

  //= UTILIDADES

  // CSPRNG: la CSP confía en el nonce para script-src, así que no puede salir
  // de Math.random() (predecible).
  private generateNonce(): string {
    return randomBytes(24).toString('base64');
  }
}

/** Lo que una variante cuenta de sí misma, o nada. */
function variantStats(bay: Bay): VariantView['stats'] {
  const stats = bay.state.diffStats;
  if (!stats) { return undefined; }

  const { linesAdded, linesRemoved, timestamp, conflictSections } = stats;

  if (linesAdded !== undefined && linesRemoved !== undefined) {
    return {
      counts : { added: linesAdded, removed: linesRemoved },
      tooltip: `${linesAdded} lines added, ${linesRemoved} lines removed`,
    };
  }
  if (timestamp) {
    return { text: relativeAge(timestamp), tooltip: new Date(timestamp).toLocaleString() };
  }
  if (conflictSections) {
    return {
      text    : `${conflictSections} conflicts`,
      tooltip : `${conflictSections} conflict sections`,
      conflict: true,
    };
  }
  return undefined;
}
