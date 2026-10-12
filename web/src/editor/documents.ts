import type { EngineDocument } from './types';

export function emptyDocument(): EngineDocument {
  return {
    format: 1, revision: '0', nextId: '4', data: {},
    connections: [{ id: 'mixer-master', from: 'mixer-sum', output: 'out', to: 'master', input: 'audio' }],
    nodes: [
      { id: 'root', type: 'group', parent: '', incarnation: '1', name: 'Root', parameters: {}, data: {}, metadata: {} },
      { id: 'master', type: 'master', parent: 'root', incarnation: '2', name: 'Master', parameters: { bpm: [120] }, data: {}, metadata: {} },
      { id: 'mixer-sum', type: 'mixer.sum', parent: 'root', incarnation: '3', name: 'Mixer Sum', parameters: {}, data: {}, metadata: {} },
    ],
  };
}

export function downloadDocument(document: EngineDocument) {
  const title = typeof document.data.title === 'string' ? document.data.title : 'patch';
  const name = title.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 80) || 'patch';
  const url = URL.createObjectURL(new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' }));
  const link = window.document.createElement('a');
  link.href = url; link.download = `${name}.json`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
