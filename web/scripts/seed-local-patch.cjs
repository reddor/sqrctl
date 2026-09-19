// Feature tests start from an explicit empty saved patch. First-run/default
// track behavior is exercised separately by the production PWA suite.
module.exports = async function seedLocalPatch(page) {
  await page.addInitScript(() => {
    const key = 'sqrctl.recovery.v1:local';
    if (localStorage.getItem(key) !== null) return;
    let incarnation = 0;
    const node = (id, type, parent) => ({ id, type, parent, incarnation: String(++incarnation), name: '', parameters: {}, data: {}, metadata: {} });
    const document = {
      format: 1, revision: '0', nextId: '4', data: {},
      nodes: [node('root', 'group', ''), node('master', 'master', 'root'), node('mixer-sum', 'mixer.sum', 'root')],
      connections: [{ id: 'mixer-master', from: 'mixer-sum', output: 'out', to: 'master', input: 'audio' }],
    };
    localStorage.setItem(key, JSON.stringify({ version: 1, savedAt: new Date().toISOString(), document }));
  });
};
