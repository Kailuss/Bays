import * as vscode from 'vscode';
import { BayGroup, BayGroupColor, defaultGroupColor } from '../../models/BayGroup';
import { Logger } from '../../platform/logger';
import { parseGroupColor } from '../../utils/groupColors';

const STORAGE_KEY = 'bays.groupCustomizations';

/** Lo que el usuario puede personalizar de un grupo. Todo opcional: una entrada
 *  vacía se borra del almacén en lugar de guardarse con valores por defecto. */
export type GroupCustomization = {
  label ?: string;
  /** Sin valor = automático: el color derivado de la columna. */
  color ?: BayGroupColor;
  locked?: boolean;
};

/**
 * Persiste nombre, color y bloqueo por grupo en el `workspaceState`.
 *
 * Persists each native group's latest column, following public TabGroup object
 * identity during moves/renumbering. Across reloads VS Code restores those
 * positions; no unsupported durable native group ID is inferred.
 */
export class GroupCustomizationService {
  private data: Record<string, GroupCustomization>;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.data = { ...context.workspaceState.get<Record<string, GroupCustomization>>(STORAGE_KEY, {}) };
    // Lo guardado puede ser de la paleta anterior: un `purple` se lee como su
    // heredero, y un nombre que ya no existe vuelve al color automático en vez
    // de viajar al cliente como un color que no sabe dibujar. Se normaliza en
    // memoria y se escribe con la siguiente elección, no aquí.
    for (const [key, custom] of Object.entries(this.data)) {
      if (custom.color === undefined) { continue; }
      this.data[key] = { ...custom, color: parseGroupColor(custom.color) };
    }
    const native = vscode.window?.tabGroups;
    if (native && typeof native.onDidChangeTabGroups === 'function') {
      let positions = new Map(native.all.map(group => [group, group.viewColumn]));
      const subscription = native.onDidChangeTabGroups(() => {
        const groups = [...native.all];
        const previous = this.data;
        const next = { ...previous };
        for (const [group, column] of positions) {
          if (!groups.includes(group) || group.viewColumn !== column) { delete next[String(column)]; }
        }
        for (const group of groups) {
          const column = positions.get(group);
          if (column !== undefined && previous[String(column)]) { next[String(group.viewColumn)] = previous[String(column)]; }
        }
        positions = new Map(groups.map(group => [group, group.viewColumn]));
        if (JSON.stringify(next) !== JSON.stringify(this.data)) {
          this.data = next;
          void this.persist();
        }
      });
      context.subscriptions?.push(subscription);
    }
  }

  get(groupId: number): GroupCustomization | undefined {
    return this.data[String(groupId)];
  }

  /**
   * Vuelca la personalización almacenada sobre un grupo recién construido.
   * Siempre escribe los tres campos: un grupo reciclado no puede quedarse con
   * el color o el bloqueo del anterior ocupante de esa columna.
   */
  apply(group: BayGroup): void {
    const custom      = this.get(group.id);
    group.customLabel = custom?.label;
    group.color       = custom?.color  ?? defaultGroupColor(group.viewColumn);
    group.isLocked    = custom?.locked ?? false;
  }

  setLabel(groupId: number, label: string | undefined): Promise<void> {
    return this.patch(groupId, { label: label?.trim() || undefined });
  }

  /** `undefined` devuelve el grupo al color automático de su columna. */
  setColor(groupId: number, color: BayGroupColor | undefined): Promise<void> {
    return this.patch(groupId, { color });
  }

  setLocked(groupId: number, locked: boolean): Promise<void> {
    return this.patch(groupId, { locked: locked || undefined });
  }

  /** Aplica un parche y poda las claves vacías para no acumular ruido. */
  private async patch(groupId: number, patch: GroupCustomization): Promise<void> {
    const key  = String(groupId);
    const next = { ...this.data[key], ...patch };

    for (const field of Object.keys(next) as (keyof GroupCustomization)[]) {
      if (next[field] === undefined) { delete next[field]; }
    }

    if (Object.keys(next).length === 0) { delete this.data[key]; }
    else                                { this.data[key] = next; }

    await this.persist();
  }

  private async persist(): Promise<void> {
    try {
      await this.context.workspaceState.update(STORAGE_KEY, this.data);
    } catch (err) {
      Logger.error('[GroupCustomization] Failed to persist group customizations', err);
    }
  }
}
