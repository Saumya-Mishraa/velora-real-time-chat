// GIF + sticker search (GIPHY).
//
// Two ways to reach GIPHY, picked automatically:
//   "server" - GET /api/gifs/* (the key lives in server/.env as GIPHY_API_KEY;
//              results are cached server-side and shared by every user)
//   "direct" - straight from the browser with VITE_GIPHY_API_KEY in client/.env
//   "none"   - neither is configured: the picker shows a setup hint.
// Results are also cached in memory so reopening the picker or revisiting a
// search is instant.

import api from "./api.js";

const KEY = import.meta.env.VITE_GIPHY_API_KEY || "";
const BASE = "https://api.giphy.com/v1";
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 120;

let backendPromise = null;
export const getGifBackend = () => {
  if (!backendPromise) {
    backendPromise = api
      .get("/gifs/status")
      .then(({ data }) => (data?.enabled ? "server" : KEY ? "direct" : "none"))
      .catch(() => {
        backendPromise = null; // server may just be waking up - ask again next time
        return KEY ? "direct" : "none";
      });
  }
  return backendPromise;
};

const pick = (item, kind) => {
  const im = item.images || {};
  const preview = im.fixed_width_small || im.fixed_width || im.fixed_height_small || im.original;
  const full =
    kind === "stickers"
      ? { url: im.fixed_height?.webp || im.fixed_height?.url || im.original?.url, mime: im.fixed_height?.webp ? "image/webp" : "image/gif" }
      : { url: im.downsized_medium?.url || im.downsized?.url || im.original?.url, mime: "image/gif" };
  return {
    id: item.id,
    title: item.title || "",
    preview: preview?.webp || preview?.url,
    previewW: Number(preview?.width) || 100,
    previewH: Number(preview?.height) || 100,
    url: full.url,
    mimeType: full.mime,
  };
};

const cache = new Map();

export const fetchGiphy = async ({ kind = "gifs", q = "", offset = 0, limit = 24, signal } = {}) => {
  const backend = await getGifBackend();
  if (backend === "none") throw new Error("no-key");

  const term = q.trim();
  const cacheKey = `${backend}|${kind}|${term.toLowerCase()}|${offset}|${limit}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;

  let data;
  if (backend === "server") {
    const { data: json } = await api.get(`/gifs/${kind}`, { params: { q: term, offset, limit }, signal });
    data = json;
  } else {
    const params = new URLSearchParams({ api_key: KEY, limit: String(limit), offset: String(offset), rating: "pg-13" });
    let path = `${kind}/trending`;
    if (term) {
      path = `${kind}/search`;
      params.set("q", term);
    }
    const res = await fetch(`${BASE}/${path}?${params}`, { signal });
    if (!res.ok) throw new Error(`giphy ${res.status}`);
    const json = await res.json();
    data = {
      items: (json.data || []).map((d) => pick(d, kind)).filter((i) => i.url && i.preview),
      total: json.pagination?.total_count ?? 0,
      count: json.pagination?.count ?? (json.data || []).length,
    };
  }
  cache.set(cacheKey, { at: Date.now(), data });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return data;
};

// Cached results for instant paint (null when not cached yet).
export const peekGiphy = ({ kind, q = "", offset = 0, limit = 24 }) => {
  for (const backend of ["server", "direct"]) {
    const hit = cache.get(`${backend}|${kind}|${q.trim().toLowerCase()}|${offset}|${limit}`);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
  }
  return null;
};

// Warm trending + the backend check while the browser is idle.
export const warmGiphy = () => {
  const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 1200));
  idle(() => {
    getGifBackend()
      .then((b) => b !== "none" && fetchGiphy({ kind: "gifs" }).catch(() => {}))
      .catch(() => {});
  });
};
