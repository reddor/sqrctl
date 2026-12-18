import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { SampleFile, Region } from '../editor/samples';
import { useEditor } from '../editor/store';

export async function decodeSample(sample: SampleFile) {
  const file = await sample.file.arrayBuffer();
  const decoder = new OfflineAudioContext(sample.channels, 1, sample.rate);
  const audio = await decoder.decodeAudioData(file);
  if (audio.length !== sample.frames || audio.numberOfChannels !== sample.channels)
    throw new Error('Browser decoder changed the source length or channel count.');
  return audio;
}

// Audition locally even when the synth runs on the native host, has no
// output connection, or the transport is stopped. Only the open editor
// holds a decoded preview, at the original rate for frame-accurate handles.
export function useSamplePreview(sample: SampleFile, cursor: RefObject<HTMLDivElement>) {
  const [buffer, setBuffer] = useState<AudioBuffer>();
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const context = useRef<AudioContext>();
  const source = useRef<AudioBufferSourceNode>();
  const animation = useRef(0);

  const stop = useCallback(() => {
    if (useEditor.getState().stopAudition === stop) useEditor.setState({ stopAudition: null });
    cancelAnimationFrame(animation.current);
    const active = source.current;
    source.current = undefined;
    if (active) {
      active.onended = null;
      active.stop();
      active.disconnect();
    }
    if (cursor.current) cursor.current.hidden = true;
    setPlaying(false);
  }, [cursor]);

  useEffect(() => {
    let cancelled = false;
    const decode = async () => {
      const audio = await decodeSample(sample);
      if (!cancelled) setBuffer(audio);
    };
    void decode().catch(reason => { if (!cancelled) setError('Preview unavailable. ' + String(reason)); });
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hide);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', hide);
      stop();
      void context.current?.close();
      context.current = undefined;
    };
  }, [sample, stop]);

  const audition = (region: Region, loop: boolean, speed: number, gain: number) => {
    if (!buffer || speed <= 0) return;
    useEditor.getState().stopAudition?.();
    setError('');
    try {
      const ctx = context.current ??= new AudioContext();
      const player = ctx.createBufferSource(), level = ctx.createGain();
      const { startFrame, endFrame, loopStart, loopEnd } = region;
      const rate = buffer.sampleRate;
      player.buffer = buffer;
      player.playbackRate.value = speed;
      player.loop = loop;
      player.loopStart = loopStart / rate;
      player.loopEnd = loopEnd / rate;
      level.gain.value = gain;
      player.connect(level).connect(ctx.destination);
      const started = ctx.currentTime;
      player.start(started, startFrame / rate, loop ? undefined : (endFrame - startFrame) / rate);
      source.current = player;
      player.onended = stop;
      useEditor.setState({ stopAudition: stop });
      void ctx.resume().catch(reason => { if (source.current === player) { stop(); setError(String(reason)); } });
      setPlaying(true);
      const animate = () => {
        if (source.current !== player) return;
        const line = cursor.current;
        if (line) {
          let frame = startFrame + (ctx.currentTime - started) * speed * rate;
          if (loop && frame >= loopEnd) frame = loopStart + (frame - loopEnd) % (loopEnd - loopStart);
          const fraction = (frame - Number(line.dataset.from)) / Number(line.dataset.span);
          line.hidden = fraction < 0 || fraction > 1;
          line.style.left = (fraction * 100) + '%';
        }
        animation.current = requestAnimationFrame(animate);
      };
      animate();
    } catch (reason) { stop(); setError(String(reason)); }
  };
  return { buffer, playing, error, audition, stop };
}
