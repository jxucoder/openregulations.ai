const storageKey = 'openregulations.columns.v1';
const minimum = [200, 280];
const middle = 400;

export function widths(total, preferences) {
  const left = preferences[0] ?? Math.min(290, Math.max(220, total * .19));
  const right = preferences[1] ?? Math.min(520, Math.max(310, total * .29));
  const sidebar = Math.round(Math.max(minimum[0], Math.min(left, total - middle - minimum[1])));
  return [sidebar, Math.round(Math.max(minimum[1], Math.min(right, total - sidebar - middle)))];
}

export function bindColumns(root, signal) {
  let preferred = [];
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(stored) && stored.length === 2 && stored.every(Number.isFinite))
      preferred = stored;
  } catch { /* Use defaults when storage is unavailable. */ }
  const bars = [...root.querySelectorAll('.column-divider')];
  let sizes;
  function paint() {
    const total = root.clientWidth;
    if (total <= 960) return;
    sizes = widths(total, preferred);
    bars.forEach((bar, i) => {
      root.parentElement.style.setProperty(i ? '--reader-width' : '--sidebar-width', sizes[i] + 'px');
      bar.setAttribute('aria-valuemin', minimum[i]);
      bar.setAttribute('aria-valuemax', total - middle - sizes[1-i]);
      bar.setAttribute('aria-valuenow', sizes[i]);
      bar.setAttribute('aria-valuetext', sizes[i] + ' pixels');
    });
  }
  function save() {
    try {
      if (preferred.length) localStorage.setItem(storageKey, JSON.stringify(preferred));
      else localStorage.removeItem(storageKey);
    } catch { /* Resizing still works without storage. */ }
  }
  root.addEventListener('reset-columns', () => {
    preferred = [];
    paint();
    save();
  });
  paint();
  const observer = new ResizeObserver(paint);
  observer.observe(root);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  bars.forEach((bar, i) => {
    const direction = i ? -1 : 1;
    function resize(value) {
      preferred = sizes.slice();
      preferred[i] = Math.max(minimum[i], Math.min(value, root.clientWidth - middle - sizes[1-i]));
      paint();
    }
    bar.onpointerdown = (event) => {
      if (event.button !== 0 || !event.isPrimary || !sizes) return;
      const start = event.clientX;
      const width = sizes[i];
      bar.setPointerCapture(event.pointerId);
      root.classList.add('resizing');
      bar.classList.add('dragging');
      bar.onpointermove = (move) => {
        if (move.pointerId === event.pointerId) resize(width + direction * (move.clientX - start));
      };
    };
    bar.onlostpointercapture = () => {
      bar.onpointermove = null;
      root.classList.remove('resizing');
      bar.classList.remove('dragging');
      save();
    };
    bar.ondblclick = () => {
      preferred = [];
      paint();
      save();
    };
    bar.onkeydown = (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Enter'].includes(event.key)) return;
      event.preventDefault();
      if (event.key === 'Enter') return bar.ondblclick();
      resize(sizes[i] + direction * (event.key === 'ArrowLeft' ? -16 : 16));
      save();
    };
  });
}
