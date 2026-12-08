import sessionApi from '../lib/session-api.js';
import sessionStorage from '../lib/session-store.js';

const store = sessionStorage.configuredRedis();

export default {
  fetch(request) {
    const url = new URL(request.url);
    const route = url.pathname.match(sessionApi.sessionPath);
    return sessionApi.handleSession(request, store, route?.[1] ?? url.searchParams.get('id'));
  },
};
