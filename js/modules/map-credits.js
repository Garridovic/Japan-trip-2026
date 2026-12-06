// Credits of the full-screen map (OpenFreeMap, OpenMapTiles, OpenStreetMap, GSI). They are shown when the map opens
// and when its background changes, fold into an «i» button after 5 s or as soon as the map is touched, and the button
// brings them back. The OSM guidelines allow folding them this way. The small map of the guide keeps them always visible.
// It also lifts the bottom controls above the «Sin conexión» banner, which covered them.

export const FOLD_AFTER = 5000;

export function initMapCredits({ map, element, base, win = window, doc = document, L = win.L }) {
  let view = null; // the full-screen view while the map is in it
  let timer = null;
  let background = '';
  let missed = false; // the background changed under a sheet, where the credits could not be seen
  let button = null;

  const control = L.control({ position: 'bottomleft' });
  control.onAdd = () => {
    const box = doc.createElement('div');
    box.className = 'leaflet-control map-credits';
    button = doc.createElement('button');
    button.type = 'button';
    button.className = 'map-credits-button';
    button.setAttribute('aria-label', 'Créditos del mapa');
    button.setAttribute('aria-expanded', 'false');
    const dot = doc.createElement('span');
    dot.setAttribute('aria-hidden', 'true');
    dot.textContent = 'i';
    button.append(dot);
    button.addEventListener('click', () => paint(!view?.classList.contains('credits-open')));
    box.append(button);
    L.DomEvent.disableClickPropagation(box);
    return box;
  };

  function paint(open) {
    win.clearTimeout(timer);
    view?.classList.toggle('credits-open', open);
    button?.setAttribute('aria-expanded', String(open));
  }

  /** Shows them for a while; someone reading them with the keyboard keeps them open. */
  function announce() {
    paint(true);
    timer = win.setTimeout(() => {
      if (map.attributionControl.getContainer().contains(doc.activeElement)) announce();
      else paint(false);
    }, FOLD_AFTER);
  }

  const touched = (event) => {
    if (!view || event.target.closest?.('.map-credits, .leaflet-control-attribution')) return;
    paint(false);
  };
  ['pointerdown', 'wheel', 'keydown'].forEach((type) => element.addEventListener(type, touched, { capture: true, passive: true }));

  // The credits only exist once the background is on the map («Fácil de leer» takes a while to load): count from then.
  base?.onChange(({ shown, relief }) => {
    const next = shown ? `${shown}|${relief}` : '';
    if (next === background) return;
    background = next;
    if (!view || !next) return;
    if (view.classList.contains('has-sheet')) missed = true;
    else announce();
  });

  const sheets = typeof win.MutationObserver === 'function' ? new win.MutationObserver(() => {
    if (!missed || view?.classList.contains('has-sheet')) return;
    missed = false;
    announce();
  }) : null;

  const banner = doc.getElementById('offline-banner');
  if (banner && typeof win.ResizeObserver === 'function') {
    new win.ResizeObserver(() => doc.documentElement.style.setProperty('--offline-lift', `${banner.offsetHeight}px`)).observe(banner);
  }

  return {
    start() {
      view = element.closest('.map-view');
      if (!view) return;
      control.addTo(map);
      sheets?.observe(view, { attributes: true, attributeFilter: ['class'] });
      announce();
    },
    stop() {
      if (!view) return;
      paint(false);
      sheets?.disconnect();
      missed = false;
      control.remove();
      view = null;
    }
  };
}
