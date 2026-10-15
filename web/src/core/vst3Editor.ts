import type { SqrctlClient } from './client';
import type { Vst3Editor, Vst3Frame } from '../editor/vst3';

// The handle stays bound to the connection that opened it, including cleanup.
export async function openVst3Editor(client: SqrctlClient, nodeId: string): Promise<Vst3Editor> {
  const { editorId } = await client.request<{ editorId: string }>('vst3.editor.open', { nodeId });
  return {
    frame: () => client.request<Vst3Frame>('vst3.editor.frame', { editorId }),
    input: event => client.request<void>('vst3.editor.input', { editorId, event }),
    close: () => client.request<void>('vst3.editor.close', { editorId }),
  };
}
