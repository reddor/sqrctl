import { useCallback, useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/store';
import type { Sound } from '../editor/sampleCatalog';
import { drawSample } from './SampleWaveform';
import { decodeSample } from './useSamplePreview';

// A single disposable preview, independent of the song, mixer and worklet.
// Serialize decodes so fast keyboard navigation cannot queue a pile of PCM.
export function useLibraryPreview(open: boolean) {
  const muted = useEditor(s => !s.connected || s.localAudio && !s.audible);
  const [playing, setPlaying] = useState('');
  const [error, setError] = useState('');
  const [volume, setVolume] = useState(.65);
  const context = useRef<AudioContext>(), gain = useRef<GainNode>();
  const source = useRef<AudioBufferSourceNode>(), controller = useRef<AbortController>();
  const canvas = useRef<HTMLCanvasElement>(null), line = useRef<HTMLDivElement>(null);
  const anim = useRef(0), chain = useRef(Promise.resolve());
  const stop = useCallback(() => {
    controller.current?.abort();
    if (useEditor.getState().stopAudition === stop) useEditor.setState({ stopAudition: null });
    cancelAnimationFrame(anim.current);
    if (line.current) line.current.hidden = true;
    if (source.current) {
      source.current.onended = null;
      source.current.stop();
      source.current.disconnect();
      source.current = undefined;
    }
    setPlaying('');
  }, []);
  const clear = useCallback(() => {
    stop(); setError('');
    const c = canvas.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
  }, [stop]);
  useEffect(() => {
    if (!open || muted) clear();
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hide);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      stop();
      void context.current?.close(); context.current = undefined; gain.current = undefined;
    };
  }, [open, muted, stop, clear]);
  useEffect(() => { if (gain.current) gain.current.gain.value = volume; }, [volume]);

  function play(sound: Sound) {
    clear();
    const load = sound.load;
    if (!load || muted) return;
    if (sound.frames * sound.channels * 4 > 32 * 1024 ** 2) {
      setError('Preview limit is 32 MiB of decoded audio. Drag to use this sound on a native host.');
      return;
    }
    useEditor.getState().stopAudition?.();
    const active = controller.current = new AbortController();
    const signal = active.signal;
    let ctx: AudioContext;
    try {
      ctx = context.current ??= new AudioContext();
      if (!gain.current) {
        gain.current = ctx.createGain();
        gain.current.gain.value = volume;
        gain.current.connect(ctx.destination);
      }
    } catch (reason) { setError(String(reason)); return; }
    useEditor.setState({ stopAudition: stop });
    setPlaying(sound.id);
    void ctx.resume().catch(reason => { if (!signal.aborted) { stop(); setError(String(reason)); } });
    chain.current = chain.current.then(async () => {
      signal.throwIfAborted();
      const file = await load(signal);
      signal.throwIfAborted();
      const buffer = await decodeSample({ ...sound, file, cached: false, bytes: sound.frames * sound.channels * 4 });
      signal.throwIfAborted();
      if (canvas.current) drawSample(canvas.current, buffer, 0, buffer.length);
      const node = source.current = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(gain.current!);
      node.onended = stop;
      const start = ctx.currentTime;
      node.start();
      const tick = () => {
        if (signal.aborted || !line.current) return;
        line.current.hidden = false;
        line.current.style.left = Math.min(100, 100 * (ctx.currentTime - start) / buffer.duration) + '%';
        anim.current = requestAnimationFrame(tick);
      };
      tick();
    }).catch(reason => {
      if (!signal.aborted) { stop(); setError('Preview unavailable. ' + String(reason)); }
    });
  }
  return { playing, muted, canvas, line, play, stop, clear, volume, setVolume, error };
}
