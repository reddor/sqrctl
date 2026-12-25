import { useCallback, useEffect, useState } from 'react';
import { downloadDocument } from '../editor/documents';
import { hasPendingRecording, useEditor } from '../editor/store';

export type ProjectDownload = ReturnType<typeof useProjectDownload>;

export function useProjectDownload(allowed: boolean) {
  const [pending, setPending] = useState(false);
  const blocked = useEditor(s => !s.document || !!s.patternNode || hasPendingRecording(s));
  const disabled = !allowed || blocked || pending;
  const download = useCallback(async () => {
    if (disabled) return;
    setPending(true);
    try {
      const doc = await useEditor.getState().settledDocument();
      downloadDocument(doc);
      useEditor.getState().markSaved(doc);
    } catch (cause) { useEditor.getState().reportError(cause); }
    finally { setPending(false); }
  }, [disabled]);
  useEffect(() => {
    if (!allowed) return;
    const save = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
      if (document.querySelector('dialog[open], [role="dialog"]')) return;
      event.preventDefault();
      if (!event.repeat) void download();
    };
    window.addEventListener('keydown', save);
    return () => window.removeEventListener('keydown', save);
  }, [allowed, download]);
  return { allowed, disabled, pending, download };
}
