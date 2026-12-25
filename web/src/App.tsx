import { useEffect, useRef, useState } from 'react';
import { hasPendingRecording, useEditor } from './editor/store';
import { useLiveConnections } from './editor/monitor';
import { PatchWorkspace } from './ui/PatchWorkspace';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { Toolbar } from './ui/Toolbar';
import { StatusBar } from './ui/StatusBar';
import { useProjectDownload } from './ui/useProjectDownload';
import { ConnectDialog } from './ui/ConnectDialog';
import { resolveConfig, type SqrctlConfig } from './core/config';
import { SavePresetDialog } from './ui/PresetLibrary';
import { PatternEditor, type PatternEditorHandle } from './ui/PatternEditor';
import { WaveEditor } from './ui/WaveEditor';
import { SampleLibrary } from './ui/SampleLibrary';
import { AudioActivation } from './ui/AudioActivation';
import { Mixer } from './ui/Mixer';
import { SequencingWorkspace } from './ui/SequencingWorkspace';
import { registerPwa, reloadPwa, type UpdateStatus } from './core/pwa';

export function App() {
  useLiveConnections();
  const [config, setConfig] = useState<SqrctlConfig>({});
  const projectDownload = useProjectDownload(config.menu?.download !== false);
  const [update, setUpdate] = useState<UpdateStatus>();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [mixerOpen, setMixerOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState<boolean>();
  const [editorMixerOpen, setEditorMixerOpen] = useState(false);
  const [projectKey, setProjectKey] = useState(0);
  const connect = useEditor((s) => s.connect);
  const document = useEditor((s) => s.document);
  const connected = useEditor((s) => s.connected);
  const needsAudioActivation = useEditor((s) => s.connected && s.localAudio && !s.audioActivated);
  const recording = useEditor(hasPendingRecording);
  const recovery = useEditor((s) => s.recoveryDraft);
  const recoveryError = useEditor((s) => s.recoveryError);
  const recoveryConflict = useEditor((s) => s.recoveryConflict);
  const localRecovery = useEditor((s) => s.transportKind === 'local');
  const presetToSave = useEditor((s) => s.presetToSave);
  const patternNode = useEditor((s) => s.patternNode);
  const patternId = useEditor(s => s.patternId), workspace = useEditor(s => s.workspace);
  const pattern = document?.nodes.find((n) => n.id === patternNode);
  const patternEditor = useRef<PatternEditorHandle>(null);
  const switchWorkspace = async (view: typeof workspace) => {
    if (pattern && !await patternEditor.current?.applyAndClose()) return;
    useEditor.getState().setWorkspace(view);
  };
  const applyUpdate = async () => {
    if (pattern && !await patternEditor.current?.apply()) return;
    try { await useEditor.getState().settledDocument(); }
    catch (error) { useEditor.getState().reportError(error); return; }
    if (hasPendingRecording(useEditor.getState()) || useEditor.getState().hasPendingEdits()) return;
    useEditor.getState().flushRecovery();
    if (useEditor.getState().recoveryError || useEditor.getState().recoveryDraft) return;
    await reloadPwa(setUpdate);
  };
  const toggleRecord = async () => {
    if (pattern && !await patternEditor.current?.apply()) return;
    await useEditor.getState().toggleRecord();
  };
  useEffect(() => { if (!patternNode) setEditorMixerOpen(false); }, [patternNode]);
  useEffect(() => { if (patternNode && !pattern) useEditor.getState().closePattern(); }, [patternNode, pattern]);

  // A remote engine must be configured explicitly. Local startup failures stay
  // local, including offline launches; never probe a WebSocket server.
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      let cfg: SqrctlConfig;
      try { cfg = await resolveConfig(); }
      catch (error) { if (!controller.signal.aborted) useEditor.getState().reportError(error); return; }
      if (controller.signal.aborted) return;
      setConfig(cfg);
      if (cfg.localEngine === false) {
        try {
          await connect('ws', cfg.wsUrl ? { wsUrl: cfg.wsUrl } : undefined);
        } catch {
          setDialogOpen(true);
        }
        return;
      }
      void registerPwa(setUpdate, controller.signal);
      try {
        await connect('local', cfg.document ? { document: cfg.document } : undefined);
      } catch (error) {
        useEditor.getState().reportError(error);
      }
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const flush = () => useEditor.getState().flushRecovery();
    const unload = (event: BeforeUnloadEvent) => {
      flush();
      const state = useEditor.getState();
      // Only committed edits can be written synchronously during unload.
      if (state.hasPendingEdits() || patternEditor.current?.unsynced || hasPendingRecording(state)
        || (state.dirty && state.recoveryError)) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', unload);
    const visibility = () => { if (globalThis.document.visibilityState === 'hidden') flush(); };
    globalThis.document.addEventListener('visibilitychange', visibility);
    return () => { window.removeEventListener('pagehide', flush); window.removeEventListener('beforeunload', unload); globalThis.document.removeEventListener('visibilitychange', visibility); };
  }, []);

  return (
    <div className="app">
      <div>
        <Toolbar config={config} projectDownload={projectDownload} onOpenConnect={() => setDialogOpen(true)} onProjectLoaded={() => setProjectKey(key => key + 1)}
          samplesOpen={!!libraryOpen && !pattern} onToggleSamples={() => setLibraryOpen(!libraryOpen)}
          onWorkspaceSelect={switchWorkspace} onRecord={toggleRecord} mixerOpen={pattern ? editorMixerOpen : mixerOpen}
          onToggleMixer={() => pattern ? setEditorMixerOpen(open => !open) : setMixerOpen(open => !open)} />
        {update && <div className="recovery-banner" role="status">
          <span>{recording ? 'New version available. Finish recording before reloading.'
            : update === 'other-windows' ? 'Close other SQRCTL tabs and app windows, then try again.'
            : 'New version available. Reloading stops audio.'}</span>
          <button disabled={update === 'reloading' || recording || !!recovery} onClick={applyUpdate}>
            {update === 'reloading' ? 'Reloading…' : 'Reload to update'}
          </button>
          {update !== 'reloading' && <button onClick={() => setUpdate(undefined)}>Later</button>}
        </div>}
        {localRecovery && connected && recovery && <div className="recovery-banner" role="status">
          <span>The saved patch from {new Date(recovery.savedAt).toLocaleString()} could not be loaded automatically.</span>
          <button disabled={!connected} onClick={() => void useEditor.getState().restoreRecovery()}>Restore recovery</button>
          <button onClick={() => useEditor.getState().discardRecovery()}>Discard recovery</button>
        </div>}
        {localRecovery && recoveryError && <div className="recovery-banner prop-error" role="alert">
          <span>{recoveryError}</span>
          {recoveryConflict && <button disabled={!connected || recording || !!pattern} onClick={() => {
            if (window.confirm('Replace the browser autosave with this tab’s project? The other tab’s saved changes will be lost.'))
              useEditor.getState().flushRecovery('overwrite');
          }}>Use this tab</button>}
        </div>}
      </div>
      <ErrorBoundary><Mixer open={pattern ? editorMixerOpen : mixerOpen} /></ErrorBoundary>
      <div className="workspace-content" data-samples={!!libraryOpen} hidden={!!pattern}>
      {libraryOpen !== undefined && <ErrorBoundary><SampleLibrary open={libraryOpen && !pattern} close={() => setLibraryOpen(false)} /></ErrorBoundary>}
      {workspace === 'patch' ? <PatchWorkspace key={projectKey} closeSamples={() => setLibraryOpen(false)} /> : <ErrorBoundary><SequencingWorkspace /></ErrorBoundary>}
      </div>
      {pattern && <ErrorBoundary><PatternEditor ref={patternEditor} key={pattern.id + ':' + pattern.incarnation + ':' + patternId + ':' + Array.isArray(pattern.data.patterns)} initialNode={pattern} patternId={patternId} /></ErrorBoundary>}
      <ErrorBoundary><WaveEditor /></ErrorBoundary>
      <StatusBar projectDownload={projectDownload} />
      {dialogOpen && <ConnectDialog onClose={() => setDialogOpen(false)} />}
      {presetToSave && <SavePresetDialog key={presetToSave} nodeId={presetToSave} />}
      {needsAudioActivation && <AudioActivation />}
    </div>
  );
}
