// Minimal sandboxed preload for generated games. It exposes exactly one fixed message channel
// in each direction and nothing else: no Node, no workshop IPC, no settings.
import { contextBridge, ipcRenderer } from 'electron';

let listener: ((msg: unknown) => void) | null = null;
ipcRenderer.on('gw:to-game', (_e, msg) => { if (listener) listener(msg); });

contextBridge.exposeInMainWorld('gwHost', Object.freeze({
  post(msg: unknown) {
    // Structured-clone a plain copy only.
    ipcRenderer.send('gw:from-game', JSON.parse(JSON.stringify(msg ?? null)));
  },
  onMessage(cb: (msg: unknown) => void) {
    if (typeof cb === 'function') listener = cb;
  },
}));
