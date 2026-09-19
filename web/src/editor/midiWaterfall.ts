export interface MonitoredMidiEvent { sequence: number; time: number; message: number; source: string; origin: string }
export interface MidiCapture { id: string; generation: string; time: number; total: number; events: MonitoredMidiEvent[] }
export interface WaterfallNote { id: number; note: number; channel: number; velocity: number; start: number; end: number | null; released: boolean; owner: string }
export interface MidiHistory { generation: string; sequence: number; time: number; notes: WaterfallNote[]; pedals: Record<string, boolean>; dropped: boolean }
export const emptyMidiHistory = (): MidiHistory => ({ generation: '', sequence: 0, time: 0, notes: [], pedals: {}, dropped: false });
const ownerOf = (e: MonitoredMidiEvent) => `${e.source}:${e.origin}`;

// Consume an overlapping, bounded journal, not just the latest MIDI message.
// Engine timestamps preserve chords and short notes even between UI polls.
export function updateMidiHistory(previous: MidiHistory, capture: MidiCapture): MidiHistory {
  const reset = capture.generation !== previous.generation || capture.total < previous.sequence || capture.time < previous.time;
  const state = reset ? emptyMidiHistory() : previous;
  const fresh = capture.events.filter((event) => event.sequence > state.sequence);
  const missed = !!fresh.length && fresh[0].sequence > state.sequence + 1;
  const notes = state.notes.filter((note) => note.end === null || note.end >= capture.time - 16).map((note) => ({ ...note }));
  const pedals = missed ? {} : { ...state.pedals };
  if (missed) for (const note of notes) if (note.end === null) note.end = fresh[0].time;
  for (const event of fresh) {
    const { message, time } = event, owner = ownerOf(event);
    const type = message & 0xf0, channel = message & 15, key = `${owner}:${channel}`;
    const a = (message >> 8) & 127, b = (message >> 16) & 127;
    const active = notes.filter((note) => note.end === null && note.owner === owner && note.channel === channel);
    if (!message) {
      // Engine stop/panic/source cleanup is not necessarily an ordinary MIDI CC.
      for (const note of notes) if (note.end === null && (event.source === '0' || note.owner === owner)) note.end = time;
      for (const pedal of Object.keys(pedals)) if (event.source === '0' || pedal.startsWith(`${owner}:`)) delete pedals[pedal];
    } else if (type === 0x90 && b > 0) {
      notes.push({ id: event.sequence, note: a, channel, velocity: b, start: time, end: null, released: false, owner });
    } else if (type === 0x80 || type === 0x90) {
      const note = active.find((note) => note.note === a && !note.released);
      if (note) { note.released = true; if (!pedals[key]) note.end = time; }
    } else if (type === 0xb0) {
      if (a === 64 || a === 121) {
        pedals[key] = a === 64 && b >= 64;
        if (!pedals[key]) for (const note of active) if (note.released) note.end = time;
      } else if (a === 120 || a === 123) {
        for (const note of active) { note.released = true; if (a === 120 || !pedals[key]) note.end = time; }
        if (a === 120) delete pedals[key];
      }
    }
  }
  return { generation: capture.generation, sequence: capture.total, time: capture.time, notes: notes.slice(-4096), pedals, dropped: state.dropped || missed || notes.length > 4096 };
}
