import { useEffect, useRef, useState } from 'react';
import { controllerActions, controllerBindingLabel, controllerModes, controllerProfile, controllerProfiles, controllerTargets, detectController, isKnob, type ControllerMode } from '../core/controllers';
import { controllerParameters } from '../editor/controllerParameters';
import { useEditor } from '../editor/store';

export function MidiControllerSettings({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const state = useEditor();
  const [busy, setBusy] = useState(false);
  const inputs = state.midiDevices.filter(d => d.provider === 'browser' && d.direction === 'input');
  const profile = controllerProfile(state.midiControllerProfile);
  const parameters = controllerParameters(state.document, state.selected, state.types);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => { useEditor.getState().learnMidiController(null); element.close(); };
  }, []);
  const action = async (run: () => Promise<void>) => {
    setBusy(true); state.learnMidiController(null);
    try { await run(); } finally { setBusy(false); }
  };
  return <dialog ref={dialog} className="dialog midi-controller-dialog" aria-labelledby="midi-controller-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <div className="section-heading"><h2 id="midi-controller-title">MIDI controller settings</h2><button aria-label="Close MIDI controller settings" onClick={onClose}>Close</button></div>
    <div className="midi-controller-ports">
      <label>Keyboard input<select aria-label="Controller keyboard input" disabled={busy} value={state.masterMidiId ?? ''}
        onChange={e => void action(() => state.setMasterMidi(e.target.value || null))}>
        <option value="">Disconnected</option>
        {inputs.map(d => <option key={d.id} value={d.id} disabled={d.id === state.midiControllerId}>{d.name}</option>)}
      </select></label>
      <label>Device profile<select aria-label="MIDI controller profile" disabled={!state.masterMidiId || busy} value={profile.id}
        onChange={e => state.setMidiControllerProfile(e.target.value)}>
        {controllerProfiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <label>Separate control input<select aria-label="MIDI control input" disabled={!state.masterMidiId || busy} value={state.midiControllerId ?? ''}
        onChange={e => void action(() => state.setMidiController(e.target.value || null))}>
        <option value="">None — learn on keyboard input</option>
        {inputs.filter(d => d.id !== state.masterMidiId).map(d => <option key={d.id} value={d.id}>
          {d.name}{detectController(d).id === profile.id && profile.portRole(d) === 'control' ? ' · Control port' : ''}
        </option>)}
      </select></label>
    </div>
    <p className="muted">{profile.help}</p>
    <p className="muted">Learn an action, then press its hardware button. For knobs, turn the control. Mappings are saved in this browser for this pair of inputs. Keys and pads play the selected MIDI destination.</p>
    <p role="status">{state.midiLearning ? `Listening — ${isKnob(state.midiLearning) ? 'turn a knob' : 'press a button'}…` : state.midiLastControl ?? ''}</p>
    <div className="midi-controller-mappings">
      {controllerTargets.map(target => {
        const binding = state.midiControllerBindings.find(b => b.target === target);
        const knob = isKnob(target), parameter = knob ? parameters[Number(target.slice(4)) - 1] : undefined;
        const label = knob ? `Knob ${target.slice(4)}` : controllerActions[target as keyof typeof controllerActions];
        const learning = state.midiLearning === target;
        return <div className="midi-controller-mapping" key={target}>
          <div><strong>{label}</strong>{knob && <span className="muted">{parameter ? `${parameter.port.label ?? parameter.port.id}${parameter.connected ? ' (wired; skipped)' : ''}` : parameters.length ? 'No parameter in this slot' : 'Select a node with parameters'}</span>}
            <span className="muted">{binding ? controllerBindingLabel(binding) : 'Unassigned'}</span>
          </div>
          {knob && binding && <select aria-label={`${label} mode`} value={binding.mode}
            onChange={e => state.updateMidiControllerBinding(target, { ...binding, mode: e.target.value as ControllerMode })}>
            {Object.entries(controllerModes).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>}
          <button disabled={!state.masterMidiId || busy} aria-label={`${learning ? 'Cancel learning' : 'Learn'} ${label}`} aria-pressed={learning}
            onClick={() => state.learnMidiController(learning ? null : target)}>{learning ? 'Cancel' : 'Learn'}</button>
          {binding && <button aria-label={`Clear ${label}`} onClick={() => { state.learnMidiController(null); state.updateMidiControllerBinding(target, null); }}>Clear</button>}
        </div>;
      })}
    </div>
    <p className="muted">Knobs follow the first eight parameters of the selected node, using each slider’s range. Close this dialog to select a node. Wired parameters are skipped.</p>
    {state.lastError && <p className="prop-error" role="alert">{state.lastError}</p>}
    <div className="actions"><button disabled={busy} onClick={() => void action(state.enableBrowserMidi)}>Refresh devices</button><button onClick={onClose}>Close</button></div>
  </dialog>;
}
