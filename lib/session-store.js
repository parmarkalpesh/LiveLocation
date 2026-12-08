function memoryStore() {
  const sessions = new Map();

  function get(id) {
    const session = sessions.get(id);
    if (session && session.expiresAt <= Date.now()) {
      sessions.delete(id);
      return null;
    }
    return session;
  }

  setInterval(() => {
    for (const id of sessions.keys()) get(id);
  }, 60_000).unref();

  return {
    get,
    create(id, session) {
      if (sessions.size >= 1000 || sessions.has(id)) return false;
      sessions.set(id, session);
      return true;
    },
    mutate(id, owner, operation, position) {
      const session = get(id);
      if (!session) return [404];
      if (session.owner !== owner) return [403];
      if (operation === 'stop') {
        sessions.delete(id);
        return [200];
      }
      session.seenAt = Date.now();
      if (position) {
        session.position = position;
        session.updatedAt = session.seenAt;
      }
      return [200, session];
    },
  };
}

// A write and its owner check run together so a concurrent stop cannot
// resurrect an ended link. KEEPTTL keeps the original sharing deadline.
const mutateSession = `
local raw = redis.call('GET', KEYS[1])
if not raw then return {404} end
local session = cjson.decode(raw)
local now = tonumber(ARGV[3])
if session.expiresAt <= now then return {404} end
if session.owner ~= ARGV[1] then return {403} end
if ARGV[2] == 'stop' then
  redis.call('DEL', KEYS[1])
  return {200}
end
session.seenAt = math.max(session.seenAt, now)
if ARGV[4] ~= '' and now >= session.updatedAt then
  session.position = cjson.decode(ARGV[4])
  session.updatedAt = now
end
local updated = cjson.encode(session)
redis.call('SET', KEYS[1], updated, 'XX', 'KEEPTTL')
return {200, updated}
`;

function redisStore(url, token) {
  const key = id => `live-location:session:${id}`;

  async function command(args) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) {
      console.error(`Live Location Redis REST request returned HTTP ${response.status}.`);
      throw new Error('Redis REST request failed.');
    }
    const data = await response.json();
    if (data.error) {
      console.error(`Live Location Redis rejected the ${args[0]} command.`);
      throw new Error('Redis command failed.');
    }
    return data.result;
  }

  return {
    async create(id, session) {
      const ttl = Math.max(1, session.expiresAt - Date.now());
      return await command(['SET', key(id), JSON.stringify(session), 'NX', 'PX', ttl]) === 'OK';
    },
    async get(id) {
      const raw = await command(['GET', key(id)]);
      return raw ? JSON.parse(raw) : null;
    },
    async mutate(id, owner, operation, position) {
      const [status, updated] = await command([
        'EVAL', mutateSession, 1, key(id), owner, operation, Date.now(), position ? JSON.stringify(position) : '',
      ]);
      return [status, updated ? JSON.parse(updated) : undefined];
    },
  };
}

function configuredRedis() {
  const pairs = [
    [process.env.UPSTASH_REDIS_REST_URL, process.env.UPSTASH_REDIS_REST_TOKEN],
    [process.env.KV_REST_API_URL, process.env.KV_REST_API_TOKEN],
  ];
  for (const [rawUrl, rawToken] of pairs) {
    const token = rawToken?.trim();
    const url = URL.canParse(rawUrl) ? new URL(rawUrl) : null;
    if (token && url?.protocol === 'https:' && !url.username && !url.password) {
      return redisStore(url.href, token);
    }
  }
  console.error('Live Location requires an HTTPS Redis REST URL and its matching REST token. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, or KV_REST_API_URL and KV_REST_API_TOKEN.');
  return null;
}

module.exports = { memoryStore, configuredRedis };
