import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Vst3EditorWindow } from './ui/Vst3EditorWindow';
import { useEditor } from './editor/store';
import './styles.css';
import '@xyflow/react/dist/style.css';

// Expose the editor store for integration tests and debugging.
(window as unknown as { __editor: typeof useEditor }).__editor = useEditor;

const launch = new URL(window.location.href).searchParams;
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {launch.has('vst3Editor') ? <Vst3EditorWindow nodeId={launch.get('vst3Editor') ?? ''}
      name={launch.get('pluginName') || 'VST3 plugin'} wsUrl={launch.get('wsUrl') ?? ''} /> : <App />}
  </StrictMode>,
);
