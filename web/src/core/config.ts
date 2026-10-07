// Runtime deployment configuration. Engine selection and hosted services are
// independent: a shared document may still render audio in each browser.
export interface SqrctlConfig {
  wsUrl?: string;
  localEngine?: boolean;
  // A hosting application may open a document in its own local recovery slot.
  document?: InitialDocument;
  menu?: {
    newProject?: boolean;
    openFile?: boolean;
    download?: boolean;
    connect?: boolean;
    about?: boolean;
  };
  services?: {
    snapshots?: string;
    projects?: string;
    sourceExport?: string;
  };
  links?: {
    home?: string;
    documentation?: string;
    source?: string;
    downloads?: string;
    account?: string;
    projects?: string;
    collaboration?: string;
  };
}

export interface InitialDocument { url: string; recoveryKey: string }

declare global {
  interface Window {
    SQRCTL_CONFIG?: SqrctlConfig;
  }
}

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

// Config and API responses may provide links, never executable URL schemes.
export function webUrl(value: unknown, base = location.href): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return;
  try {
    const url = new URL(value, base);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* Ignore malformed optional deployment settings. */ }
}

function readConfig(value: unknown): SqrctlConfig {
  const raw = object(value), cfg: SqrctlConfig = {};
  if (typeof raw.wsUrl === 'string' && raw.wsUrl.trim()) cfg.wsUrl = raw.wsUrl;
  if (typeof raw.localEngine === 'boolean') cfg.localEngine = raw.localEngine;
  if (raw.document !== undefined) {
    const document = object(raw.document), url = webUrl(document.url);
    if (!url || new URL(url).origin !== location.origin || typeof document.recoveryKey !== 'string' || !/^[a-zA-Z0-9:_-]{1,128}$/.test(document.recoveryKey))
      throw new Error('Invalid document launch configuration.');
    cfg.document = { url, recoveryKey: document.recoveryKey };
  }
  const menu = object(raw.menu);
  for (const key of ['newProject', 'openFile', 'download', 'connect', 'about'] as const) {
    if (typeof menu[key] === 'boolean') (cfg.menu ??= {})[key] = menu[key];
  }
  const services = object(raw.services);
  for (const key of ['snapshots', 'projects', 'sourceExport'] as const) {
    const url = webUrl(services[key]);
    if (url) (cfg.services ??= {})[key] = url;
  }
  const links = object(raw.links);
  for (const key of ['home', 'documentation', 'source', 'downloads', 'account', 'projects', 'collaboration'] as const) {
    const url = webUrl(links[key]);
    if (url) (cfg.links ??= {})[key] = url;
  }
  return cfg;
}

export async function resolveConfig(): Promise<SqrctlConfig> {
  let served: SqrctlConfig = {};
  // The host owns the meaning of its launch URLs. Only same-origin runtime
  // configuration is accepted, and explicit launches must never fail into an
  // unrelated local project.
  const selector = new URL(location.href).searchParams.get('config');
  const configUrl = selector === null ? '/sqrctl.config.json' : webUrl(selector);
  if (!configUrl || (selector !== null && new URL(configUrl).origin !== location.origin)) throw new Error('Invalid configuration URL.');
  // Always read deployment settings, even with an explicit engine override.
  // A bounded request keeps an unavailable config from blocking local startup.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(configUrl, { cache: 'no-store', signal: controller.signal, redirect: 'error' });
    if (!res.ok && selector !== null) throw new Error('This project link is unavailable. Return to the hosting site and try again.');
    if (res.ok) served = readConfig(await res.json());
  } catch (error) {
    if (selector !== null) throw error;
    /* Static/offline deployments use local defaults. */
  }
  finally { clearTimeout(timeout); }
  const injected = readConfig(window.SQRCTL_CONFIG);
  const cfg: SqrctlConfig = { ...served, ...injected };
  for (const key of ['menu', 'services', 'links'] as const) {
    if (served[key] || injected[key]) cfg[key] = { ...served[key], ...injected[key] };
  }
  // Engine precedence as a group: injected > query > served. An endpoint-only
  // override implies remote mode, even if the served mode was local.
  const queryUrl = new URL(location.href).searchParams.get('wsUrl');
  const engine = injected.wsUrl || injected.localEngine !== undefined ? { ...injected, wsUrl: injected.wsUrl ?? queryUrl ?? undefined }
    : queryUrl ? { wsUrl: queryUrl } : served;
  cfg.wsUrl = engine.wsUrl;
  cfg.localEngine = engine.localEngine ?? (engine.wsUrl ? false : undefined);
  if (cfg.document && cfg.localEngine === false) throw new Error('A document link must open in a local editor, not replace a shared engine.');
  return cfg;
}

// Derive a same-origin WebSocket URL from the page location, as a last resort.
export function guessWsUrl(path = '/sqrctl'): string {
  const url = new URL(path, location.href);
  if (url.protocol === 'https:') url.protocol = 'wss:';
  if (url.protocol === 'http:') url.protocol = 'ws:';
  return url.href;
}
