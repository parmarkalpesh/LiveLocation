import { DurableObject } from 'cloudflare:workers';
import sessionApi from '../lib/session-api.js';
import config from '../vercel.json';

const { handleSession, linkId, sessionPath } = sessionApi;
const viewerPath = new RegExp(`^/live/${linkId}$`);
const siteHeaders = config.headers[0].headers;

export class LiveSession extends DurableObject {
  async create(session) {
    const storage = this.ctx.storage;
    if (storage.kv.get('session')) return false;
    storage.kv.put('session', session);
    await storage.setAlarm(session.expiresAt);
    return true;
  }

  get() {
    const session = this.ctx.storage.kv.get('session');
    return session && session.expiresAt > Date.now() ? session : null;
  }

  async mutate(owner, operation, position) {
    const session = this.get();
    if (!session) return [404];
    if (session.owner !== owner) return [403];
    if (operation === 'stop') {
      await this.ctx.storage.deleteAll();
      return [200];
    }

    session.seenAt = Date.now();
    if (position) {
      session.position = position;
      session.updatedAt = session.seenAt;
    }
    this.ctx.storage.kv.put('session', session);
    return [200, session];
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const match = url.pathname.match(sessionPath);
    let response;

    if (match) {
      const session = id => env.SESSIONS.getByName(id);
      const store = {
        create: (id, data) => session(id).create(data),
        get: id => session(id).get(),
        mutate: (id, owner, operation, position) => session(id).mutate(owner, operation, position),
      };
      response = await handleSession(request, store, match[1] ?? null);
    } else if (viewerPath.test(url.pathname) && ['GET', 'HEAD'].includes(request.method)) {
      url.pathname = '/';
      response = await env.ASSETS.fetch(new Request(url, request));
    } else if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/live/')) {
      response = Response.json({ error: 'Page not found.' }, { status: 404 });
    } else {
      response = await env.ASSETS.fetch(request);
    }

    const result = new Response(response.body, response);
    for (const { key, value } of siteHeaders) result.headers.set(key, value);
    return result;
  },
};
