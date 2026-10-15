import { categoryOf } from './nodeColors';
import { useEditor } from '../editor/store';
import { defaultAddPosition } from '../editor/graph';
import { usePresetLibrary } from '../presets/store';
import { PresetLibrary } from './PresetLibrary';
import { inInstrument } from '../editor/mixer';
import { LibraryGroup } from './LibraryGroup';

// The node library. Grouped by category; drag an item onto the canvas or click
// to add it. Each row shows the category colour and the port signature.
export function Palette() {
  const presets = usePresetLibrary((s) => s.open);
  const types = useEditor((s) => s.types);
  const createNode = useEditor((s) => s.createNode);
  const document = useEditor((s) => s.document);
  const currentGroup = useEditor((s) => s.currentGroup);

  const byCategory = new Map<string, string[]>();
  for (const t of types.values()) {
    if (t.type === 'master' || t.type === 'mixer.sum') continue;
    if (t.type.startsWith('mixer.') && document && inInstrument(document, currentGroup)) continue;
    if (['midi.note', 'midi.arpeggiator', 'vst3', 'osc.output'].includes(t.type) && document && inInstrument(document, currentGroup)) continue;
    const cat = categoryOf(t.type).name;
    if (!byCategory.has(cat)) byCategory.set(cat, []);
    byCategory.get(cat)!.push(t.type);
  }

  return (
    <div className="panel palette">
      <div className="palette-tabs"><button aria-pressed={!presets} onClick={() => usePresetLibrary.getState().setOpen(false)}>Nodes</button><button aria-pressed={presets} onClick={() => usePresetLibrary.getState().setOpen(true)}>Presets</button></div>
      {presets ? <PresetLibrary /> : <>
      <button className="starter-button" onClick={() => void useEditor.getState().addStarterInstrument()}>+ Starter instrument</button>
      {[...byCategory.entries()].map(([cat, types2]) => (
        <LibraryGroup key={cat} title={cat} count={types2.length}>
          {types2
            .sort((a, b) => a.localeCompare(b))
            .map((type) => {
              const descriptor = types.get(type);
              if (!descriptor) return null;
              const color = categoryOf(type).color;
              const inCount = descriptor.inputs.length;
              const outCount = descriptor.outputs.length;
              return (
                <div
                  key={type}
                  className="palette-item"
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData('application/sqrctl-node', type)}
                  onClick={() => {
                    const pos: [number, number] = document ? defaultAddPosition(document, currentGroup, types) : [40, 40];
                    void createNode(type, pos);
                  }}
                  title={`${type} — ${inCount} in / ${outCount} out`}
                >
                  <span className="dot" style={{ background: color }} />
                  <span className="type">{type}</span>
                  <span className="hint">
                    {inCount}·{outCount}
                  </span>
                </div>
              );
            })}
        </LibraryGroup>
      ))}</>}
    </div>
  );
}
