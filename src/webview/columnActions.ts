import { vscode } from './vscodeApi';

/** Fixed action vocabulary: no arbitrary command strings cross the webview boundary. */
export function initColumnActions(): void {
  if (document.querySelector('nav[aria-label="Editors column actions"]')) {
    let scheduled = false;
    const reportGeometry = () => {
      if (scheduled) { return; }
      scheduled = true;
      requestAnimationFrame(() => { scheduled = false; vscode.postMessage({ type: 'editorsGeometry' }); });
    };
    window.addEventListener('resize', reportGeometry);
    reportGeometry();
  }
  document.getElementById('reload-window')?.addEventListener('click', () => {
    vscode.postMessage({ type: 'reloadWindow' });
  });
  document.getElementById('centre-editors')?.addEventListener('click', () => {
    vscode.postMessage({ type: 'centreEditors' });
  });
  document.getElementById('create-editor-group')?.addEventListener('click', () => {
    vscode.postMessage({ type: 'createEditorGroup' });
  });
  document.getElementById('create-native-group')?.addEventListener('click', () => {
    vscode.postMessage({ type: 'createNativeGroup' });
  });
}
