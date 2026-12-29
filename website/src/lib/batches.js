// A cursor advances each search index independently. One pending read per
// stream keeps older pages from overtaking newer ones or crossing dockets.
export function batchStream(first, load, append) {
  let cursor = first.next;
  const seen = new Set(first.rows.map((row) => row.id));
  let pending;
  return {
    get count() {
      return seen.size;
    },
    get done() {
      return !cursor || seen.size >= first.total;
    },
    next() {
      if (this.done) return Promise.resolve();
      if (pending) return pending;
      pending = load(cursor)
        .then((page) => {
          if (page.next === cursor) throw new Error('Stream stopped advancing');
          const fresh = page.rows.filter((row) => !seen.has(row.id));
          if (fresh.length) append(fresh);
          for (const item of fresh) seen.add(item.id);
          cursor = page.next;
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    },
  };
}

export function continueDocket(target, first, load, append, signal) {
  const stream = batchStream(first, load, append);
  if (stream.done) return;
  const end = document.createElement('div');
  end.className = 'batch-end';
  target.append(end);
  let busy = false,
    failed = false;
  const automatic = first.total <= 250 ? first.total : 50;
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (entry.isIntersecting && !failed) run();
    },
    { root: target.closest('.conversation'), rootMargin: '1800px 0px' },
  );
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  observer.observe(end);
  function paint() {
    end.innerHTML = `<span role="status">${stream.count.toLocaleString()} of ${first.total.toLocaleString()} messages${busy ? ' · Loading…' : ''}</span>
    ${stream.done || busy ? '' : `<button class="btn" type="button">${failed ? 'Retry' : 'Load more'}</button>`}`;
  }
  async function run() {
    if (busy || stream.done || signal.aborted) return;
    busy = true;
    failed = false;
    paint();
    try {
      await stream.next();
    } catch {
      failed = true;
    }
    busy = false;
    if (signal.aborted) return;
    paint();
    if (stream.done) observer.disconnect();
    else if (!failed) {
      if (stream.count < automatic) run();
      else {
        observer.unobserve(end);
        observer.observe(end);
      }
    }
  }
  end.onclick = (event) => {
    if (event.target.closest('button')) run();
  };
  run();
}
