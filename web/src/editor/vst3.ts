export interface Vst3Control { id: number; name: string; default: number; steps?: number; unit?: string }
export interface Vst3Entry { id: string; name: string; module: string }
export interface Vst3Catalog { plugins: Vst3Entry[]; errors: { module: string; error: string }[] }
export interface Vst3Description { id: string; name: string; controls: Vst3Control[]; stateHex?: string; latencySamples: number }
export interface Vst3Frame { width: number; height: number; image: string | null }
export interface Vst3Editor {
  frame(): Promise<Vst3Frame>;
  input(event: Record<string, unknown>): Promise<void>;
  close(): Promise<void>;
}

// Steinberg's virtual codes differ from Windows VK and DOM keyCode values.
export function vst3Key(key: string): { character: number; keyCode: number } {
  const names: Record<string, number> = { Backspace: 1, Tab: 2, Clear: 3, Enter: 4, Pause: 5,
    Escape: 6, ' ': 7, End: 9, Home: 10, ArrowLeft: 11, ArrowUp: 12, ArrowRight: 13,
    ArrowDown: 14, PageUp: 15, PageDown: 16, Insert: 21, Delete: 22, Shift: 54, Control: 55, Alt: 56, Meta: 77 };
  const functionKey = /^F([1-9]|1[0-9]|2[0-4])$/.exec(key);
  const fn = functionKey ? Number(functionKey[1]) : 0;
  const character = key.length === 1 ? key.charCodeAt(0) : 0;
  const upper = key.toUpperCase();
  return { character, keyCode: names[key] ?? (fn ? (fn <= 12 ? 39 + fn : 52 + fn) :
    /^[A-Z0-9]$/.test(upper) ? upper.charCodeAt(0) - 48 + 128 : 0) };
}
export function vst3Controls(data: Record<string, unknown>): Vst3Control[] {
  return Array.isArray(data.controls) ? data.controls as Vst3Control[] : [];
}
