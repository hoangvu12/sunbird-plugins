// Puts a plugin's pure helpers on `globalThis.ports[name]`, so the debug shell can run them on a
// sample payload without touching the account, like
// `.\scripts\dev.ps1 -Desktop -Eval "ports['unindent'].unindentMessage('...')"`.
export function expose(name: string, helpers: Record<string, unknown>) {
  const g = globalThis as { ports?: Record<string, unknown> };
  (g.ports ??= {})[name] = helpers;
  phoenix.onUnload(() => {
    delete g.ports?.[name];
  });
}
