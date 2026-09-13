const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const canonical = (v) => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((key) => [key, canonical(v[key])])) : v;
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
function validatePackage(preset) {
  const object = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!object(preset) || preset.format !== 'sqrctl.preset' || preset.version !== 1 ||
      ['id', 'revision', 'title'].some((key) => typeof preset[key] !== 'string' || !preset[key] || Buffer.byteLength(preset[key]) > (key === 'title' ? 160 : 128)) ||
      typeof preset.description !== 'string' || Buffer.byteLength(preset.description) > 4000 ||
      !Array.isArray(preset.tags) || preset.tags.length > 24 || preset.tags.some((tag) => typeof tag !== 'string' || Buffer.byteLength(tag) > 64) ||
      !Array.isArray(preset.assets) || !object(preset.requirements?.nodeTypes) || !['any', 'instrument', 'outside-instrument'].includes(preset.requirements.context) ||
      !Array.isArray(preset.graph?.nodes) || !preset.graph.nodes.length || !Array.isArray(preset.graph?.connections) || preset.graph.nodes.length + preset.graph.connections.length > 480 ||
      Buffer.byteLength(JSON.stringify(preset)) > 900000) throw new Error('Invalid or oversized preset package');
  const nodes = new Map();
  for (const n of preset.graph.nodes) {
    if (!object(n) || typeof n.id !== 'string' || !n.id || n.id === 'root' || nodes.has(n.id) || typeof n.parent !== 'string' || typeof n.type !== 'string' || typeof n.name !== 'string' ||
        !object(n.data) || !object(n.parameters) || !object(n.metadata) || 'incarnation' in n || ['owner', 'deviceKey', 'available'].some((key) => key in n.data)) throw new Error('Invalid preset node');
    nodes.set(n.id, n);
  }
  const root = nodes.get(preset.graph.root);
  if (!root || root.parent || !['group', 'instrument'].includes(root.type)) throw new Error('Invalid preset root');
  for (const n of nodes.values()) {
    let at = n; const seen = new Set();
    while (at !== root) {
      if (seen.has(at.id) || !nodes.has(at.parent)) throw new Error('Preset contains an external parent or cycle');
      seen.add(at.id); at = nodes.get(at.parent);
    }
    if (n.type === 'automation' && !nodes.has(n.data.target?.nodeId)) throw new Error('Preset automation must target its own nodes');
  }
  const edges = new Set();
  for (const e of preset.graph.connections) {
    if (!e || typeof e.id !== 'string' || edges.has(e.id) || !nodes.has(e.from) || !nodes.has(e.to) || typeof e.input !== 'string' || typeof e.output !== 'string') throw new Error('Invalid preset connection');
    edges.add(e.id);
  }
}
// One host owns this repository. Atomic replacement keeps completed saves durable.
class FilePresetRepository {
  constructor(directory) {
    fs.mkdirSync(directory, { recursive: true });
    this.file = path.join(directory, 'library.json');
    if (fs.existsSync(this.file)) this.state = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    else { this.state = { version: 1, id: randomUUID(), heads: [], versions: [] }; this.commit(this.state); }
    if (this.state.version !== 1 || !Array.isArray(this.state.heads) || !Array.isArray(this.state.versions)) throw new Error('Unsupported preset repository format');
  }
  get descriptor() { return { id: this.state.id, name: 'Server presets', writable: true }; }
  commit(state) {
    const text = JSON.stringify(state);
    if (Buffer.byteLength(text) > 32 * 1024 * 1024) throw new Error('Server preset library exceeds 32 MiB');
    const temporary = `${this.file}.${randomUUID()}.tmp`;
    try {
      const fd = fs.openSync(temporary, 'wx');
      try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(temporary, this.file); this.state = state;
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  }
  request(method, params = {}) {
    if (method === 'library.list') return { presets: this.state.heads, library: this.descriptor };
    const preset = params.preset;
    if (method === 'library.save') validatePackage(preset);
    const id = method === 'library.save' ? preset?.id : params.id;
    const current = this.state.heads.find((p) => p.id === id);
    if (method === 'library.save' && same(current, preset)) return {};
    if (current?.revision !== params.expectedRevision) throw new Error('The preset changed in another editor. Refresh the library before saving.');
    const next = structuredClone(this.state);
    if (method === 'library.save') {
      const version = next.versions.find((p) => p.id === id && p.revision === preset.revision);
      if (version && !same(version, preset)) throw new Error('This preset revision already has different contents');
      next.heads = next.heads.filter((p) => p.id !== id); next.heads.push(structuredClone(preset));
      if (next.heads.length > 128) throw new Error('Server library supports up to 128 presets');
      if (!version) next.versions.push(structuredClone(preset));
    } else if (method === 'library.delete') {
      if (!current) throw new Error('Preset no longer exists');
      next.heads = next.heads.filter((p) => p.id !== id);
    } else throw new Error('Unknown library method');
    this.commit(next); return {};
  }
}
module.exports = { FilePresetRepository };
