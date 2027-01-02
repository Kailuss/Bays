import * as vscode from 'vscode';
import type { Bay } from '../../models/Bay';
import type { GroupSection, BayGroupColor } from '../../shared/protocol';
import { GROUP_COLORS } from '../../utils/groupColors';

const KEY = 'editors.visualGroups.v1';
const OVERFLOW = -1000000;
interface VisualGroup { id: number; label: string; color: BayGroupColor; locked?: boolean }
interface Stored { groups: VisualGroup[]; files: Record<string, number>; admitted?: Record<string, number> }
const defaults = (): VisualGroup[] => [
  { id: -1, label: 'Workspace', color: 'blue' },
  { id: -2, label: 'Claude', color: 'yellow' },
  { id: -3, label: 'Hermes', color: 'orange' },
];

/** Presentation only. Native group IDs and live tab objects are never changed. */
export class VisualGroupService {
  private data: Stored;
  private runtime = new Map<string, number>();
  private creating = false;
  private placements = new Map<string, { id: number; durable: boolean }>();
  private opaqueAdmitted = new Map<string, number>();

  constructor(private context: vscode.ExtensionContext, private refresh: () => void,
    private isHermes: (bay: Bay) => boolean = () => false) {
    const saved = context.workspaceState.get<Stored>(KEY);
    const groups = defaults();
    if (Array.isArray(saved?.groups)) {
      for (const group of saved.groups.slice(0, 100)) {
        if (!group || !Number.isSafeInteger(group.id) || group.id >= 0 || group.id === OVERFLOW || typeof group.label !== 'string'
          || !group.label.trim() || group.label.length > 60 || !GROUP_COLORS.includes(group.color)) { continue; }
        const index = groups.findIndex(item => item.id === group.id);
        const validated = { id: group.id, label: group.label, color: group.color, locked: group.locked === true };
        if (index >= 0) { groups[index] = validated; }
        else { groups.push(validated); }
      }
    }
    const order = new Map((Array.isArray(saved?.groups) ? saved.groups : []).slice(0, 100).map((item, index) => [item?.id, index]));
    groups.sort((a, b) => (order.get(a.id) ?? 100) - (order.get(b.id) ?? 100));
    const files: Record<string, number> = {};
    if (saved?.files && typeof saved.files === 'object') {
      for (const [uri, id] of Object.entries(saved.files).slice(0, 5000)) {
        if (groups.some(group => group.id === id)) { files[uri] = id; }
      }
    }
    const admitted: Record<string, number> = {};
    if (saved?.admitted && typeof saved.admitted === 'object') {
      for (const [uri, id] of Object.entries(saved.admitted).slice(0, 5000)) {
        if (groups.some(group => group.id === id && group.locked)) { admitted[uri] = id; }
      }
    }
    this.data = { groups, files, admitted };
  }

  groups(): VisualGroup[] { return this.data.groups.map(group => ({ ...group })); }

  async toggleLock(id: number): Promise<boolean> {
    const group = this.data.groups.find(item => item.id === id);
    if (!group) { return false; }
    group.locked = !group.locked;
    for (const [key, target] of Object.entries(this.data.admitted!)) {
      if (target === id) { delete this.data.admitted![key]; }
    }
    for (const [key, target] of this.opaqueAdmitted) {
      if (target === id) { this.opaqueAdmitted.delete(key); }
    }
    if (group.locked) {
      for (const [key, placement] of this.placements) {
        if (placement.id !== id) { continue; }
        if (placement.durable) { this.data.admitted![key] = id; }
        else { this.opaqueAdmitted.set(key, id); }
      }
    }
    await this.persist();
    return true;
  }

  async create(): Promise<void> {
    if (this.creating || this.data.groups.length >= 100) { return; }
    this.creating = true;
    try {
      const label = await vscode.window.showInputBox({ prompt: 'Add a visual divider inside Editors only — no VS Code split',
        placeHolder: 'List group name', validateInput: value => !value.trim() || value.trim().length > 60 ? 'Enter 1–60 characters' : undefined });
      if (!label?.trim() || label.trim().length > 60 || this.data.groups.some(group => group.label.toLowerCase() === label.trim().toLowerCase())) { return; }
      this.data.groups.push({ id: Math.min(...this.data.groups.map(group => group.id)) - 1, label: label.trim(), color: 'teal' });
      await this.persist();
    } finally { this.creating = false; }
  }

  async move(id: number, target: number, position: 'before' | 'after'): Promise<boolean> {
    if (id === target || !this.data.groups.some(group => group.id === id)
      || !this.data.groups.some(group => group.id === target) || !['before', 'after'].includes(position)) { return false; }
    const source = this.data.groups.find(group => group.id === id)!;
    this.data.groups = this.data.groups.filter(group => group !== source);
    const index = this.data.groups.findIndex(group => group.id === target);
    this.data.groups.splice(index + (position === 'after' ? 1 : 0), 0, source);
    await this.persist();
    return true;
  }

  async rename(id: number): Promise<void> {
    const group = this.data.groups.find(item => item.id === id);
    if (!group) { return; }
    const label = await vscode.window.showInputBox({ prompt: 'Rename this list-only group', value: group.label });
    if (!label?.trim() || label.trim().length > 60 || this.data.groups.some(item => item.id !== id && item.label.toLowerCase() === label.trim().toLowerCase())) { return; }
    group.label = label.trim();
    await this.persist();
  }

  async color(id: number): Promise<void> {
    const group = this.data.groups.find(item => item.id === id);
    if (!group) { return; }
    const color = await vscode.window.showQuickPick([...GROUP_COLORS], { title: 'List group colour' });
    if (!color || !GROUP_COLORS.includes(color as BayGroupColor)) { return; }
    group.color = color as BayGroupColor;
    await this.persist();
  }

  async assign(bay: Bay, id: number): Promise<boolean> {
    const group = this.data.groups.find(group => group.id === id);
    const key = bay.metadata.uri?.toString() ?? bay.metadata.tabInstance ?? bay.metadata.id;
    if (!group || (group.locked && this.placements.get(key)?.id !== id)) { return false; }
    if (group.locked) { return true; }
    delete this.data.admitted![key];
    this.opaqueAdmitted.delete(key);
    if (bay.metadata.uri) {
      this.data.files[bay.metadata.uri.toString()] = id;
      await this.persist();
    } else {
      // Opaque labels are not durable identities. Exact live seats only.
      this.runtime.set(bay.metadata.tabInstance ?? bay.metadata.id, id);
      this.refresh();
    }
    return true;
  }

  project(sections: GroupSection[], bays: Bay[], foreground: number | null): GroupSection[] {
    const byId = new Map(bays.map(bay => [bay.metadata.id, bay]));
    const output: GroupSection[] = this.data.groups.map(group => ({ header: { ...group, visual: true, locked: group.locked === true, active: false }, bays: [] }));
    const placements = new Map<string, { id: number; durable: boolean }>();
    for (const row of sections.flatMap(section => section.bays)) {
      const bay = byId.get(row.id);
      if (!bay) { continue; }
      const assigned = bay.metadata.uri ? this.data.files[bay.metadata.uri.toString()] : this.runtime.get(bay.metadata.tabInstance ?? bay.metadata.id);
      const automatic = this.isHermes(bay) ? -3
        : bay.metadata.bayType === 'webview' && (bay.metadata.viewType ?? '').toLowerCase().includes('claudevscodepanel') ? -2 : -1;
      const key = bay.metadata.uri?.toString() ?? bay.metadata.tabInstance ?? bay.metadata.id;
      const admitted = bay.metadata.uri ? this.data.admitted![key] : this.opaqueAdmitted.get(key);
      const frozen = output.find(item => item.header!.id === admitted && item.header!.locked);
      const preferred = output.find(item => item.header!.id === assigned) ?? output.find(item => item.header!.id === automatic)!;
      let section = frozen ?? (!preferred.header!.locked ? preferred : output.find(item => !item.header!.locked));
      if (!section) {
        section = { header: { id: OVERFLOW, label: 'New files (overflow)', color: 'teal', visual: true, locked: false, active: false }, bays: [] };
        output.push(section);
      }
      section.bays.push({ ...row, listGroupId: section.header!.id });
      placements.set(key, { id: section.header!.id, durable: !!bay.metadata.uri });
      if (row.active && row.groupId === foreground) { section.header!.active = true; }
    }
    this.placements = placements;
    return output;
  }

  private async persist(): Promise<void> {
    await this.context.workspaceState.update(KEY, this.data);
    this.refresh();
  }
}
