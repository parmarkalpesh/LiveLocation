const durations = new Set([15, 60, 480]);
const linkId = '[A-Za-z0-9_-]{24}';
const validId = new RegExp(`^${linkId}$`);
const sessionPath = new RegExp(`^/api/sessions(?:/(${linkId}))?$`);
const storageNotConfigured = 'Live location storage is not configured. Connect Upstash Redis in Vercel and redeploy.';

function json(status, body, headers = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

async function readJson(request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json' || !request.body) return null;
  const buffer = new Uint8Array(4096);
  let size = 0;
  for await (const chunk of request.body) {
    if (size + chunk.length > buffer.length) return null;
    buffer.set(chunk, size);
    size += chunk.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(buffer.subarray(0, size)));
  } catch {
    return null;
  }
}

function randomToken(size) {
  const bytes = crypto.getRandomValues(new Uint8Array(size));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function positionOf(body) {
  const { lat, lon, accuracy } = body ?? {};
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 ||
      !Number.isFinite(lon) || Math.abs(lon) > 180 ||
      !Number.isFinite(accuracy) || accuracy < 0) return null;
  return { lat, lon, accuracy };
}

function sessionInfo({ expiresAt, updatedAt, seenAt, position }) {
  return { expiresAt, updatedAt, seenAt, position };
}

async function handleSession(request, store, id) {
  const method = request.method;
  if (id !== null && !validId.test(id)) return json(404, { error: 'Page not found.' });

  try {
    if (id === null) {
      if (method !== 'POST') return json(405, { error: 'This action is unavailable.' }, { Allow: 'POST' });
      const body = await readJson(request);
      const position = positionOf(body);
      if (!position || !durations.has(body.duration)) {
        return json(400, { error: 'Choose a supported duration and provide a valid location.' });
      }
      if (!store) return json(503, { error: storageNotConfigured });

      const id = randomToken(18);
      const owner = randomToken(32);
      const now = Date.now();
      const session = { owner, position, expiresAt: now + body.duration * 60_000, updatedAt: now, seenAt: now };
      if (!await store.create(id, session)) {
        return json(503, { error: 'The server is busy. Try sharing again shortly.' });
      }
      return json(201, { id, owner, ...sessionInfo(session) });
    }

    if (!['GET', 'PUT', 'DELETE'].includes(method)) {
      return json(405, { error: 'This action is unavailable.' }, { Allow: 'GET, PUT, DELETE' });
    }
    if (!store) return json(503, { error: storageNotConfigured });
    if (method === 'GET') {
      const session = await store.get(id);
      if (!session || session.expiresAt <= Date.now()) {
        return json(404, { error: 'This live location link has ended or is unavailable.' });
      }
      return json(200, sessionInfo(session));
    }

    const owner = request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1] ?? '';
    let position;
    if (method === 'PUT') {
      const body = await readJson(request);
      position = positionOf(body);
      if (!position && body?.heartbeat !== true) return json(400, { error: 'The location is invalid.' });
      if (body?.heartbeat === true) position = null;
    }
    const [status, updated] = await store.mutate(id, owner, method === 'DELETE' ? 'stop' : 'update', position);
    if (status === 404) return json(404, { error: 'This live location link has ended or is unavailable.' });
    if (status === 403) return json(403, { error: 'Only the sender can manage this session.' });
    return json(200, updated ? sessionInfo(updated) : { stopped: true });
  } catch {
    console.error('Live Location could not complete a session request.');
    return json(503, { error: 'Live location storage is unavailable. Try again shortly.' });
  }
}

module.exports = { handleSession, linkId, sessionPath };
