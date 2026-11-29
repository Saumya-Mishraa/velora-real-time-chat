import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAuth } from "../context/AuthContext.jsx";

// Drafts are per user + per conversation and live in localStorage, so
// they survive leaving the chat, refreshing the page and closing the tab.
// A tiny external store keeps every consumer in sync — the composer, the
// sidebar's "Draft:" preview, and other open tabs (via the `storage`
// event) — without a context re-render of the whole tree.

const keyFor = (userId) => `velora_drafts:${userId}`;
const listeners = new Set();
let cache = { userId: null, map: {} };

const read = (userId) => {
  if (!userId) return {};
  try {
    return JSON.parse(localStorage.getItem(keyFor(userId)) || "{}") || {};
  } catch {
    return {};
  }
};

const ensure = (userId) => {
  if (cache.userId !== userId) cache = { userId, map: read(userId) };
  return cache.map;
};

const emit = () => listeners.forEach((l) => l());

const persist = (userId, map) => {
  cache = { userId, map };
  try {
    if (Object.keys(map).length === 0) localStorage.removeItem(keyFor(userId));
    else localStorage.setItem(keyFor(userId), JSON.stringify(map));
  } catch {
    // Storage full / unavailable: the in-memory copy still works this session.
  }
  emit();
};

export const setDraftFor = (userId, conversationId, text) => {
  if (!userId || !conversationId) return;
  const map = { ...ensure(userId) };
  if (text && text.trim()) map[conversationId] = { text, updatedAt: Date.now() };
  else delete map[conversationId];
  persist(userId, map);
};

export const clearDraftFor = (userId, conversationId) => setDraftFor(userId, conversationId, "");

const subscribe = (cb) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

// Whole-map snapshot (for the chat list).
export const useDrafts = () => {
  const { user } = useAuth();
  const userId = user?.id;

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === keyFor(userId)) {
        cache = { userId, map: read(userId) };
        emit();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [userId]);

  return useSyncExternalStore(
    subscribe,
    () => ensure(userId),
    () => ({})
  );
};

export const readDraftFor = (userId, conversationId) => ensure(userId)[conversationId]?.text || "";

const PERSIST_DELAY_MS = 400;

// One conversation's draft text + setters.
//
// The text lives in plain component state so typing re-renders ONLY the
// composer. Persisting it (a localStorage write + notifying the chat list's
// "Draft:" preview) is debounced and flushed when the chat closes or the tab
// hides - previously every keystroke did both, which made typing lag and
// re-rendered the whole sidebar.
export const useDraft = (conversationId) => {
  const { user } = useAuth();
  const userId = user?.id;
  const [text, setTextState] = useState(() => readDraftFor(userId, conversationId));
  const latest = useRef(text);
  const dirty = useRef(false);
  const timer = useRef(null);
  const ids = useRef({ userId, conversationId });
  ids.current = { userId, conversationId };

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    if (!dirty.current) return;
    dirty.current = false;
    setDraftFor(ids.current.userId, ids.current.conversationId, latest.current);
  }, []);

  // Switching chat / user: flush the old draft, load the new one.
  useEffect(() => {
    const fresh = readDraftFor(userId, conversationId);
    latest.current = fresh;
    dirty.current = false;
    setTextState(fresh);
    return flush;
  }, [userId, conversationId, flush]);

  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
    };
  }, [flush]);

  const setText = useCallback(
    (value) => {
      latest.current = value;
      dirty.current = true;
      setTextState(value);
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, PERSIST_DELAY_MS);
    },
    [flush]
  );

  const clear = useCallback(() => {
    clearTimeout(timer.current);
    latest.current = "";
    dirty.current = false;
    setTextState("");
    setDraftFor(ids.current.userId, ids.current.conversationId, "");
  }, []);

  return [text, setText, clear];
};
