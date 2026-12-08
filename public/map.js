const TILE_SIZE = 256;
const MIN_ZOOM = 3;
const MAX_ZOOM = 19;
const MERCATOR_LAT = 85.05112878;
const layers = {
  street: {
    maxTileZoom: MAX_ZOOM,
    tileUrl: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  },
  satellite: {
    maxTileZoom: 14,
    tileUrl: (z, x, y) => `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/${z}/${y}/${x}.jpg`,
  },
};
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrap = (value, size) => ((value % size) + size) % size;
const worldSize = zoom => TILE_SIZE * 2 ** zoom;

function project(lat, lon, zoom) {
  const size = worldSize(zoom);
  const radians = clamp(lat, -MERCATOR_LAT, MERCATOR_LAT) * Math.PI / 180;
  return {
    x: (lon + 180) / 360 * size,
    y: (1 - Math.asinh(Math.tan(radians)) / Math.PI) * size / 2,
  };
}

export function createMap(element) {
  const tiles = document.getElementById('map-tiles');
  const indicator = document.getElementById('map-position');
  const accuracy = document.getElementById('map-accuracy');
  const warning = document.getElementById('tile-warning');
  const zoomIn = document.getElementById('zoom-in');
  const zoomOut = document.getElementById('zoom-out');
  const layerButtons = {
    street: document.getElementById('street-view'),
    satellite: document.getElementById('satellite-view'),
  };
  const images = new Map();
  const pointers = new Map();
  let layerName = 'street';
  let zoom = 12;
  let center = project(19.086, 72.872, zoom);
  let position;
  let follow = false;
  let pinchDistance;
  let pendingFrame;
  let lastWheel = 0;

  function schedule() {
    if (!pendingFrame) pendingFrame = requestAnimationFrame(draw);
  }

  function updateWarning() {
    const visible = [...images.values()];
    warning.hidden = visible.length === 0 || !visible.every(image => image.dataset.failed);
  }

  function addTile(key, tileZoom, column, row) {
    const image = document.createElement('img');
    image.alt = '';
    image.className = 'map-tile';
    image.draggable = false;
    image.addEventListener('error', () => {
      image.hidden = true;
      image.dataset.failed = 'true';
      updateWarning();
    });
    image.src = layers[layerName].tileUrl(tileZoom, wrap(column, 2 ** tileZoom), row);
    tiles.append(image);
    images.set(key, image);
    return image;
  }

  function positionOffset() {
    const point = project(position.lat, position.lon, zoom);
    const size = worldSize(zoom);
    return {
      x: wrap(point.x - center.x + size / 2, size) - size / 2,
      y: point.y - center.y,
    };
  }

  function draw() {
    pendingFrame = undefined;
    const width = element.clientWidth;
    const height = element.clientHeight;
    if (!width || !height) return;
    const left = center.x - width / 2;
    const top = center.y - height / 2;
    const tileZoom = Math.min(zoom, layers[layerName].maxTileZoom);
    const tilePixels = TILE_SIZE * 2 ** (zoom - tileZoom);
    const firstColumn = Math.floor(left / tilePixels);
    const lastColumn = Math.floor((left + width) / tilePixels);
    const firstRow = Math.max(0, Math.floor(top / tilePixels));
    const lastRow = Math.min(2 ** tileZoom - 1, Math.floor((top + height) / tilePixels));
    const needed = new Set();

    for (let col = firstColumn; col <= lastColumn; col++) {
      for (let row = firstRow; row <= lastRow; row++) {
        const key = `${layerName}/${tileZoom}/${col}/${row}`;
        needed.add(key);
        const image = images.get(key) ?? addTile(key, tileZoom, col, row);
        image.style.width = image.style.height = `${tilePixels}px`;
        image.style.transform = `translate(${Math.round(col * tilePixels - left)}px, ${Math.round(row * tilePixels - top)}px)`;
      }
    }
    for (const [key, image] of images) {
      if (needed.has(key)) continue;
      image.remove();
      images.delete(key);
    }
    updateWarning();

    indicator.hidden = !position;
    if (position) {
      const offset = positionOffset();
      const latitude = clamp(position.lat, -MERCATOR_LAT, MERCATOR_LAT) * Math.PI / 180;
      const metersPerPixel = Math.cos(latitude) * 40_075_017 / worldSize(zoom);
      const diameter = clamp(2 * position.accuracy / metersPerPixel, 0, 4096);
      indicator.style.transform = `translate(${width / 2 + offset.x}px, ${height / 2 + offset.y}px)`;
      accuracy.style.width = accuracy.style.height = `${diameter}px`;
    }
    zoomIn.disabled = zoom === MAX_ZOOM;
    zoomOut.disabled = zoom === MIN_ZOOM;
  }

  function pan(x, y) {
    const size = worldSize(zoom);
    center.x = wrap(center.x + x, size);
    center.y = clamp(center.y + y, 0, size);
    schedule();
  }

  function changeZoom(amount, x = 0, y = 0) {
    const next = clamp(zoom + amount, MIN_ZOOM, MAX_ZOOM);
    const scale = 2 ** (next - zoom);
    zoom = next;
    center.x *= scale;
    center.y *= scale;
    pan(x * (scale - 1), y * (scale - 1));
  }

  function centerPosition() {
    if (!position) return;
    follow = true;
    zoom = Math.max(zoom, 15);
    center = project(position.lat, position.lon, zoom);
    schedule();
  }

  function setPosition(next, recenter = false) {
    position = next;
    if (position && recenter) centerPosition();
    else if (position && follow) center = project(position.lat, position.lon, zoom);
    schedule();
  }

  function selectLayer(next) {
    if (next === layerName) return;
    layerName = next;
    element.dataset.layer = next;
    for (const [name, button] of Object.entries(layerButtons)) {
      const selected = name === next;
      button.setAttribute('aria-pressed', String(selected));
      document.getElementById(`${name}-credit`).hidden = !selected;
    }
    warning.textContent = next === 'satellite' ? 'Satellite imagery unavailable' : 'Map imagery unavailable';
    warning.hidden = true;
    schedule();
  }

  for (const [name, button] of Object.entries(layerButtons)) {
    button.addEventListener('click', () => selectLayer(name));
  }
  zoomIn.addEventListener('click', () => changeZoom(1));
  zoomOut.addEventListener('click', () => changeZoom(-1));
  element.addEventListener('wheel', event => {
    if (!event.ctrlKey && document.activeElement !== element) return;
    event.preventDefault();
    if (!event.deltaY || performance.now() - lastWheel < 180) return;
    lastWheel = performance.now();
    const rect = element.getBoundingClientRect();
    changeZoom(-Math.sign(event.deltaY), event.clientX - rect.left - rect.width / 2,
      event.clientY - rect.top - rect.height / 2);
  }, { passive: false });
  element.addEventListener('keydown', event => {
    const moves = { ArrowLeft: [-80, 0], ArrowRight: [80, 0], ArrowUp: [0, -80], ArrowDown: [0, 80] };
    if (moves[event.key]) {
      follow = false;
      pan(...moves[event.key]);
    }
    else if (event.key === '+' || event.key === '=') changeZoom(1);
    else if (event.key === '-') changeZoom(-1);
    else return;
    event.preventDefault();
  });

  function pinch() {
    const [first, second] = pointers.values();
    return Math.hypot(first.x - second.x, first.y - second.y);
  }

  element.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size === 2) return;
    element.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) pinchDistance = pinch();
  });
  element.addEventListener('pointermove', event => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      follow = false;
      pan(previous.x - event.clientX, previous.y - event.clientY);
      return;
    }
    const distance = pinch();
    if (distance < 8 || pinchDistance < 8) return;
    const ratio = distance / pinchDistance;
    if (ratio > 1.55 || ratio < .65) {
      const [first, second] = pointers.values();
      const rect = element.getBoundingClientRect();
      changeZoom(ratio > 1 ? 1 : -1, (first.x + second.x - rect.width) / 2 - rect.left,
        (first.y + second.y - rect.height) / 2 - rect.top);
      pinchDistance = distance;
    }
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    element.addEventListener(type, event => pointers.delete(event.pointerId));
  }
  new ResizeObserver(schedule).observe(element);
  schedule();

  return { setPosition, centerPosition };
}
