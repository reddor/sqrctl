export interface OscOutputConfig {
  host: string;
  port: number;
  address: string;
  mode: 'continuous' | 'trigger';
  rate: number;
  format: 'float' | 'int' | 'bool';
  enabled: boolean;
}
export interface OscOutputStatus {
  available: boolean;
  reason?: string;
  dropped?: number;
  nodes?: { nodeId: string; state: 'disabled' | 'ready' | 'error'; sent: number; failed: number; error: string }[];
}
export function oscOutputConfig(data: Record<string, unknown>): OscOutputConfig {
  return {
    host: String(data.host ?? '127.0.0.1'), port: Number(data.port ?? 9001),
    address: String(data.address ?? '/value'), mode: data.mode === 'trigger' ? 'trigger' : 'continuous',
    rate: Number(data.rate ?? 60), format: data.format === 'int' || data.format === 'bool' ? data.format : 'float',
    enabled: data.enabled === true,
  };
}
