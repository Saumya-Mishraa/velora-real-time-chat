import api from "../services/api.js";

// In-memory conversation cache + prefetch.
//
// Opening a chat used to mean: blank screen -> network round trip (often to a
// cold, remote server) -> render. Now the last-known messages are painted the
// same frame the chat opens, and the network only refreshes them in the
// background (stale-while-revalidate). The chat list also prefetches the most
// recent chats when it loads and when a row is hovered / touched, so most
// opens find the messages already waiting.
//
// Only committed messages live here (never optimistic/pending ones).

export const PAGE_SIZE = 30;
const MAX_CONVERSATIONS = 40;
const MAX_MESSAGES_PER_CHAT = 400;
const FRESH_MS = 15000; // don't re-prefetch a chat that was just fetched

const entries = new Map(); // conversationId -> { messages, hasMore, fetchedAt }
const inflight = new Map(); // conversationId -> Promise<entry>

const ts = (m) => new Date(m.createdAt).getTime();

const store = (id, entry) => {
  // Map keeps insertion order: delete + set marks it most-recently used.
  entries.delete(id);
  entries.set(id, entry);
  while (entries.size > MAX_CONVERSATIONS) entries.delete(entries.keys().next().value);
  return entry;
};

export const getEntry = (id) => entries.get(id) || null;

// Called by the chat window whenever its committed messages change.
export const saveMessages = (id, messages, hasMore) => {
  if (!id) return;
  // Strip local-only bits: pending sends, blob preview URLs (revoked when the
  // window closes) and the "just arrived" animation flag.
  const committed = messages
    .filter((m) => !m._pending)
    .map((m) => {
      if (!m.localUrl && !m._fresh) return m;
      const { localUrl, _fresh, ...rest } = m; // eslint-disable-line no-unused-vars
      return rest;
    });
  const prev = entries.get(id);
  store(id, {
    messages: committed.length > MAX_MESSAGES_PER_CHAT ? committed.slice(-MAX_MESSAGES_PER_CHAT) : committed,
    hasMore: hasMore ?? prev?.hasMore ?? true,
    fetchedAt: prev?.fetchedAt || 0,
  });
};

// Newest page from the server, de-duplicated across callers (prefetch +
// the chat window opening at the same moment share one request).
export const fetchLatest = (id) => {
  if (inflight.has(id)) return inflight.get(id);
  const p = api
    .get(`/messages/${id}`, { params: { limit: PAGE_SIZE } })
    .then(({ data }) => {
      const prev = entries.get(id);
      const latest = data.messages || [];
      const hasMore = data.hasMore ?? latest.length >= PAGE_SIZE;
      // Keep older history we already loaded; replace the window the server
      // just covered (so deletions are reflected too).
      const cutoff = hasMore && latest.length ? ts(latest[0]) : -Infinity;
      const older = (prev?.messages || []).filter((m) => ts(m) < cutoff);
      return store(id, {
        messages: [...older, ...latest],
        hasMore: older.length ? prev.hasMore : hasMore,
        fetchedAt: Date.now(),
      });
    })
    .finally(() => inflight.delete(id));
  inflight.set(id, p);
  return p;
};

export const prefetch = (id) => {
  if (!id) return;
  const e = entries.get(id);
  if (e && Date.now() - e.fetchedAt < FRESH_MS) return;
  fetchLatest(id).catch(() => {});
};

// Warm the first few chats while the browser is idle, one at a time so it
// never competes with whatever the person is actually doing.
export const prefetchRecent = (conversationIds, { count = 6 } = {}) => {
  const queue = conversationIds.slice(0, count).filter((id) => !entries.has(id));
  const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 250));
  const next = () => {
    const id = queue.shift();
    if (!id) return;
    fetchLatest(id)
      .catch(() => {})
      .finally(() => idle(next));
  };
  idle(next);
};

// A live message for a chat that isn't open keeps its cache current.
export const upsertIncoming = (message) => {
  const id = String(message?.conversation || "");
  const e = entries.get(id);
  if (!e) return;
  const i = e.messages.findIndex((m) => m._id === message._id);
  const messages = i >= 0 ? e.messages.map((m, j) => (j === i ? { ...m, ...message } : m)) : [...e.messages, message];
  entries.set(id, { ...e, messages });
};

export const dropConversation = (id) => {
  entries.delete(id);
  inflight.delete(id);
};

export const clearAll = () => {
  entries.clear();
  inflight.clear();
};
