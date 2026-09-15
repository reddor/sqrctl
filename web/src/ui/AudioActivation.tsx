import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/store';

export function AudioActivation() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const activate = async () => {
    setPending(true);
    setError(null);
    await useEditor.getState().setAudible(true);
    if (!useEditor.getState().audioActivated) {
      setError(useEditor.getState().lastError || 'Audio could not start. Please try again.');
      setPending(false);
    }
  };
  return <dialog ref={dialog} className="audio-activation" aria-labelledby="audio-activation-title" aria-describedby="audio-activation-description" onCancel={(e) => e.preventDefault()}>
    <svg className="audio-activation-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4V5Z" strokeLinejoin="round" />
      <path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14" strokeLinecap="round" />
    </svg>
    <h2 id="audio-activation-title">Enable audio</h2>
    <p id="audio-activation-description">Click below to activate sound in this browser.</p>
    {error && <p className="prop-error" role="alert">{error}</p>}
    <button autoFocus className="primary" disabled={pending} onClick={() => void activate()}>{pending ? 'Activating…' : 'Enable audio'}</button>
  </dialog>;
}
