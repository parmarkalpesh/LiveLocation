import { createMap } from './map.js';

const byId = id => document.getElementById(id);
const map = createMap(byId('map'));
const start = byId('start');
const startLabel = byId('start-label');
const stop = byId('stop-sharing');
const locate = byId('center-map');
const duration = byId('durations');
const feedback = byId('feedback');
const urlField = byId('share-url');
const copy = byId('copy-link');
const share = byId('share-link');
const viewerId = window.location.pathname.match(/^\/live\/([A-Za-z0-9_-]{24})$/)?.[1];
const connectedFor = 40_000;
const geoOptions = { enableHighAccuracy: true, maximumAge: 5000, timeout: 16_000 };
let currentPosition;
let session;
let latestPosition;
let previousUpdate;
let sessionTimer;
let watchId;
let gpsAvailable = false;

function shareStatus() {
  showFeedback(`Link expires at ${formatTime(session.expiresAt)}. Keep this tab open to send updates.`);
}

function setStatus(label, tone = '') {
  byId('map-status-label').textContent = label;
  byId('map-status').dataset.tone = tone;
}

function showFeedback(message = '', tone = '') {
  feedback.hidden = !message;
  feedback.textContent = message;
  feedback.dataset.tone = tone;
}

function showPosition(position, label, meta, recenter = false) {
  currentPosition = position;
  map.setPosition(position, recenter);
  byId('position-label').textContent = label;
  byId('position-detail').textContent = position
    ? `${position.lat.toFixed(5)}, ${position.lon.toFixed(5)}`
    : 'No location to display.';
  byId('map-meta').textContent = meta;
}

function coordinates({ coords }) {
  return { lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy };
}

function formatAccuracy(accuracy) {
  return `±${Math.round(accuracy).toLocaleString()} m accuracy`;
}

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function getPosition() {
  return new Promise((resolve, reject) => {
    if (!window.isSecureContext || !navigator.geolocation) {
      reject(new Error('Open this app on HTTPS or localhost to use your location.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(fix => resolve(coordinates(fix)), reject, geoOptions);
  });
}

function geoMessage(error) {
  if (error.code === 1) return 'Allow location access in your browser settings, then try again.';
  if (error.code === 2) return 'Your device could not determine its location. Check that location services are on.';
  if (error.code === 3) return 'Getting your location timed out. Try again where your device has a clearer signal.';
  return error.message;
}

async function request(path, method = 'GET', payload, owner) {
  const headers = {};
  if (payload) headers['Content-Type'] = 'application/json';
  if (owner) headers.Authorization = `Bearer ${owner}`;
  const response = await fetch(path, {
    method,
    headers,
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error), { status: response.status });
  return body;
}

function setLink(id) {
  urlField.value = id ? new URL(`/live/${id}`, window.location.origin).href : '';
  urlField.disabled = copy.disabled = !id;
  share.hidden = !id || typeof navigator.share !== 'function';
}

function endSession(message) {
  if (!session) return;
  session = undefined;
  clearInterval(sessionTimer);
  navigator.geolocation.clearWatch(watchId);
  latestPosition = previousUpdate = undefined;
  setLink();
  stop.hidden = true;
  stop.disabled = false;
  start.hidden = false;
  start.disabled = duration.disabled = false;
  startLabel.textContent = 'Start sharing';
  setStatus('Not sharing');
  showFeedback(message);
  start.focus();
}

async function syncSession() {
  const active = session;
  if (!active || active.stopping) return;
  const now = Date.now();
  if (now >= active.expiresAt) {
    endSession('Your share link expired.');
    return;
  }
  if (!gpsAvailable || active.sending || (latestPosition === previousUpdate && now - active.lastSync < 12_000)) return;
  active.sending = true;
  const update = latestPosition;
  try {
    await request(`/api/sessions/${active.id}`, 'PUT',
      update !== previousUpdate ? update : { heartbeat: true }, active.owner);
    if (session !== active || active.stopping) return;
    active.lastSync = Date.now();
    previousUpdate = update;
    if (gpsAvailable) setStatus('Live now', 'live');
    if (feedback.dataset.tone === 'error' && gpsAvailable && active.syncFailed) shareStatus();
    active.syncFailed = false;
  } catch (error) {
    if (session !== active || active.stopping) return;
    if (error.status === 404) {
      endSession('This share link has ended.');
      return;
    }
    active.syncFailed = true;
    setStatus('Reconnecting', 'paused');
    showFeedback('Connection interrupted. The app will retry automatically.', 'error');
  } finally {
    active.sending = false;
  }
}

async function startSharing() {
  start.disabled = duration.disabled = true;
  startLabel.textContent = 'Getting your location…';
  showFeedback();
  let position;
  try {
    position = await getPosition();
    showPosition(position, 'Your location', formatAccuracy(position.accuracy), true);
    startLabel.textContent = 'Creating link…';
    const minutes = Number(duration.querySelector('input:checked').value);
    session = await request('/api/sessions', 'POST', { ...position, duration: minutes });
  } catch (error) {
    showFeedback(position ? (error.status ? error.message : 'Could not create the link. Check your connection and try again.') : geoMessage(error), 'error');
    start.disabled = duration.disabled = false;
    startLabel.textContent = 'Start sharing';
    return;
  }

  session.lastSync = Date.now();
  latestPosition = previousUpdate = position;
  gpsAvailable = true;
  setLink(session.id);
  start.hidden = true;
  stop.hidden = false;
  setStatus('Live now', 'live');
  shareStatus();
  copy.focus();

  watchId = navigator.geolocation.watchPosition(fix => {
    const wasAvailable = gpsAvailable;
    gpsAvailable = true;
    latestPosition = coordinates(fix);
    showPosition(latestPosition, 'Your location', formatAccuracy(latestPosition.accuracy));
    if (!wasAvailable && session && !session.syncFailed) shareStatus();
  }, error => {
    gpsAvailable = false;
    setStatus('Location paused', 'paused');
    showFeedback(geoMessage(error), 'error');
  }, geoOptions);
  sessionTimer = setInterval(syncSession, 3000);
}

async function stopSharing() {
  const active = session;
  if (!active || active.stopping) return;
  active.stopping = stop.disabled = true;
  try {
    await request(`/api/sessions/${active.id}`, 'DELETE', undefined, active.owner);
    endSession('Sharing stopped. The link is closed.');
  } catch (error) {
    if (error.status === 404) endSession('This share link has ended.');
    else {
      active.stopping = stop.disabled = false;
      showFeedback('Could not stop sharing. Check your connection and try again.', 'error');
    }
  }
}

async function copyLink() {
  if (!urlField.value) return;
  try {
    await navigator.clipboard.writeText(urlField.value);
    showFeedback('Link copied.');
  } catch {
    urlField.focus();
    urlField.select();
    showFeedback('Copy the selected link to share it.');
  }
}

async function shareLink() {
  try {
    await navigator.share({ title: 'My live location', url: urlField.value });
  } catch (error) {
    if (error.name !== 'AbortError') await copyLink();
  }
}

async function locatePosition() {
  if (viewerId || session) {
    map.centerPosition();
    return;
  }
  locate.disabled = true;
  try {
    const position = await getPosition();
    if (!session) {
      showPosition(position, 'Your location', formatAccuracy(position.accuracy), true);
      if (!start.disabled) showFeedback();
    }
  } catch (error) {
    if (!start.disabled) showFeedback(geoMessage(error), 'error');
  } finally {
    locate.disabled = false;
  }
}

function configureViewer() {
  document.title = 'View live location';
  byId('page-title').textContent = 'View live location';
  byId('page-description').textContent = 'Follow a shared location as it updates.';
  byId('card-title').textContent = 'Shared location';
  byId('card-description').textContent = 'This map refreshes automatically while the link is active.';
  byId('sender-controls').hidden = true;
  byId('viewer-controls').hidden = false;
  byId('privacy-card').hidden = true;
  locate.title = 'Center shared location';
  locate.setAttribute('aria-label', locate.title);
  locate.disabled = true;
  setStatus('Connecting');
  showPosition(null, 'Waiting for location', '');
  refreshViewer();
}

async function refreshViewer() {
  try {
    const data = await request(`/api/sessions/${viewerId}`);
    const { position, expiresAt, updatedAt, seenAt } = data;
    const live = Date.now() - seenAt < connectedFor;
    const firstFix = !currentPosition;
    const openMap = byId('open-map');
    const directions = byId('directions-link');
    const expiry = byId('viewer-expiry');
    showPosition(position, live ? 'Shared location' : 'Last known location', `Updated at ${formatTime(updatedAt)}`, firstFix);
    showFeedback(live ? '' : 'The sender’s device has paused updates. Showing its last known location.');
    setStatus(live ? 'Live now' : 'Updates paused', live ? 'live' : 'paused');
    locate.disabled = false;
    expiry.textContent = new Date(expiresAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    expiry.dateTime = new Date(expiresAt).toISOString();
    byId('viewer-details').hidden = false;
    openMap.href = `https://www.openstreetmap.org/?mlat=${position.lat}&mlon=${position.lon}#map=16/${position.lat}/${position.lon}`;
    openMap.hidden = false;
    const directionsUrl = new URL('https://www.google.com/maps/dir/');
    directionsUrl.searchParams.set('api', '1');
    directionsUrl.searchParams.set('destination', `${position.lat},${position.lon}`);
    directions.href = directionsUrl.href;
    directions.hidden = false;
  } catch (error) {
    if (error.status === 404) {
      setStatus('Link ended');
      showPosition(null, 'Location unavailable', '');
      showFeedback(error.message);
      byId('card-description').textContent = 'Ask the sender to create a new link.';
      byId('viewer-details').hidden = byId('open-map').hidden = byId('directions-link').hidden = locate.disabled = true;
      return;
    }
    setStatus('Reconnecting', 'paused');
    if (currentPosition) byId('position-label').textContent = 'Last known location';
    showFeedback('Connection interrupted. The map will retry automatically.', 'error');
  }
  setTimeout(refreshViewer, 4000);
}

locate.addEventListener('click', locatePosition);
if (viewerId) {
  configureViewer();
} else {
  start.addEventListener('click', startSharing);
  stop.addEventListener('click', stopSharing);
  copy.addEventListener('click', copyLink);
  share.addEventListener('click', shareLink);
}
