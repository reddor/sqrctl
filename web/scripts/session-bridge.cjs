// Adapt the native CLI's one transport session into a host-owned session per
// WebSocket. Never trust a browser-provided session ID. Queries/subscriptions
// stay on the CLI session; edits and devices use the engine's scoped relay.
const { randomUUID, createHash } = require('node:crypto');
const { WebSocket } = require('ws');
const localMethods = new Set(['hello', 'types', 'snapshot', 'subscribe', 'unsubscribe', 'status', 'plan', 'asset.put']);

function attachSessionBridge(engine, wss, onRequest = () => {}, library = null) {
  const clients = new Map(), pending = new Map(), subscriptions = new Map();
  const followers = new Map();
  const prefix = randomUUID();
  let counter = 0, buffer = '';
  const send = (client, message) => { if (client?.socket.readyState === WebSocket.OPEN) client.socket.send(JSON.stringify(message)); };
  const forward = (client, request, internal = false) => {
    let relayClient = client.id, inner = request;
    if (request.method === 'relay') {
      const id = request.params?.client;
      inner = request.params?.request;
      if (typeof id !== 'string' || !id.length || id.length > 128 || /[/@]/.test(id) ||
          !inner || inner.v !== 1 || inner.kind !== 'request' || typeof inner.requestId !== 'string' ||
          inner.method === 'relay' || localMethods.has(inner.method)) throw new Error('Invalid follower relay');
      relayClient = createHash('sha256').update(`${client.id}/${id}`).digest('hex');
      followers.set(relayClient, { client, id });
    }
    const requestId = createHash('sha256').update(`${prefix}/${client.id}/${internal ? 'host' : 'client'}/${request.requestId}`).digest('hex');
    pending.set(requestId, { client, request, internal, events: [] });
    const message = localMethods.has(request.method)
      ? { ...request, requestId }
      : { v: 1, kind: 'request', requestId, method: 'relay', params: { client: relayClient, request: inner } };
    engine.stdin.write(JSON.stringify(message) + '\n');
  };
  const internalRequest = (method, params) => ({ v: 1, kind: 'request', requestId: `internal-${++counter}`, method, params });
  const unsubscribe = (client, id) => {
    subscriptions.delete(id);
    forward(client, internalRequest('unsubscribe', { subscriptionId: id }), true);
  };
  const receive = (message) => {
    if (message.kind === 'response') {
      const item = pending.get(message.requestId);
      if (!item) return;
      pending.delete(message.requestId);
      const { client, request } = item;
      if (message.ok && request.method === 'hello' && library) message.result.library = library.descriptor;
      if (message.ok && request.method === 'subscribe') {
        const id = message.result.subscriptionId;
        if (!clients.has(client.id)) unsubscribe(client, id);
        else {
          subscriptions.set(id, client);
          for (const event of item.events) send(client, event);
        }
      }
      if (message.ok && request.method === 'unsubscribe') subscriptions.delete(request.params.subscriptionId);
      if (!item.internal) send(client, { ...message, requestId: request.requestId });
    } else if (message.event === 'relay.event') {
      const follower = followers.get(message.client);
      if (follower) send(follower.client, { v: 1, kind: 'event', event: 'relay.event', client: follower.id, message: message.message });
      else send(clients.get(message.client), message.message);
    } else if (message.subscriptionId) {
      const client = subscriptions.get(message.subscriptionId);
      if (client) {
        send(client, message);
        if (message.event === 'state.removed') subscriptions.delete(message.subscriptionId);
      } else if (message.event === 'state.snapshot') {
        // The initial snapshot is delivered before the subscribe response. CLI
        // requests execute serially, so it belongs to the oldest pending subscribe.
        const item = [...pending.values()].find((p) => p.request.method === 'subscribe');
        if (item) item.events.push(message);
      }
    } else if (message.event === 'resync_required') {
      subscriptions.clear();
      for (const client of clients.values()) send(client, message);
    }
  };
  engine.stdout.on('data', (data) => {
    buffer += data;
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1);
      if (line) receive(JSON.parse(line));
    }
  });
  wss.on('connection', (socket) => {
    const client = { id: randomUUID(), socket, libraryRequests: new Map() };
    clients.set(client.id, client);
    socket.on('message', (data) => {
      let request;
      try {
        request = JSON.parse(data.toString());
        if (request?.v !== 1 || request.kind !== 'request' || typeof request.requestId !== 'string' || request.requestId.length > 128 ||
            typeof request.method !== 'string' || request.method === 'session.close') throw new Error('Expected a client request');
        if (request.method === 'unsubscribe' && subscriptions.get(request.params?.subscriptionId) !== client) throw new Error('Subscription belongs to another session');
        delete request.session;
        onRequest(request);
        if (request.method.startsWith('library.')) {
          if (!library) throw new Error('This host does not provide a preset library');
          const text = JSON.stringify(request), previous = client.libraryRequests.get(request.requestId);
          if (previous) {
            if (previous.text !== text) throw new Error('Request ID reused with different content');
            send(client, previous.response); return;
          }
          let response;
          try { response = { v: 1, kind: 'response', requestId: request.requestId, ok: true, result: library.request(request.method, request.params) }; }
          catch (error) { response = { v: 1, kind: 'response', requestId: request.requestId, ok: false, error: { code: 'library', message: error.message } }; }
          client.libraryRequests.set(request.requestId, { text, response });
          if (client.libraryRequests.size > 128) client.libraryRequests.delete(client.libraryRequests.keys().next().value);
          send(client, response); return;
        }
        forward(client, request);
      } catch (error) {
        send(client, { v: 1, kind: 'response', requestId: typeof request?.requestId === 'string' ? request.requestId : null, ok: false, error: { code: 'invalid_request', message: error.message } });
      }
    });
    const close = () => {
      if (!clients.delete(client.id)) return;
      for (const [id, owner] of subscriptions) if (owner === client) unsubscribe(client, id);
      for (const [alias, follower] of followers) if (follower.client === client) {
        forward(client, internalRequest('relay', { client: follower.id, request: internalRequest('session.close') }), true);
        followers.delete(alias);
      }
      forward(client, internalRequest('session.close'), true);
    };
    socket.on('close', close);
    socket.on('error', close);
  });
}

module.exports = { attachSessionBridge };
