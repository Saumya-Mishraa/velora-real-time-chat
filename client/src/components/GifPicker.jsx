import React, { useCallback, useEffect, useRef, useState } from "react";
import { Search, Loader2, AlertCircle, X } from "lucide-react";
import { fetchGiphy, getGifBackend, peekGiphy } from "../services/giphy.js";

const PAGE = 24;

const Skeleton = ({ sticker }) => (
  <div className="grid grid-cols-3 gap-1.5 px-1.5" aria-hidden="true">
    {Array.from({ length: 9 }).map((_, i) => (
      <div key={i} className={`rounded-lg bg-white/5 animate-pulse ${sticker ? "aspect-square" : i % 3 === 1 ? "aspect-[4/5]" : "aspect-[4/3]"}`} />
    ))}
  </div>
);

// GIF / sticker grid shown inside the media tray. `onPick(item, kind)`.
//  - paints cached results instantly, debounces typing, cancels stale requests
//  - loads more automatically as you scroll (no "Load more" button)
//  - thumbnails reserve their space up front, so nothing jumps while loading
const GifPicker = ({ kind = "gifs", onPick }) => {
  const sticker = kind === "stickers";
  const [backend, setBackend] = useState(null); // "server" | "direct" | "none"
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [items, setItems] = useState(() => peekGiphy({ kind, q: "", offset: 0, limit: PAGE })?.items || []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const seq = useRef(0);
  const abortRef = useRef(null);
  const sentinelRef = useRef(null);
  const scrollRef = useRef(null);
  const stateRef = useRef({ loading: false, hasMore: false, count: 0 });
  stateRef.current = { loading, hasMore, count: items.length };

  useEffect(() => {
    let alive = true;
    getGifBackend().then((b) => alive && setBackend(b));
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 300);
    return () => clearTimeout(t);
  }, [query]);

  const load = useCallback(
    async (offset) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const id = ++seq.current;
      setLoading(true);
      setError("");
      try {
        const res = await fetchGiphy({ kind, q: debounced, offset, limit: PAGE, signal: ctrl.signal });
        if (id !== seq.current) return;
        setItems((prev) => (offset === 0 ? res.items : [...prev, ...res.items.filter((n) => !prev.some((p) => p.id === n.id))]));
        setHasMore(res.count >= PAGE && offset + res.count < res.total);
      } catch (e) {
        if (id !== seq.current || e?.name === "AbortError" || e?.name === "CanceledError") return;
        setError("Couldn’t load. Check your connection and try again.");
      } finally {
        if (id === seq.current) setLoading(false);
      }
    },
    [kind, debounced]
  );

  useEffect(() => {
    if (!backend || backend === "none") return undefined;
    const cached = peekGiphy({ kind, q: debounced, offset: 0, limit: PAGE });
    setItems(cached ? cached.items : []);
    setHasMore(false);
    scrollRef.current?.scrollTo?.({ top: 0 });
    load(0);
    return () => abortRef.current?.abort();
  }, [backend, load, kind, debounced]);

  // Infinite scroll.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !scrollRef.current) return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        const { loading: l, hasMore: h, count } = stateRef.current;
        if (entries[0].isIntersecting && h && !l && count > 0) load(count);
      },
      { root: scrollRef.current, rootMargin: "200px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [load, backend]);

  if (backend === "none") {
    return (
      <div className="h-full flex items-center justify-center p-6 text-center">
        <div className="max-w-[280px]">
          <AlertCircle size={22} className="mx-auto mb-2 text-amber" />
          <p className="text-sm font-medium mb-1">GIF search isn’t set up</p>
          <p className="text-xs text-muted">
            Add a free GIPHY key as <code className="text-ink">GIPHY_API_KEY</code> in <code className="text-ink">server/.env</code> (or{" "}
            <code className="text-ink">VITE_GIPHY_API_KEY</code> in <code className="text-ink">client/.env</code>) and restart.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="px-3 pb-2 flex-shrink-0">
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={sticker ? "Search stickers" : "Search GIFs"}
            aria-label={sticker ? "Search stickers" : "Search GIFs"}
            enterKeyHint="search"
            className="w-full bg-chat border border-white/5 focus:border-ember/40 outline-none rounded-full pl-9 pr-9 py-2 text-base sm:text-sm placeholder:text-muted"
          />
          {query && (
            <button onClick={() => setQuery("")} aria-label="Clear search" className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-muted hover:text-ink">
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-1.5 pb-2">
        {error && (
          <div className="text-center text-sm text-muted py-6">
            {error}{" "}
            <button className="text-ember underline" onClick={() => load(0)}>Retry</button>
          </div>
        )}
        {!error && !backend && <Skeleton sticker={sticker} />}
        {!error && backend && loading && items.length === 0 && <Skeleton sticker={sticker} />}
        {!error && backend && !loading && items.length === 0 && (
          <p className="text-center text-sm text-muted py-8">Nothing found for “{debounced}”.</p>
        )}

        {items.length > 0 && (
          <div className={sticker ? "grid grid-cols-3 sm:grid-cols-4 gap-1.5" : "columns-2 sm:columns-3 gap-1.5"}>
            {items.map((it) => (
              <button
                key={it.id}
                type="button"
                onClick={() => onPick(it, kind)}
                title={it.title}
                className={`w-full block rounded-lg overflow-hidden bg-white/5 active:scale-95 transition-transform hover:ring-2 hover:ring-ember/60 focus-visible:ring-2 focus-visible:ring-ember ${sticker ? "aspect-square p-1" : "mb-1.5 break-inside-avoid"}`}
                style={sticker ? undefined : { aspectRatio: `${it.previewW} / ${it.previewH}` }}
              >
                <img src={it.preview} alt={it.title || (sticker ? "Sticker" : "GIF")} loading="lazy" decoding="async" draggable={false} className={`w-full h-full ${sticker ? "object-contain" : "object-cover"}`} />
              </button>
            ))}
          </div>
        )}

        <div ref={sentinelRef} className="h-px" />
        {loading && items.length > 0 && (
          <div className="flex justify-center py-3 text-muted"><Loader2 size={18} className="animate-spin" /></div>
        )}
        {items.length > 0 && <p className="text-[10px] text-muted text-center py-2">Powered by GIPHY</p>}
      </div>
    </div>
  );
};

export default GifPicker;
