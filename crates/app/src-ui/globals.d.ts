// What Tauri puts on `window` (withGlobalTauri is on), typed for the parts this app uses.
interface TauriGlobal {
  core: { invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown> };
  event: { listen<T>(event: string, handler: (event: { payload: T }) => void): Promise<() => void> };
  webview: { getCurrentWebview(): { setZoom(factor: number): Promise<void> } };
}
interface Window {
  __TAURI__?: TauriGlobal;
}
