import express from "express";
import { protect } from "../middleware/auth.js";

// GIF / sticker search proxy (GIPHY).
//
// Why a proxy: the API key stays on the server (never shipped in the browser
// bundle), every client shares one short-lived cache so repeat searches and
// "trending" open instantly, and the response is trimmed to just what the
// picker needs instead of GIPHY's very large payload.
//
// Enable it by setting GIPHY_API_KEY in server/.env (free key from
// https://developers.giphy.com). Without it the client falls back to
// VITE_GIPHY_API_KEY, and without either the picker shows a setup hint.

const router = express.Router();
router.use(protect);

const BASE = "https://api.giphy.com/v1";
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 400;
const cache = new Map(); // url -> { at, data }

const keyOf = () => process.env.GIPHY_API_KEY || "";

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

router.get("/status", (req, res) => res.json({ enabled: !!keyOf() }));

router.get("/:kind(gifs|stickers)", async (req, res) => {
  const key = keyOf();
  if (!key) return res.status(503).json({ message: "GIF search isn't configured on the server." });

  const kind = req.params.kind;
  const q = String(req.query.q || "").trim().slice(0, 80);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 24, 1), 50);
  const offset = Math.min(Math.max(parseInt(req.query.offset, 10) || 0, 0), 4999);

  const params = new URLSearchParams({ api_key: key, limit: String(limit), offset: String(offset), rating: "pg-13" });
  let path = `${kind}/trending`;
  if (q) {
    path = `${kind}/search`;
    params.set("q", q);
  }
  const url = `${BASE}/${path}?${params}`;
  const cacheKey = `${kind}|${q.toLowerCase()}|${limit}|${offset}`;

  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
    res.set("Cache-Control", "private, max-age=120");
    return res.json(hit.data);
  }

  try {
    const upstream = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!upstream.ok) return res.status(502).json({ message: `GIF provider error (${upstream.status}).` });
    const json = await upstream.json();
    const data = {
      items: (json.data || []).map((d) => pick(d, kind)).filter((i) => i.url && i.preview),
      total: json.pagination?.total_count ?? 0,
      count: json.pagination?.count ?? (json.data || []).length,
    };
    cache.set(cacheKey, { at: Date.now(), data });
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    res.set("Cache-Control", "private, max-age=120");
    res.json(data);
  } catch (err) {
    res.status(502).json({ message: "Couldn't reach the GIF provider." });
  }
});

export default router;
