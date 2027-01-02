/**
 * TODOS los codicons que dibuja la vista, nombrados por lo que DICEN y no por su
 * forma.
 *
 * Está en `shared/` porque los dos lados dibujan los mismos hechos: el host
 * compone el menú contextual y las filas, y el cliente pinta el chevrón del
 * plegado y la marca de un submenú. Antes de la tabla ya habían discrepado (el
 * plegado se escribía dos veces, una en el renderer y otra en `interactions.ts`).
 *
 * Va por ROL y nunca por forma: `state.untracked` y `state.added` son los dos
 * `diff-added`, y son dos hechos distintos sobre un fichero. Escrita por forma,
 * cambiar uno cambiaría el otro.
 *
 * Un nombre de codicon es una cadena, y `codicon.css` no lleva regla para uno que
 * no conoce: mal escrito no pinta NADA, con el type-check, el lint y el build en
 * verde. Por eso `esbuild.js` comprueba que cada valor de aquí exista en el
 * `codicon.css` que se copia al lado, y que la vista no deletree ningún glifo
 * fuera de esta tabla.
 */

export const ICONS = {
  /** Lo que una fila dice de su fichero. */
  state: {
    error     : 'error',
    warning   : 'warning',
    modified  : 'diff-modified',
    added     : 'diff-added',
    deleted   : 'diff-removed',
    untracked : 'diff-added',
    ignored   : 'circle-slash',
    conflict  : 'diff-ignored',
    dirty     : 'close-dirty',
  },

  /** Los controles de una fila. */
  row: {
    pinned : 'pinned',
    chat   : 'attach',
    close  : 'remove-close',
    /** La X de una variante: la fila es más estrecha y la marca más ligera. */
    closeVariant : 'close',
    /**
     * A chat whose turn is running. It takes the ICON's slot and not a badge's:
     * the row's icon only says what kind of tab this is, which the label says
     * too, and the slot is where a glance lands first.
     */
    working      : 'loading',
  },

  /** La cabecera de un grupo de editores. */
  group: {
    /**
     * Qué ES un grupo: una COLECCIÓN de editores, no una carpeta del disco. El
     * par de carpetas que llevaba decía además lo que la fila de debajo ya dice
     * con su propio icono de fichero.
     *
     * No se mueve con el plegado, y por eso son DOS marcas y no una: lo que el
     * grupo es no cambia porque sus filas se escondan. Quién reporta el plegado
     * es el chevrón de al lado.
     */
    mark : 'collection',
    /**
     * The fold, and it says what PRESSING it does rather than which state the
     * group is in: down on a folded header because pressing brings the rows
     * back, up on an open one because pressing takes them away. Everything else
     * a header offers says what pressing it does; a fold that reported the
     * state instead would be the one control read the other way round.
     *
     * `collection` has no open/closed pair in codicon, which is why the mark
     * cannot carry this fact and the fold is a second glyph.
     */
    foldExpanded  : 'chevron-up',
    foldCollapsed : 'chevron-down',
    rename    : 'edit',
    color     : 'symbol-color',
    /** El candado REPORTA además de alternar: bloqueado se queda a la vista. */
    locked    : 'lock',
    unlocked  : 'unlock',
  },

  /** Explicit actions for the movable Editors column. */
  column: {
    centre: 'layout-centered',
    reload: 'debug-restart',
    createVisual: 'list-tree',
    createPane: 'split-horizontal',
  },

  /** Una variante cuyo tipo de diff no se ha podido clasificar. */
  variant: {
    generic : 'diff',
  },

  /** El menú contextual propio: su mobiliario y sus órdenes. */
  menu: {
    submenu : 'chevron-right',

    close        : 'close',
    /** Cerrar VARIAS: el plural se dibuja, no se deduce del rótulo. */
    closeMany    : 'close-all',
    pin          : 'pinned',
    unpin        : 'pin',
    revealInView : 'files',
    revealInOs   : 'folder-opened',
    timeline     : 'history',
    copyRelative : 'clippy',
    copyPath     : 'copy',
    duplicate    : 'files',
    compare      : 'diff',
    changes      : 'git-compare',
    split        : 'split-horizontal',
    newWindow    : 'multiple-windows',
    chat         : 'attach',
    // The Claude Code session orders.
    rename       : 'edit',
    unread       : 'mail',
    sessionGroup : 'folder-library',
    newChat      : 'add',
  },

  /** What a bay IS, where neither the icon theme nor an owning extension says it. */
  bay: {
    /**
     * A terminal. `TabInputTerminal` declares no icon and a plain shell asks for
     * none either, so this answers for most terminal tabs — and it is the right
     * answer: it is what the native tab paints on them too. A terminal whose
     * creator DID declare an icon gets that one instead (`platform/terminalIcons.ts`).
     */
    terminal : 'terminal',
  },

  /** Los repliegues cuando el tema de iconos no ofrece nada utilizable. */
  theme: {
    file : 'file',
  },
} as const;

/**
 * Los nombres que la tabla lleva. Todo campo que reciba un glifo se declara con
 * este tipo, así que un nombre que la tabla no tenga no llega al DOM.
 */
export type IconName =
  | (typeof ICONS)['state'][keyof (typeof ICONS)['state']]
  | (typeof ICONS)['row'][keyof (typeof ICONS)['row']]
  | (typeof ICONS)['group'][keyof (typeof ICONS)['group']]
  | (typeof ICONS)['column'][keyof (typeof ICONS)['column']]
  | (typeof ICONS)['variant'][keyof (typeof ICONS)['variant']]
  | (typeof ICONS)['menu'][keyof (typeof ICONS)['menu']]
  | (typeof ICONS)['bay'][keyof (typeof ICONS)['bay']]
  | (typeof ICONS)['theme'][keyof (typeof ICONS)['theme']];
