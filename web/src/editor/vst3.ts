export interface Vst3Control { id: number; name: string; default: number; steps?: number; unit?: string }
export interface Vst3Entry { id: string; name: string; module: string }
export interface Vst3Catalog { plugins: Vst3Entry[]; errors: { module: string; error: string }[] }
export interface Vst3Description { id: string; name: string; controls: Vst3Control[]; stateHex?: string; latencySamples: number }
export function vst3Controls(data: Record<string, unknown>): Vst3Control[] {
  return Array.isArray(data.controls) ? data.controls as Vst3Control[] : [];
}
