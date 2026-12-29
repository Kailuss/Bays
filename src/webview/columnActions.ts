import { vscode } from './vscodeApi';

/** Fixed action vocabulary: no arbitrary command strings cross the webview boundary. */
export function initColumnActions(): void {
  document.getElementById('reload-window')?.addEventListener('click', () => {
    vscode.postMessage({ type: 'reloadWindow' });
  });
  document.getElementById('centre-editors')?.addEventListener('click', () => {
    vscode.postMessage({ type: 'centreEditors' });
  });
  document.getElementById('create-native-group')?.addEventListener('click', () => {
    vscode.postMessage({ type: 'createNativeGroup' });
  });
}
