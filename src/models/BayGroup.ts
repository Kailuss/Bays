import { Bay } from './Bay';
import * as vscode from 'vscode';

import { GROUP_COLORS, autoGroupColor } from '../utils/groupColors';

/**
 * Paleta con la que se tiñe un grupo: los ocho tonos de la casa. Cada id se
 * traduce en `group-header.css` a un `--nav-root-*` de `styles/palette.css`,
 * que lleva un juego claro y otro oscuro.
 */
export { GROUP_COLORS };

// El TIPO lo declara el protocolo, porque el color viaja al cliente y allí decide
// qué acento lleva un bloque: dos uniones para un mismo conjunto se separan, y
// separarse aquí significa un color que el cliente no sabe dibujar. Lo que se
// queda es la LISTA, que es lo único que este lado necesita para repartirlos.
export type { BayGroupColor } from '../shared/protocol';
import type { BayGroupColor } from '../shared/protocol';

// Y que las dos mitades cuadren no lo puede decir el compilador desde la lista
// sola: esta asignación es lo que lo dice, y falla si alguna se mueve sin la otra.
const _COLORS_MATCH_THE_PROTOCOL: readonly BayGroupColor[] = GROUP_COLORS;
void _COLORS_MATCH_THE_PROTOCOL;

/**
 * Todo grupo tiene color: si el usuario no ha elegido uno, se reparte la paleta
 * por columna, de modo que dos grupos contiguos nunca coinciden.
 * (Con un solo grupo el color existe pero no se pinta — no distingue nada.)
 */
export function defaultGroupColor(viewColumn: number): BayGroupColor {
  return autoGroupColor(viewColumn);
}

/** Represents an editor group containing multiple bays. */
export type BayGroup = {
  id         : number;
  /** Exact public native identity, never serialized as a native command group ID. */
  nativeGroup?: vscode.TabGroup;
  viewColumn : vscode.ViewColumn;
  /**
   * What `TabGroup.isActive` said the LAST time a group event arrived.
   *
   * It is a memory and not the source of truth: what a header is drawn from is
   * `platform/activeGroup.ts`, read at the moment of reporting. This one exists
   * so `handleGroupChanges` can tell whether the focus MOVED — that is a change
   * no bay flag reports, since a tab is active in its own group and a split
   * editor has one per group.
   */
  isActive   : boolean;
  bays       : Bay[];
  /** Nombre por defecto derivado de la columna ("Group 1"). */
  label      : string;
  /** Nombre asignado por el usuario; sustituye a `label` cuando existe. */
  customLabel?: string;
  /** Siempre presente: el elegido por el usuario o el derivado de la columna. */
  color      : BayGroupColor;
  /** Un grupo bloqueado oculta todo lo que cierra: la X de cada bay y "Close Group". */
  isLocked   : boolean;
};

/**
 * Creates a BayGroup from a VS Code TabGroup.
 * Tabs are populated separately by the sync service.
 *
 * Nace siempre sin personalizar: `GroupCustomizationService` reaplica nombre,
 * color y bloqueo después de cada sync (que reconstruye los grupos desde cero).
 */
export function createTabGroup(group: vscode.TabGroup): BayGroup {
  return {
    id         : group.viewColumn,
    nativeGroup: group,
    viewColumn : group.viewColumn,
    isActive   : group.isActive,
    bays       : [],
    label      : `Group ${group.viewColumn}`,
    color      : defaultGroupColor(group.viewColumn),
    isLocked   : false,
  };
}

/** Nombre a mostrar en la cabecera: el del usuario, o el derivado por defecto. */
export function getGroupLabel(group: BayGroup): string {
  return group.customLabel?.trim() || group.label;
}
