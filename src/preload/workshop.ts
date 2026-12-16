// Workshop preload: a narrow, typed API. The renderer never sees provider keys; parent calls
// require a token obtained by the parent unlock.
import { contextBridge, ipcRenderer } from 'electron';
import type { HostEvent } from '../shared/ipc';

const invoke = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(`ws:${channel}`, ...args);

const api = {
  boot: () => invoke('boot'),
  projects: {
    create: () => invoke('projects.create'),
    select: (id: string) => invoke('projects.select', id),
    goHome: () => invoke('projects.home'),
  },
  speech: {
    transcribe: (wav: ArrayBuffer) => invoke('speech.transcribe', wav),
    speak: (text: string) => invoke('speech.speak', text),
  },
  turn: {
    send: (input: unknown) => invoke('turn.send', input),
  },
  jobs: { retry: (jobId: string) => invoke('jobs.retry', jobId) },
  play: {
    open: (opts: unknown) => invoke('play.open', opts),
    bounds: (rect: { x: number; y: number; width: number; height: number }) => ipcRenderer.send('ws:play.bounds', rect),
    talk: () => invoke('play.talk'),
    resume: () => invoke('play.resume'),
    close: () => invoke('play.close'),
    highlight: (id: string | null) => invoke('play.highlight', id),
    pickMode: (on: boolean) => invoke('play.pickMode', on),
    focus: () => invoke('play.focus'),
  },
  preview: (ref: string) => invoke('preview', ref),
  inspireImage: (game: string) => invoke('inspire.image', game),
  parent: {
    status: () => invoke('parent.status'),
    unlock: (pin: string) => invoke('parent.unlock', pin),
    lock: (token: string) => invoke('parent.lock', token),
    view: (token: string, projectId?: string) => invoke('parent.view', token, projectId),
    update: (token: string, patch: unknown) => invoke('parent.update', token, patch),
    setKey: (token: string, provider: string, key: string) => invoke('parent.setKey', token, provider, key),
    testConnection: (token: string, provider: string) => invoke('parent.test', token, provider),
    setPin: (token: string, pin: string) => invoke('parent.setPin', token, pin),
    setProjectInstructions: (token: string, projectId: string, text: string) => invoke('parent.projectInstructions', token, projectId, text),
    importSkill: (token: string, scope: string, projectId?: string) => invoke('parent.importSkill', token, scope, projectId),
    toggleSkill: (token: string, id: string, enabled: boolean) => invoke('parent.toggleSkill', token, id, enabled),
    removeSkill: (token: string, id: string) => invoke('parent.removeSkill', token, id),
    rollback: (token: string, projectId: string) => invoke('parent.rollback', token, projectId),
    retryJob: (token: string, jobId: string) => invoke('parent.retryJob', token, jobId),
    codexHandoff: (token: string, projectId: string) => invoke('parent.codexHandoff', token, projectId),
    codexImport: (token: string, projectId: string) => invoke('parent.codexImport', token, projectId),
    testVoice: (token: string) => invoke('parent.testVoice', token),
    openDataFolder: (token: string) => invoke('parent.openData', token),
    exportDiagnostics: (token: string) => invoke('parent.exportDiagnostics', token),
    deleteProject: (token: string, projectId: string) => invoke('parent.deleteProject', token, projectId),
    quitApp: (token: string) => invoke('parent.quit', token),
  },
  onEvent: (cb: (e: HostEvent) => void) => {
    const listener = (_e: unknown, payload: HostEvent) => cb(payload);
    ipcRenderer.on('ws:event', listener);
    return () => ipcRenderer.removeListener('ws:event', listener);
  },
};

contextBridge.exposeInMainWorld('workshop', api);
export type WorkshopApi = typeof api;
