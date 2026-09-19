// Runtime configuration. When the editor is served by a WebSocket-capable
// server (e.g. the project's HTTP server that upgrades to SQRCTL), that server
// can inject the control endpoint so the editor connects to the engine over the
// network instead of running it locally. If no endpoint is provided, the editor
// falls back to the bundled local WASM/AudioWorklet engine.
//
// A server can supply config any of these ways (first wins):
//   1. window.SQRCTL_CONFIG = { wsUrl, localEngine }
//   2. a query parameter:  ?wsUrl=wss://host/sqrctl
//   3. a served file:      /sqrctl.config.json
// Without configuration, only the local WASM engine is used.
//
// `localEngine: false` forces the remote path even without an explicit URL.
export interface SqrctlConfig {
  wsUrl?: string;
  localEngine?: boolean;
}

declare global {
  interface Window {
    SQRCTL_CONFIG?: SqrctlConfig;
  }
}

const read = (raw: SqrctlConfig): SqrctlConfig => {
  let wsUrl = raw.wsUrl;
  if (!wsUrl) {
    const u = new URL(location.href);
    wsUrl = u.searchParams.get('wsUrl') ?? undefined;
  }
  return { wsUrl, localEngine: raw.localEngine ?? (wsUrl ? false : undefined) };
};

export async function resolveConfig(): Promise<SqrctlConfig> {
  const cfg = read(window.SQRCTL_CONFIG ?? {});
  if (cfg.wsUrl || cfg.localEngine !== undefined) return cfg;
  // Try a served config file.
  try {
    const res = await fetch('/sqrctl.config.json', { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as SqrctlConfig;
      if (json && typeof json === 'object') return read(json);
    }
  } catch {
    /* not served; fall through */
  }
  return cfg;
}

// Derive a same-origin WebSocket URL from the page location, as a last resort.
export function guessWsUrl(path = '/sqrctl'): string {
  const url = new URL(path, location.href);
  if (url.protocol === 'https:') url.protocol = 'wss:';
  if (url.protocol === 'http:') url.protocol = 'ws:';
  return url.href;
}
