import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useEditor } from '../editor/store';
import { vst3Key, type Vst3Editor } from '../editor/vst3';
import './vst3Editor.css';

const modifiers = (e: { shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }) =>
  (e.shiftKey ? 1 : 0) | (e.altKey ? 2 : 0) | (e.ctrlKey ? 4 : 0) | (e.metaKey ? 8 : 0);

export function Vst3EditorDialog({ nodeId, name, onClose }: { nodeId: string; name: string; onClose(): void }) {
  const openEditor = useCallback(() => useEditor.getState().openVst3Editor(nodeId), [nodeId]);
  return createPortal(<Vst3EditorView name={name} openEditor={openEditor} onClose={onClose} />, document.body);
}

export function Vst3EditorView({ name, openEditor, onClose, standalone = false }: {
  name: string;
  openEditor(signal: AbortSignal): Promise<Vst3Editor>;
  onClose(): void;
  standalone?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const send = useRef<(event: Record<string, unknown>) => void>(() => {});
  const lastClick = useRef({ at: -1000, button: -1, x: 0, y: 0 });
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [size, setSize] = useState({ width: 640, height: 360 });
  useEffect(() => {
    const element = dialog.current!;
    const previous = document.activeElement;
    if (standalone) element.show(); else element.showModal();
    return () => { element.close(); if (previous instanceof HTMLElement) previous.focus(); };
  }, [standalone]);
  useEffect(() => {
    let stopped = false, timer = 0, owner: Vst3Editor | undefined, sending = false;
    const abort = new AbortController();
    const queue: Record<string, unknown>[] = [];
    const fail = (e: unknown) => {
      if (stopped) return;
      stopped = true; window.clearTimeout(timer); queue.length = 0;
      setError(e instanceof Error ? e.message : String(e));
      void owner?.close().catch(() => {});
    };
    const flush = async () => {
      if (sending || !owner) return;
      sending = true;
      try { while (!stopped && queue.length) await owner.input(queue.shift()!); }
      catch (e) { fail(e); }
      finally { sending = false; }
    };
    send.current = event => {
      if (stopped || !owner) return;
      // Coalesce motion, preserving button/key transitions and release ordering.
      if (event.type === 'pointer.move' && queue.at(-1)?.type === 'pointer.move') queue[queue.length - 1] = event;
      else if (queue.length < 64) queue.push(event);
      else { queue.length = 0; queue.push({ type: 'release' }); }
      void flush();
    };
    const release = () => send.current({ type: 'release' });
    const visibility = () => { if (document.hidden) release(); };
    const surface = canvas.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault(); e.stopPropagation();
      const rect = surface.getBoundingClientRect();
      send.current({ type: 'wheel', x: Math.round((e.clientX - rect.left) * surface.width / rect.width),
        y: Math.round((e.clientY - rect.top) * surface.height / rect.height),
        delta: Math.max(-1200, Math.min(1200, -e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 120 : 1))), modifiers: modifiers(e) });
    };
    surface.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('blur', release); document.addEventListener('visibilitychange', visibility);
    const poll = async () => {
      const start = performance.now();
      try {
        const frame = await owner!.frame();
        if (stopped) return;
        if (frame.image && !document.hidden) {
          const bytes = Uint8Array.from(atob(frame.image.slice(frame.image.indexOf(',') + 1)), c => c.charCodeAt(0));
          const image = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
          if (stopped) { image.close(); return; }
          const surface = canvas.current!;
          if (surface.width !== frame.width || surface.height !== frame.height) {
            surface.width = frame.width; surface.height = frame.height;
            setSize({ width: frame.width, height: frame.height });
          }
          surface.getContext('2d')!.drawImage(image, 0, 0);
          image.close();
          setReady(true);
        }
        // One outstanding frame including decode. Hidden tabs retain only a
        // low-rate lease heartbeat; no image queue or video codec latency.
        timer = window.setTimeout(() => void poll(), document.hidden ? 2000 : Math.max(0, 1000 / 30 - (performance.now() - start)));
      } catch (e) { fail(e); }
    };
    void openEditor(abort.signal).then(value => {
      owner = value;
      if (stopped) { void value.close().catch(() => {}); return; }
      void poll();
    }).catch(fail);
    const close = () => {
      stopped = true; window.clearTimeout(timer); queue.length = 0; send.current = () => {};
      abort.abort();
      void owner?.close().catch(() => {});
    };
    window.addEventListener('pagehide', close);
    return () => {
      close();
      window.removeEventListener('pagehide', close);
      window.removeEventListener('blur', release); document.removeEventListener('visibilitychange', visibility);
      surface.removeEventListener('wheel', wheel);
    };
  }, [openEditor]);
  const coordinates = (e: { clientX: number; clientY: number }) => {
    const surface = canvas.current!, rect = surface.getBoundingClientRect();
    return { x: Math.round((e.clientX - rect.left) * surface.width / rect.width),
      y: Math.round((e.clientY - rect.top) * surface.height / rect.height) };
  };
  const pointer = (type: string, e: PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault(); e.stopPropagation();
    if (!e.isPrimary) return;
    const point = coordinates(e); let doubleClick = false;
    if (type === 'pointer.down') {
      e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId);
      const previous = lastClick.current;
      doubleClick = e.timeStamp - previous.at < 500 && previous.button === e.button &&
        Math.abs(previous.x - point.x) < 4 && Math.abs(previous.y - point.y) < 4;
      lastClick.current = { at: doubleClick ? -1000 : e.timeStamp, button: e.button, ...point };
    }
    send.current({ type, ...point, button: e.button, modifiers: modifiers(e), doubleClick });
    if (type === 'pointer.up' && !e.buttons) e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const key = (type: string, e: KeyboardEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (e.key === 'Tab') return; // Keep native dialog keyboard navigation accessible.
    e.preventDefault(); send.current({ type, ...vst3Key(e.key), modifiers: modifiers(e) });
  };
  return <dialog ref={dialog} className={`vst3-editor-dialog${standalone ? ' vst3-editor-window' : ''}`} aria-label={`${name} plugin UI`}
    onCancel={e => { e.preventDefault(); onClose(); }} onKeyDown={e => e.stopPropagation()}>
    {!standalone && <header><strong>{name}</strong><button onClick={onClose} aria-label="Close plugin UI">Close</button></header>}
    {!standalone && <p className="vst3-stream-info">Native plugin UI · LAN stream · up to 30 fps. Click the image to control the plugin.</p>}
    {!ready && !error && <p role="status">Opening plugin editor…</p>}
    {error && <p className="prop-error" role="alert">{error}</p>}
    <canvas ref={canvas} width={640} height={360} tabIndex={0} role="application" aria-label="Remote plugin editor"
      style={{ width: standalone ? `min(100vw, calc(100dvh * ${size.width / size.height}))` : `min(${size.width}px, 85vw, calc(72dvh * ${size.width / size.height}))`, display: ready ? 'block' : 'none' }}
      onPointerEnter={e => pointer('pointer.move', e)}
      onPointerLeave={e => { if (e.isPrimary) send.current({ type: 'pointer.leave' }); }}
      onPointerDown={e => pointer('pointer.down', e)} onPointerMove={e => pointer('pointer.move', e)}
      onPointerUp={e => pointer('pointer.up', e)} onPointerCancel={() => send.current({ type: 'release' })}
      onLostPointerCapture={e => { if (e.buttons) send.current({ type: 'release' }); }}
      onBlur={() => send.current({ type: 'release' })} onContextMenu={e => e.preventDefault()}
      onKeyDown={e => key('key.down', e)} onKeyUp={e => key('key.up', e)} />
    {!standalone && <p className="vst3-stream-info">Plugin parameters are saved with the patch. The plugin’s own popup windows and file dialogs are not streamed.</p>}
  </dialog>;
}
