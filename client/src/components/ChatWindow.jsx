import React, { useEffect, useLayoutEffect, useRef, useState, useMemo, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowLeft, Info, Wifi, WifiOff, Loader2, Search, ChevronDown, ChevronUp, X, ArrowDown, Pin, Phone, Video, SearchX, MonitorPlay, RotateCw, Radio, Square } from "lucide-react";
import Avatar from "./Avatar.jsx";
import OnlineIndicator from "./OnlineIndicator.jsx";
import MessageBubble from "./MessageBubble.jsx";
import MessageInput from "./MessageInput.jsx";
import TypingIndicator from "./TypingIndicator.jsx";
import MessageInfoModal from "./MessageInfoModal.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useSocket } from "../context/SocketContext.jsx";
import { useCall } from "../context/CallContext.jsx";
import { useGroupCall } from "../context/GroupCallContext.jsx";
import { useWatchTogether } from "../context/WatchTogetherContext.jsx";
import { useLiveLocation } from "../context/LiveLocationContext.jsx";
import { GroupCallBanner } from "./GroupCallUI.jsx";
import LastSeen from "./LastSeen.jsx";
import useChatExtras from "../hooks/useChatExtras.js";
import { withStar } from "../utils/messageKinds.js";
import { getEntry, fetchLatest, saveMessages, PAGE_SIZE } from "../utils/chatCache.js";
import api from "../services/api.js";
import { mediaUrl, uploadFile, fileKind, errorMessage } from "../utils/media.js";

const otherMember = (conversation, userId) =>
  conversation && !conversation.isGroup
    ? conversation.members.find((m) => (m.id || m._id) !== userId)
    : null;

const timeAgo = (date) => {
  if (!date) return "";
  const diff = (Date.now() - new Date(date).getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return new Date(date).toLocaleString();
};

// How far from the bottom (px) still counts as "at the bottom" for
// auto-scroll purposes. A little slack avoids missing a message purely
// because of sub-pixel scroll rounding.
const BOTTOM_THRESHOLD = 120;
// Start loading older history when the reader gets this close to the top.
const LOAD_OLDER_THRESHOLD = 400;

const ts = (m) => new Date(m.createdAt).getTime();
const senderOf = (m) => m.sender?._id || m.sender;
const newClientId = () => `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
// Settled state of a message once the server has it.
const SETTLED = { _pending: false, status: undefined, error: undefined, uploadProgress: undefined };

// Merge incoming messages into the list without re-sorting or re-creating
// anything that didn't change (so memoized bubbles skip re-rendering):
//  - matches by _id, or by clientId (an optimistic bubble becoming the real message)
//  - appends newer messages at the end; only sorts if something arrived out of order
const mergeInto = (prev, incoming) => {
  if (!incoming.length) return prev;
  const byId = new Map();
  const byClient = new Map();
  prev.forEach((m, i) => {
    byId.set(m._id, i);
    if (m.clientId) byClient.set(m.clientId, i);
  });
  let next = prev;
  let copied = false;
  const own = () => {
    if (!copied) {
      next = prev.slice();
      copied = true;
    }
  };
  let outOfOrder = false;
  for (const m of incoming) {
    let i = byId.get(m._id);
    if (i === undefined && m.clientId) i = byClient.get(m.clientId);
    if (i !== undefined) {
      own();
      const old = next[i];
      next[i] = old._pending ? { ...old, ...m, ...SETTLED } : { ...old, ...m };
      byId.set(m._id, i);
      continue;
    }
    own();
    const last = next[next.length - 1];
    if (last && ts(m) < ts(last)) outOfOrder = true;
    byId.set(m._id, next.length);
    if (m.clientId) byClient.set(m.clientId, next.length);
    next.push(m);
  }
  if (outOfOrder) next.sort((a, b) => ts(a) - ts(b));
  return next;
};

// After a background refresh: take the server's version of everything it
// covers (so deletions/edits show up), but never lose what only exists
// locally - messages still sending, or newer than the fetch.
const reconcileLatest = (prev, fetched) => {
  if (!prev.length) return fetched;
  const newest = fetched.length ? ts(fetched[fetched.length - 1]) : -Infinity;
  const ids = new Set(fetched.map((m) => m._id));
  const clients = new Set(fetched.filter((m) => m.clientId).map((m) => m.clientId));
  const prevById = new Map(prev.map((m) => [m._id, m]));
  const base = fetched.map((m) => {
    const old = prevById.get(m._id);
    return old && (old.localUrl || old._fresh || old.clientId) ? { ...m, localUrl: old.localUrl, _fresh: old._fresh, clientId: old.clientId || m.clientId } : m;
  });
  const extra = prev.filter((m) => !ids.has(m._id) && (m._pending ? !(m.clientId && clients.has(m.clientId)) : ts(m) > newest));
  if (!extra.length) {
    // Nothing local to add: reuse the previous array if nothing actually changed.
    if (base.length === prev.length && base.every((m, i) => m === prev[i] || JSON.stringify(m) === JSON.stringify(prev[i]))) return prev;
    return base;
  }
  return [...base, ...extra].sort((a, b) => ts(a) - ts(b));
};

// Placeholder bubbles while a never-opened chat loads (instead of a bare "Loading…").
const MessagesSkeleton = () => (
  <div className="px-3 sm:px-4 space-y-3 pt-6" aria-busy="true" aria-label="Loading messages">
    {[["w-44", false], ["w-60", true], ["w-32", false], ["w-52", false], ["w-40", true], ["w-64", false], ["w-36", true]].map(([w, own], i) => (
      <div key={i} className={`flex ${own ? "justify-end" : "justify-start"}`}>
        <div className={`skeleton-bubble h-10 rounded-2xl ${w} ${own ? "bg-ember/25 rounded-br-sm" : "bg-white/8 bg-chat border border-white/5 rounded-bl-sm"}`} style={{ animationDelay: `${i * 90}ms` }} />
      </div>
    ))}
  </div>
);

// "You're sharing live location" strip (like WhatsApp's) while a share is on.
const LiveShareBanner = ({ share, onStop }) => {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);
  const mins = Math.max(0, Math.ceil((share.expiresAt - now) / 60000));
  const left = mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60 ? `${mins % 60} min` : ""}`.trim() : `${mins} min`;
  return (
    <div className="relative z-10 flex items-center gap-3 px-3 sm:px-4 py-2 bg-emerald-500/10 border-b border-emerald-500/20" role="status">
      <Radio size={16} className="text-emerald-400 animate-pulse flex-shrink-0" />
      <p className="flex-1 min-w-0 text-sm truncate">Sharing live location · {left} left</p>
      <button onClick={onStop} className="flex items-center gap-1.5 bg-red-500/90 hover:bg-red-500 text-white text-sm font-medium rounded-full px-4 min-h-[36px] flex-shrink-0">
        <Square size={11} fill="currentColor" /> Stop
      </button>
    </div>
  );
};

const ChatWindow = ({ conversation, onlineUserIds, onBack, onOpenGroupDetails, onConversationUpdate, onOpenMoment, loadingConversation, onForward, jumpToId, onJumpHandled }) => {
  const { user } = useAuth();
  const { socket, connectionState } = useSocket();
  const { startCall, callState } = useCall();
  const { startGroupCall, inGroupCall, activeCalls } = useGroupCall();
  const { sessions: watchSessions, openWatch, refreshSession } = useWatchTogether();
  const { sharesIn, stopLiveLocation } = useLiveLocation();
  // Effects below depend on the conversation's *id*; the full object is
  // read from a ref so settings/members updates (wallpaper, pin, mute,
  // name changes...) never re-fetch messages or tear down listeners.
  const conversationRef = useRef(conversation);
  conversationRef.current = conversation;
  const conversationId = conversation?._id;
  const myShares = sharesIn(conversationId);

  // The last-known messages paint on the very first render (no blank screen,
  // no spinner); the network only refreshes them in the background.
  const [messages, setMessages] = useState(() => getEntry(conversationId)?.messages || []);
  const [loading, setLoading] = useState(() => !getEntry(conversationId));
  const [loadError, setLoadError] = useState(false);
  const [hasMore, setHasMore] = useState(() => getEntry(conversationId)?.hasMore ?? true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [typingUsers, setTypingUsers] = useState(new Map());
  const [atBottom, setAtBottom] = useState(true);
  const [newMessageCount, setNewMessageCount] = useState(0);
  const [highlightedId, setHighlightedId] = useState(null);
  const [infoMessage, setInfoMessage] = useState(null);
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searchIndex, setSearchIndex] = useState(0);
  const [sendError, setSendError] = useState("");
  const [toast, setToast] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchDone, setSearchDone] = useState(false);
  const searchSeq = useRef(0);

  // Live updates for polls, view-once, live location (see hooks/useChatExtras.js).
  useChatExtras(socket, conversationId, setMessages, user.id);
  // Late joiners: is a watch party already running in this chat?
  useEffect(() => {
    if (conversationId) refreshSession(conversationId);
  }, [conversationId, refreshSession]);
  const searchDebounce = useRef(null);
  const [pinnedBarMessages, setPinnedBarMessages] = useState([]);

  const scrollRef = useRef(null);
  const innerRef = useRef(null);
  const bottomRef = useRef(null);
  const typingClearTimeouts = useRef(new Map());
  const deliveredAckedIds = useRef(new Set());
  const stickRef = useRef(true); // is the reader pinned to the newest message?
  const restoreRef = useRef(null); // scroll anchor while older messages are prepended
  const hasMoreRef = useRef(hasMore);
  hasMoreRef.current = hasMore;
  const loadingOlderRef = useRef(false);
  const unseenWhileAwayRef = useRef(false); // messages arrived while scrolled up / tab hidden
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const userRef = useRef(user);
  userRef.current = user;
  const socketRef = useRef(socket);
  socketRef.current = socket;

  const isBlocked =
    !conversation?.isGroup &&
    (user.blockedUsers || []).some(
      (id) => String(id) === String(otherMember(conversation, user.id)?.id || otherMember(conversation, user.id)?._id)
    );

  const mergeMessages = useCallback((incoming) => setMessages((prev) => mergeInto(prev, incoming)), []);
  const patchMessage = useCallback(
    (clientId, patch) => setMessages((prev) => prev.map((m) => (m.clientId === clientId && m._pending ? { ...m, ...patch } : m))),
    []
  );

  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const joinRoom = useCallback(() => {
    if (!socket || !conversationId) return;
    socket.emit("conversation:join", conversationId, () => {
      if (document.visibilityState === "visible") socket.emit("message:read", { conversationId });
    });
  }, [socket, conversationId]);

  // ---- loading ------------------------------------------------------------
  // Cache-first: show what we have immediately, refresh in the background.
  const loadLatest = useCallback(
    (showSpinner = false) => {
      if (!conversationId) return Promise.resolve();
      if (showSpinner) {
        setLoadError(false);
        if (!messagesRef.current.length) setLoading(true);
      }
      return fetchLatest(conversationId)
        .then((entry) => {
          if (conversationRef.current?._id !== conversationId) return;
          setMessages((prev) => reconcileLatest(prev, entry.messages));
          setHasMore(entry.hasMore);
          setLoadError(false);
        })
        .catch(() => {
          if (!messagesRef.current.length) setLoadError(true);
        })
        .finally(() => {
          if (conversationRef.current?._id === conversationId) setLoading(false);
        });
    },
    [conversationId]
  );

  useEffect(() => {
    if (!conversationId) return undefined;
    let cancelled = false;
    const entry = getEntry(conversationId);
    setMessages((prev) => (entry ? (prev === entry.messages ? prev : entry.messages) : []));
    setLoading(!entry);
    setLoadError(false);
    setHasMore(entry?.hasMore ?? true);
    setNewMessageCount(0);
    setAtBottom(true);
    stickRef.current = true;
    setShowSearch(false);
    setSearchQuery("");
    setSearchResults([]);
    setSearchDone(false);
    setPinnedBarMessages([]);
    deliveredAckedIds.current = new Set();

    loadLatest();

    api
      .get(`/messages/${conversationId}/pinned`)
      .then(({ data }) => !cancelled && setPinnedBarMessages(data.messages))
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [conversationId, loadLatest]);

  // Keep the shared cache in step with what's on screen, so leaving and
  // re-entering a chat is instant (pending/local-only bits are stripped there).
  useEffect(() => {
    if (conversationId && messages.length) saveMessages(conversationId, messages, hasMore);
  }, [messages, hasMore, conversationId]);

  // Older history: fetched when the reader nears the top; the scroll anchor is
  // restored in the layout effect below so the view doesn't jump.
  const loadOlder = useCallback(async () => {
    if (loadingOlderRef.current || !hasMoreRef.current || !conversationId) return;
    const first = messagesRef.current.find((m) => !m._pending);
    if (!first) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const { data } = await api.get(`/messages/${conversationId}`, { params: { before: first.createdAt, limit: PAGE_SIZE } });
      if (conversationRef.current?._id !== conversationId) return;
      const scroller = scrollRef.current;
      if (scroller) restoreRef.current = { height: scroller.scrollHeight, top: scroller.scrollTop };
      setHasMore(data.hasMore ?? data.messages.length >= PAGE_SIZE);
      if (data.messages.length) mergeMessages(data.messages);
      else restoreRef.current = null;
    } catch {
      /* the next scroll near the top retries */
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }, [conversationId, mergeMessages]);

  // (Re)join the room whenever the socket (re)connects or this chat opens.
  useEffect(() => {
    if (!socket || !conversationId) return undefined;
    joinRoom();
    // After a reconnect Socket.IO doesn't replay missed events, so
    // re-sync from the API instead of trusting nothing was missed.
    const resync = () => {
      loadLatest();
      joinRoom();
    };
    socket.io.on("reconnect", resync);
    return () => socket.io.off("reconnect", resync);
  }, [socket, conversationId, joinRoom, loadLatest]);

  // Returning to a backgrounded tab / waking the laptop: catch up.
  useEffect(() => {
    if (!conversationId) return undefined;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      loadLatest();
      socket?.emit("message:read", { conversationId });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [conversationId, socket, loadLatest]);

  // Acknowledge delivery for any message that arrives while this
  // conversation is mounted and isn't already accounted for (covers a
  // burst of messages fetched via the initial GET too, not just new
  // socket ones) — see section 5, "sender should never need to refresh".
  useEffect(() => {
    if (!socket || !conversationId || messages.length === 0) return;
    const toAck = messages
      .filter((m) => !m._pending && senderOf(m) !== user.id)
      .filter((m) => !deliveredAckedIds.current.has(m._id))
      .filter((m) => !(m.deliveredTo || []).some((u) => (u.id || u._id || u) === user.id))
      .map((m) => m._id);
    if (toAck.length === 0) return;
    toAck.forEach((id) => deliveredAckedIds.current.add(id));
    socket.emit("message:delivered", { conversationId, messageIds: toAck });
  }, [socket, conversationId, messages, user.id]);

  useEffect(() => {
    if (!socket) return undefined;

    const handleNew = (message) => {
      if (message.conversation !== conversationId) return;
      const mine = senderOf(message) === user.id;
      const pinned = stickRef.current;
      setMessages((prev) => mergeInto(prev, [{ ...message, _fresh: true }]));

      if (mine) {
        stickRef.current = true;
      } else if (pinned) {
        if (document.visibilityState === "visible") socket.emit("message:read", { conversationId });
        else unseenWhileAwayRef.current = true;
      } else {
        unseenWhileAwayRef.current = true;
        setNewMessageCount((c) => c + 1);
      }
    };

    const handleTypingStart = ({ conversationId: cid, userId }) => {
      if (cid !== conversationId || userId === user.id) return;
      const member = conversationRef.current?.members.find((m) => (m.id || m._id) === userId);
      setTypingUsers((prev) => new Map(prev).set(userId, member?.name || "Someone"));
      clearTimeout(typingClearTimeouts.current.get(userId));
      typingClearTimeouts.current.set(
        userId,
        setTimeout(() => {
          setTypingUsers((prev) => {
            const next = new Map(prev);
            next.delete(userId);
            return next;
          });
        }, 3500)
      );
    };

    const handleTypingStop = ({ conversationId: cid, userId }) => {
      if (cid !== conversationId) return;
      clearTimeout(typingClearTimeouts.current.get(userId));
      setTypingUsers((prev) => {
        if (!prev.has(userId)) return prev;
        const next = new Map(prev);
        next.delete(userId);
        return next;
      });
    };

    const handleReaction = ({ messageId, reactions }) => {
      setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, reactions } : m)));
    };

    const handleDelivered = ({ conversationId: cid, userId, messageIds }) => {
      if (cid !== conversationId) return;
      const ids = new Set(messageIds);
      setMessages((prev) =>
        prev.map((m) =>
          ids.has(m._id) && !(m.deliveredTo || []).some((u) => (u.id || u._id || u) === userId)
            ? { ...m, deliveredTo: [...(m.deliveredTo || []), userId] }
            : m
        )
      );
    };

    const handleSeen = ({ conversationId: cid, userId, messageIds }) => {
      if (cid !== conversationId) return;
      const ids = new Set(messageIds);
      setMessages((prev) =>
        prev.map((m) =>
          ids.has(m._id) && !(m.readBy || []).some((u) => (u.id || u._id || u) === userId)
            ? { ...m, readBy: [...(m.readBy || []), userId] }
            : m
        )
      );
    };

    const handleEditEvt = ({ messageId, text, editedAt }) => {
      setMessages((prev) =>
        prev.map((m) => (m._id === messageId ? { ...m, text, edited: true, editedAt } : m))
      );
    };

    const handleDeleteEvt = ({ messageId, mode }) => {
      if (mode === "everyone") {
        setMessages((prev) =>
          prev.map((m) => (m._id === messageId ? { ...m, deletedForEveryone: true, deleted: true } : m))
        );
      } else {
        setMessages((prev) => prev.filter((m) => m._id !== messageId));
      }
    };

    const handlePinEvt = ({ messageId, pinned }) => {
      setMessages((prev) => prev.map((m) => (m._id === messageId ? { ...m, pinned } : m)));
      if (conversationId) {
        api.get(`/messages/${conversationId}/pinned`).then(({ data }) => setPinnedBarMessages(data.messages)).catch(() => {});
      }
    };

    // Starred on another device (stars are private to the person).
    const handleStarEvt = ({ messageId, starred }) => {
      setMessages((prev) => prev.map((m) => (m._id === messageId ? withStar(m, user.id, !!starred) : m)));
    };

    socket.on("message:new", handleNew);
    socket.on("message:star", handleStarEvt);
    socket.on("typing:start", handleTypingStart);
    socket.on("typing:stop", handleTypingStop);
    socket.on("message:reaction", handleReaction);
    socket.on("message:delivered", handleDelivered);
    socket.on("message:seen", handleSeen);
    socket.on("message:edit", handleEditEvt);
    socket.on("message:delete", handleDeleteEvt);
    socket.on("message:pin", handlePinEvt);

    return () => {
      socket.off("message:new", handleNew);
      socket.off("message:star", handleStarEvt);
      socket.off("typing:start", handleTypingStart);
      socket.off("typing:stop", handleTypingStop);
      socket.off("message:reaction", handleReaction);
      socket.off("message:delivered", handleDelivered);
      socket.off("message:seen", handleSeen);
      socket.off("message:edit", handleEditEvt);
      socket.off("message:delete", handleDeleteEvt);
      socket.off("message:pin", handlePinEvt);
    };
  }, [socket, conversationId, user.id]);

  // Typing timers belong to the conversation; clear them when it changes.
  useEffect(() => {
    const timeouts = typingClearTimeouts.current;
    return () => {
      timeouts.forEach((t) => clearTimeout(t));
      timeouts.clear();
      setTypingUsers(new Map());
    };
  }, [conversationId]);

  // ---- scrolling -----------------------------------------------------------
  // Runs after the DOM updates but BEFORE the browser paints, so there is never
  // a frame where a new message is below the fold or the list jumps:
  //  - older history prepended -> keep the reader exactly where they were
  //  - otherwise, if pinned to the bottom -> stay pinned (first paint of a
  //    chat, own messages, incoming messages while reading the latest)
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const anchor = restoreRef.current;
    if (anchor) {
      restoreRef.current = null;
      el.scrollTop = anchor.top + (el.scrollHeight - anchor.height);
    } else if (stickRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, loading, typingUsers.size, conversationId]);

  // Images/GIFs finishing loading, the emoji tray opening, the on-screen
  // keyboard appearing... anything that changes heights keeps a pinned reader
  // pinned.
  useEffect(() => {
    const el = scrollRef.current;
    const inner = innerRef.current;
    if (!el || !inner || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => {
      if (stickRef.current && !restoreRef.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(inner);
    ro.observe(el);
    return () => ro.disconnect();
  }, [conversationId, !!conversation]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleScroll = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < BOTTOM_THRESHOLD;
    stickRef.current = nearBottom;
    setAtBottom(nearBottom);
    if (nearBottom) {
      // Messages that arrived while the reader was scrolled up are only
      // "seen" now: tell the server (clears the badge, turns the sender's
      // ticks blue). Previously they stayed unread until the chat was reopened.
      if (unseenWhileAwayRef.current && document.visibilityState === "visible") {
        unseenWhileAwayRef.current = false;
        socketRef.current?.emit("message:read", { conversationId: conversationRef.current?._id });
      }
      setNewMessageCount(0);
    } else if (scroller.scrollTop < LOAD_OLDER_THRESHOLD && hasMoreRef.current && !loadingRef.current) {
      loadOlder();
    }
  }, [loadOlder]);

  const scrollToBottom = () => {
    stickRef.current = true;
    const el = scrollRef.current;
    el?.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    setNewMessageCount(0);
  };

  const ensureLoadedRef = useRef(null);

  const jumpToMessage = useCallback(async (messageId) => {
    const found = (await ensureLoadedRef.current?.(messageId)) ?? !!document.getElementById(`message-${messageId}`);
    const el = document.getElementById(`message-${messageId}`);
    if (found && el) {
      stickRef.current = false;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedId(messageId);
      setTimeout(() => setHighlightedId((cur) => (cur === messageId ? null : cur)), 2200);
    }
  }, []);

  // In-chat search. Debounced, race-safe (a slow response for an old
  // query can't overwrite a newer one), and always ends in one of three
  // visible states: results, "No messages found", or an error.
  const runSearch = (q) => {
    setSearchQuery(q);
    clearTimeout(searchDebounce.current);
    const seq = ++searchSeq.current;
    if (!q.trim()) {
      setSearchResults([]);
      setSearchDone(false);
      setSearching(false);
      return;
    }
    setSearching(true);
    searchDebounce.current = setTimeout(async () => {
      try {
        const { data } = await api.get(`/messages/${conversationId}/search`, { params: { q: q.trim() } });
        if (seq !== searchSeq.current) return;
        // Oldest -> newest so "next" moves down the conversation.
        const results = [...data.messages].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
        setSearchResults(results);
        setSearchIndex(results.length ? results.length - 1 : 0);
        setSearchDone(true);
        if (results.length) jumpToMessage(results[results.length - 1]._id);
      } catch {
        if (seq !== searchSeq.current) return;
        setSearchResults([]);
        setSearchDone(true);
      } finally {
        if (seq === searchSeq.current) setSearching(false);
      }
    }, 250);
  };

  const closeSearch = () => {
    clearTimeout(searchDebounce.current);
    searchSeq.current += 1;
    setShowSearch(false);
    setSearchQuery("");
    setSearchResults([]);
    setSearchDone(false);
    setSearching(false);
  };

  const stepSearch = (dir) => {
    if (searchResults.length === 0) return;
    const next = (searchIndex + dir + searchResults.length) % searchResults.length;
    setSearchIndex(next);
    jumpToMessage(searchResults[next]._id);
  };

  useEffect(() => () => clearTimeout(searchDebounce.current), []);

  const matchIds = useMemo(() => new Set(searchResults.map((r) => r._id)), [searchResults]);

  // Results can sit above the loaded window (older than what's rendered).
  // Pull in history until the target message is in the DOM, then scroll.
  const ensureMessageLoaded = useCallback(
    async (messageId) => {
      if (document.getElementById(`message-${messageId}`)) return true;
      for (let i = 0; i < 12; i += 1) {
        const first = messagesRef.current.find((m) => !m._pending);
        if (!first) return false;
        try {
          const { data } = await api.get(`/messages/${conversationId}`, {
            params: { before: first.createdAt, limit: 50 },
          });
          if (!data.messages.length) return false;
          setHasMore(data.hasMore ?? true);
          mergeMessages(data.messages);
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          if (document.getElementById(`message-${messageId}`)) return true;
        } catch {
          return false;
        }
      }
      return false;
    },
    [conversationId, mergeMessages]
  );

  // Unread separator: first message not sent by me and not yet in my
  // readBy, computed once per load rather than re-derived every render.
  const firstUnreadId = useMemo(() => {
    const firstUnread = messages.find(
      (m) => !m._pending && senderOf(m) !== user.id && !(m.readBy || []).some((u) => (u.id || u._id || u) === user.id)
    );
    return firstUnread?._id || null;
  }, [messages, user.id]);

  ensureLoadedRef.current = ensureMessageLoaded;

  // Opened from the Starred list: scroll to (and flash) that message.
  useEffect(() => {
    if (loading || !jumpToId) return undefined;
    const t = setTimeout(async () => {
      await jumpToMessage(jumpToId);
      onJumpHandled?.();
    }, 200);
    return () => clearTimeout(t);
  }, [loading, jumpToId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // ---- sending -------------------------------------------------------------
  // Messages appear in the conversation the instant they're sent (a clock
  // while sending, ticks once the server confirms) and are never lost to a
  // flaky connection: while offline they wait in an outbox and go out when
  // the socket is back; retries are safe because the server de-duplicates by
  // clientId.
  const outbox = useRef(new Map()); // clientId -> { conversationId, wire }
  const uploads = useRef(new Map()); // clientId -> { conversationId, file, wireBase, duration }
  const blobUrls = useRef(new Set());

  const emitOutbox = useCallback(
    (clientId) => {
      const item = outbox.current.get(clientId);
      if (!item) return;
      const sock = socketRef.current;
      if (!sock?.connected) {
        patchMessage(clientId, { status: "queued", error: undefined });
        return;
      }
      patchMessage(clientId, { status: "sending", error: undefined });
      sock.timeout(20000).emit("message:send", { conversationId: item.conversationId, clientId, ...item.wire }, (err, res) => {
        if (err) return patchMessage(clientId, { status: "failed", error: "Couldn’t confirm it was sent." });
        if (res?.error) {
          outbox.current.delete(clientId);
          return patchMessage(clientId, { status: "failed", error: res.error });
        }
        if (res?.message) {
          outbox.current.delete(clientId);
          mergeMessages([res.message]);
        }
      });
    },
    [patchMessage, mergeMessages]
  );

  // Back online: send whatever was waiting.
  useEffect(() => {
    if (!socket) return undefined;
    const flush = () => {
      outbox.current.forEach((item, clientId) => {
        if (item.conversationId === conversationId) emitOutbox(clientId);
      });
    };
    socket.on("connect", flush);
    return () => socket.off("connect", flush);
  }, [socket, conversationId, emitOutbox]);

  useEffect(
    () => () => {
      blobUrls.current.forEach((u) => URL.revokeObjectURL(u));
      blobUrls.current.clear();
    },
    []
  );

  const optimisticBase = (clientId, extra) => {
    const u = userRef.current;
    return {
      _id: clientId,
      clientId,
      conversation: conversationRef.current?._id,
      sender: { _id: u.id, name: u.name, username: u.username, avatar: u.avatar },
      createdAt: new Date().toISOString(),
      deliveredTo: [u.id],
      readBy: [u.id],
      reactions: [],
      _pending: true,
      _fresh: true,
      status: "sending",
      ...extra,
    };
  };

  // Text / GIF / sticker / forwarded-style payloads.
  const send = useCallback(
    (payload) => {
      const clientId = newClientId();
      const replied = payload.replyTo ? messagesRef.current.find((m) => m._id === payload.replyTo) : null;
      const att = payload.attachment
        ? payload.viewOnce
          ? { mimeType: payload.attachment.mimeType }
          : { url: payload.attachment.path, name: payload.attachment.name, size: payload.attachment.size, mimeType: payload.attachment.mimeType, duration: payload.attachment.duration }
        : undefined;
      const optimistic = optimisticBase(clientId, {
        type: payload.type || "text",
        text: payload.text || "",
        attachment: att,
        replyTo: replied || null,
        mentions: payload.mentions || [],
        gif: !!payload.gif,
        sticker: !!payload.sticker,
        forwarded: !!payload.forwarded,
        viewOnce: !!payload.viewOnce,
      });
      stickRef.current = true;
      setMessages((prev) => mergeInto(prev, [optimistic]));
      outbox.current.set(clientId, { conversationId: conversationRef.current._id, wire: payload });
      emitOutbox(clientId);
      setSendError("");
      return true;
    },
    [emitOutbox] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const runUpload = useCallback(
    async (clientId) => {
      const job = uploads.current.get(clientId);
      if (!job) return;
      patchMessage(clientId, { status: "sending", uploadProgress: 0, error: undefined });
      let lastShown = 0;
      try {
        const data = await uploadFile(job.file, {
          onProgress: (p) => {
            if (p - lastShown >= 3 || p === 100) {
              lastShown = p;
              patchMessage(clientId, { uploadProgress: p });
            }
          },
        });
        const wire = {
          ...job.wireBase,
          attachment: {
            path: data.path,
            name: data.name || job.file.name,
            size: data.size ?? job.file.size,
            mimeType: data.mimeType || job.file.type,
            ...(job.duration ? { duration: job.duration } : {}),
          },
        };
        uploads.current.delete(clientId);
        outbox.current.set(clientId, { conversationId: job.conversationId, wire });
        patchMessage(clientId, { uploadProgress: 100 });
        emitOutbox(clientId);
      } catch (err) {
        patchMessage(clientId, { status: "failed", uploadProgress: undefined, error: errorMessage(err, "Upload failed. Check your connection and try again.") });
      }
    },
    [patchMessage, emitOutbox]
  );

  // Photos, videos, files and voice notes: shown at once from the local file
  // with a progress ring, uploaded in the background.
  const sendMedia = useCallback(
    ({ file, type, duration, text, viewOnce, replyTo: replyId, mentions }) => {
      const clientId = newClientId();
      const kind = type === "voice" ? "voice" : fileKind(file.type, file.name);
      const localUrl = URL.createObjectURL(file);
      blobUrls.current.add(localUrl);
      const replied = replyId ? messagesRef.current.find((m) => m._id === replyId) : null;
      const optimistic = optimisticBase(clientId, {
        type: kind,
        text: text || "",
        attachment: viewOnce ? { mimeType: file.type } : { url: localUrl, name: file.name, size: file.size, mimeType: file.type, ...(duration ? { duration } : {}) },
        localUrl: viewOnce ? undefined : localUrl,
        viewOnce: !!viewOnce,
        replyTo: replied || null,
        mentions: mentions || [],
        uploadProgress: 0,
      });
      stickRef.current = true;
      setMessages((prev) => mergeInto(prev, [optimistic]));
      uploads.current.set(clientId, {
        conversationId: conversationRef.current._id,
        file,
        duration,
        wireBase: { type: kind, text: text || "", replyTo: replyId || null, ...(mentions?.length ? { mentions } : {}), ...(viewOnce ? { viewOnce: true } : {}) },
      });
      runUpload(clientId);
    },
    [runUpload] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const handleRetry = useCallback(
    (message) => {
      const id = message.clientId;
      if (uploads.current.has(id)) runUpload(id);
      else if (outbox.current.has(id)) emitOutbox(id);
      else patchMessage(id, { error: "This message can’t be retried. Please send it again." });
    },
    [runUpload, emitOutbox, patchMessage]
  );

  const handleDiscard = useCallback((message) => {
    outbox.current.delete(message.clientId);
    uploads.current.delete(message.clientId);
    setMessages((prev) => prev.filter((m) => m.clientId !== message.clientId));
  }, []);

  // ---- typing (throttled: one event per ~2.5s while typing, one on stop) ---
  const typingState = useRef({ on: false, at: 0 });
  const handleTyping = useCallback(
    (isTyping) => {
      const st = typingState.current;
      const now = Date.now();
      if (isTyping) {
        if (st.on && now - st.at < 2500) return;
        st.on = true;
        st.at = now;
        socketRef.current?.emit("typing:start", { conversationId: conversationRef.current?._id });
      } else {
        if (!st.on) return;
        st.on = false;
        socketRef.current?.emit("typing:stop", { conversationId: conversationRef.current?._id });
      }
    },
    []
  );

  // ---- stable per-message handlers (keep memoized bubbles from re-rendering) --
  const handleDeleteForMe = useCallback(
    (message) => {
      socketRef.current?.emit("message:delete", { messageId: message._id, mode: "me" }, (res) => {
        if (res?.error) return alert(res.error);
        setMessages((prev) => prev.filter((m) => m._id !== message._id));
      });
    },
    []
  );
  const handleDeleteForEveryone = useCallback((message) => {
    socketRef.current?.emit("message:delete", { messageId: message._id, mode: "everyone" });
  }, []);
  const handleReact = useCallback((message, emoji) => {
    socketRef.current?.emit("message:react", { messageId: message._id, emoji });
  }, []);
  const handleEdit = useCallback((message, text) => {
    socketRef.current?.emit("message:edit", { messageId: message._id, text });
  }, []);
  const handlePin = useCallback((message) => {
    socketRef.current?.emit("message:pin", { messageId: message._id }, (res) => res?.error && alert(res.error));
  }, []);
  const handleUnpin = useCallback((message) => {
    socketRef.current?.emit("message:unpin", { messageId: message._id }, (res) => res?.error && alert(res.error));
  }, []);
  const handleStar = useCallback(async (message, starred) => {
    const uid = userRef.current.id;
    setMessages((prev) => prev.map((m) => (m._id === message._id ? withStar(m, uid, starred) : m)));
    try {
      await api.post(`/messages/single/${message._id}/${starred ? "star" : "unstar"}`);
    } catch {
      setMessages((prev) => prev.map((m) => (m._id === message._id ? withStar(m, uid, !starred) : m)));
      setToast(starred ? "Couldn't star that message." : "Couldn't remove the star.");
    }
  }, []);
  const handleShowInfo = useCallback((msg) => setInfoMessage(msg), []);
  const onOpenMomentRef = useRef(onOpenMoment);
  onOpenMomentRef.current = onOpenMoment;
  const handleOpenMoment = useCallback((id) => onOpenMomentRef.current?.(id), []);
  const onForwardRef = useRef(onForward);
  onForwardRef.current = onForward;
  const handleForward = useCallback((msg) => onForwardRef.current?.(msg), []);

  if (!conversation && loadingConversation) {
    return (
      <div className="flex-1 flex items-center justify-center text-muted text-sm">
        <Loader2 size={18} className="animate-spin mr-2" /> Opening chat…
      </div>
    );
  }

  if (!conversation) {
    return (
      <div className="flex-1 flex items-center justify-center text-muted">
        <div className="text-center">
          <p className="font-display text-xl mb-1">Select a conversation</p>
          <p className="text-sm">Choose a chat from the sidebar to start messaging.</p>
        </div>
      </div>
    );
  }

  const other = otherMember(conversation, user.id);
  const label = conversation.isGroup ? conversation.name : other?.name;
  const isOnline = other && onlineUserIds.has(String(other.id || other._id));
  const typingNames = Array.from(typingUsers.values());

  const wallpaper = mediaUrl(conversation.mySettings?.wallpaper);
  const canCall = !conversation.isGroup && !isBlocked && callState === "idle" && !inGroupCall && connectionState === "connected";
  // Group calls: not while in another call, and not if one is already running here (use the Join banner).
  const groupCallRunning = !!activeCalls[conversationId];
  const canGroupCall = conversation.isGroup && callState === "idle" && !inGroupCall && !groupCallRunning && connectionState === "connected";
  const watchSession = watchSessions[conversationId];
  const isGroupAdmin = (conversation.admins || []).some((a) => String(a?._id || a?.id || a) === String(user.id));

  return (
    <div
      className="flex-1 min-w-0 flex flex-col h-full bg-chat relative bg-cover bg-center overflow-hidden"
      style={wallpaper ? { backgroundImage: `url("${wallpaper}")` } : undefined}
    >
      {wallpaper && <div className="absolute inset-0 bg-bg/70 pointer-events-none" />}

      <div className="relative z-10 flex items-center gap-1 min-[400px]:gap-2 sm:gap-3 px-2 min-[400px]:px-3 sm:px-5 py-2.5 sm:py-4 border-b border-white/5 bg-chat/80 backdrop-blur">
        <button onClick={onBack} className="sm:hidden text-muted hover:text-ink w-9 h-9 min-[400px]:w-10 min-[400px]:h-10 flex items-center justify-center flex-shrink-0 rounded-full" aria-label="Back">
          <ArrowLeft size={20} />
        </button>
        <button onClick={onOpenGroupDetails} className="relative flex-shrink-0 hidden min-[360px]:block">
          <Avatar name={label} src={mediaUrl(conversation.isGroup ? conversation.avatar : other?.avatar)} size={40} />
          {!conversation.isGroup && (
            <OnlineIndicator online={isOnline} className="absolute -bottom-0.5 -right-0.5" />
          )}
        </button>
        <button onClick={onOpenGroupDetails} className="flex-1 min-w-0 text-left pl-1 min-[360px]:pl-0">
          <p className="font-medium truncate">{label}</p>
          <p className="text-xs text-muted truncate">
            {typingNames.length > 0
              ? `${typingNames.join(" and ")} ${typingNames.length > 1 ? "are" : "is"} typing…`
              : conversation.isGroup
              ? `${conversation.members.length} members`
              : isOnline
              ? "Online"
              : other?.lastSeen
              ? <LastSeen date={other.lastSeen} />
              : "Offline"}
          </p>
        </button>

        {conversation.isGroup && (
          <>
            <button
              onClick={() => startGroupCall(conversationId, "audio", conversation.name)}
              disabled={!canGroupCall}
              className="w-9 h-9 min-[400px]:w-10 min-[400px]:h-10 flex items-center justify-center flex-shrink-0 rounded-full text-muted hover:text-ember hover:bg-white/5 transition-colors disabled:opacity-40 disabled:hover:text-muted disabled:hover:bg-transparent"
              title={groupCallRunning ? "A call is already running — use Join call" : "Group voice call"}
              aria-label="Start group voice call"
            >
              <Phone size={18} />
            </button>
            <button
              onClick={() => startGroupCall(conversationId, "video", conversation.name)}
              disabled={!canGroupCall}
              className="w-9 h-9 min-[400px]:w-10 min-[400px]:h-10 flex items-center justify-center flex-shrink-0 rounded-full text-muted hover:text-ember hover:bg-white/5 transition-colors disabled:opacity-40 disabled:hover:text-muted disabled:hover:bg-transparent"
              title={groupCallRunning ? "A call is already running — use Join call" : "Group video call"}
              aria-label="Start group video call"
            >
              <Video size={18} />
            </button>
          </>
        )}

        {!conversation.isGroup && (
          <>
            <button
              onClick={() => startCall(conversation, "audio")}
              disabled={!canCall}
              className="w-9 h-9 min-[400px]:w-10 min-[400px]:h-10 flex items-center justify-center flex-shrink-0 rounded-full text-muted hover:text-ember hover:bg-white/5 transition-colors disabled:opacity-40 disabled:hover:text-muted disabled:hover:bg-transparent"
              title="Voice call"
              aria-label="Start voice call"
            >
              <Phone size={18} />
            </button>
            <button
              onClick={() => startCall(conversation, "video")}
              disabled={!canCall}
              className="w-9 h-9 min-[400px]:w-10 min-[400px]:h-10 flex items-center justify-center flex-shrink-0 rounded-full text-muted hover:text-ember hover:bg-white/5 transition-colors disabled:opacity-40 disabled:hover:text-muted disabled:hover:bg-transparent"
              title="Video call"
              aria-label="Start video call"
            >
              <Video size={18} />
            </button>
          </>
        )}

        {/* Phones get "Watch together" from the attach menu; the header stays uncrowded. */}
        <button
          onClick={() => openWatch(conversationId, conversation.members)}
          className="hidden sm:flex w-10 h-10 items-center justify-center flex-shrink-0 rounded-full text-muted hover:text-ember hover:bg-white/5 transition-colors"
          title="Watch together"
          aria-label="Watch together"
        >
          <MonitorPlay size={18} />
        </button>

        <button
          onClick={() => (showSearch ? closeSearch() : setShowSearch(true))}
          className="w-9 h-9 min-[400px]:w-10 min-[400px]:h-10 flex items-center justify-center flex-shrink-0 rounded-full text-muted hover:text-ink hover:bg-white/5 transition-colors"
          title="Search in conversation"
          aria-label="Search in conversation"
        >
          <Search size={17} />
        </button>

        <div className="hidden sm:flex items-center gap-1 text-xs text-muted mr-1" title={`Connection: ${connectionState}`}>
          {connectionState === "connected" && <Wifi size={14} className="text-online" />}
          {connectionState === "connecting" && <Loader2 size={14} className="animate-spin text-amber" />}
          {connectionState === "offline" && <WifiOff size={14} className="text-muted" />}
        </div>

        <button
          onClick={onOpenGroupDetails}
          className="w-9 h-9 min-[400px]:w-10 min-[400px]:h-10 flex items-center justify-center flex-shrink-0 rounded-full text-muted hover:text-ink hover:bg-white/5 transition-colors"
          aria-label="Chat info"
        >
          <Info size={18} />
        </button>
      </div>

      {conversation.isGroup && (
        <div className="relative z-10">
          <GroupCallBanner conversationId={conversationId} groupName={conversation.name} />
        </div>
      )}
      {watchSession && (
        <div className="relative z-10 flex items-center gap-3 px-3 sm:px-4 py-2 bg-ember/10 border-b border-ember/20" role="status">
          <MonitorPlay size={16} className="text-ember flex-shrink-0" />
          <p className="flex-1 min-w-0 text-sm truncate">Watch party in progress</p>
          <button
            onClick={() => openWatch(conversationId, conversation.members)}
            className="bg-ember text-bg text-sm font-medium rounded-full px-4 min-h-[36px] hover:brightness-110 flex-shrink-0"
          >
            Join
          </button>
        </div>
      )}

      {myShares.length > 0 && (
        <LiveShareBanner share={myShares[0]} onStop={() => stopLiveLocation(myShares[0].messageId)} />
      )}

      <AnimatePresence>
        {showSearch && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="relative z-10 bg-chat/95 backdrop-blur border-b border-white/5 px-3 sm:px-4 py-2 overflow-hidden"
          >
            <div className="flex items-center gap-1.5 sm:gap-2">
              <Search size={14} className="text-muted flex-shrink-0" />
              <input
                autoFocus
                value={searchQuery}
                onChange={(e) => runSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") stepSearch(e.shiftKey ? -1 : 1);
                  if (e.key === "Escape") closeSearch();
                }}
                placeholder="Search messages"
                aria-label="Search messages"
                className="flex-1 bg-transparent outline-none text-base sm:text-sm placeholder:text-muted min-w-0 py-1"
              />
              {searching && <Loader2 size={14} className="animate-spin text-muted flex-shrink-0" />}
              {searchResults.length > 0 && (
                <span className="text-xs text-muted flex-shrink-0 tabular-nums">
                  {searchIndex + 1}/{searchResults.length}
                </span>
              )}
              <button onClick={() => stepSearch(-1)} disabled={searchResults.length === 0} aria-label="Previous match" className="w-9 h-9 flex items-center justify-center flex-shrink-0 text-muted hover:text-ink disabled:opacity-30">
                <ChevronUp size={16} />
              </button>
              <button onClick={() => stepSearch(1)} disabled={searchResults.length === 0} aria-label="Next match" className="w-9 h-9 flex items-center justify-center flex-shrink-0 text-muted hover:text-ink disabled:opacity-30">
                <ChevronDown size={16} />
              </button>
              <button onClick={closeSearch} aria-label="Close search" className="w-9 h-9 flex items-center justify-center flex-shrink-0 text-muted hover:text-ink">
                <X size={16} />
              </button>
            </div>
            {searchDone && !searching && searchQuery.trim() && searchResults.length === 0 && (
              <div role="status" className="flex items-center gap-2 text-sm text-muted pt-1 pb-2 pl-6">
                <SearchX size={15} className="flex-shrink-0" />
                <span className="min-w-0 break-words">No messages found for “{searchQuery.trim()}”</span>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {pinnedBarMessages.length > 0 && (
        <div className="relative z-10 flex items-center gap-2 px-4 py-1.5 bg-amber/10 border-b border-white/5 text-xs overflow-x-auto">
          <Pin size={12} className="text-amber flex-shrink-0" />
          <button
            onClick={() => jumpToMessage(pinnedBarMessages[0]._id)}
            className="truncate hover:underline"
          >
            {pinnedBarMessages[0].text || "Pinned attachment"}
          </button>
          {pinnedBarMessages.length > 1 && (
            <span className="text-muted flex-shrink-0">+{pinnedBarMessages.length - 1} more</span>
          )}
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="chat-scroll relative z-10 flex-1 min-h-0 overflow-y-auto overflow-x-hidden pt-8 pb-4"
      >
        <div ref={innerRef}>
          {loadingOlder && (
            <div className="flex justify-center py-2 text-muted" role="status" aria-label="Loading earlier messages">
              <Loader2 size={16} className="animate-spin" />
            </div>
          )}
          {loading && messages.length === 0 ? (
            <MessagesSkeleton />
          ) : loadError && messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-muted text-sm text-center px-8" role="alert">
              <p>Couldn’t load messages.</p>
              <button onClick={() => loadLatest(true)} className="flex items-center gap-2 min-h-[40px] px-4 rounded-full bg-white/5 hover:bg-white/10 text-ink">
                <RotateCw size={14} /> Try again
              </button>
            </div>
          ) : messages.length === 0 ? (
            <div className="flex items-center justify-center py-24 text-muted text-sm text-center px-8">
              Say hello and start the conversation.
            </div>
          ) : (
            messages.map((m, i) => {
              const sid = m.sender?._id || m.sender;
              const prevSid = i > 0 ? messages[i - 1].sender?._id || messages[i - 1].sender : null;
              return (
                <React.Fragment key={m.clientId || m._id}>
                  {m._id === firstUnreadId && (
                    <div className="flex items-center gap-3 px-6 py-2">
                      <div className="flex-1 h-px bg-ember/30" />
                      <span className="text-[10px] uppercase tracking-wide text-ember">Unread messages</span>
                      <div className="flex-1 h-px bg-ember/30" />
                    </div>
                  )}
                  <MessageBubble
                    message={m}
                    isOwn={sid === user.id}
                    isGroup={conversation.isGroup}
                    currentUserId={user.id}
                    memberCount={conversation.members.length}
                    showSender={conversation.isGroup && (i === 0 || prevSid !== sid)}
                    highlighted={highlightedId === m._id}
                    highlightTerm={showSearch ? searchQuery.trim() : ""}
                    isCurrentMatch={showSearch && searchResults[searchIndex]?._id === m._id}
                    isMatch={showSearch && matchIds.has(m._id)}
                    onOpenMoment={handleOpenMoment}
                    onReply={setReplyTo}
                    onDeleteForMe={handleDeleteForMe}
                    onDeleteForEveryone={handleDeleteForEveryone}
                    onReact={handleReact}
                    onEdit={handleEdit}
                    onPin={handlePin}
                    onUnpin={handleUnpin}
                    onShowInfo={handleShowInfo}
                    onJumpToMessage={jumpToMessage}
                    onStar={handleStar}
                    onForward={handleForward}
                    onRetry={handleRetry}
                    onDiscard={handleDiscard}
                    members={conversation.members}
                    isAdmin={isGroupAdmin}
                  />
                </React.Fragment>
              );
            })
          )}
          {typingNames.length > 0 && <TypingIndicator name={typingNames.join(" and ")} />}
          <div ref={bottomRef} />
        </div>
      </div>

      <AnimatePresence>
        {!atBottom && newMessageCount > 0 && (
          <motion.button
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            onClick={scrollToBottom}
            className="absolute bottom-28 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 bg-ember text-bg text-xs font-medium px-4 py-2 rounded-full shadow-lg"
          >
            <ArrowDown size={14} /> {newMessageCount} New Message{newMessageCount > 1 ? "s" : ""}
          </motion.button>
        )}
      </AnimatePresence>

      <div className="relative z-10">
        {toast && (
          <div role="status" className="mx-3 mb-1 flex items-center gap-2 bg-white/5 border border-white/10 text-xs rounded-lg px-3 py-2">
            <span className="flex-1 min-w-0">{toast}</span>
            <button onClick={() => setToast("")} aria-label="Dismiss" className="flex-shrink-0 p-1"><X size={12} /></button>
          </div>
        )}
        {sendError && (
          <div role="alert" className="mx-3 mb-1 flex items-center gap-2 bg-red-500/10 border border-red-500/20 text-red-300 text-xs rounded-lg px-3 py-2">
            <span className="flex-1 min-w-0">{sendError}</span>
            <button onClick={() => setSendError("")} aria-label="Dismiss" className="flex-shrink-0 p-1"><X size={12} /></button>
          </div>
        )}
        <MessageInput
          conversationId={conversation._id}
          onSend={send}
          onSendMedia={sendMedia}
          onTyping={handleTyping}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(null)}
          isGroup={conversation.isGroup}
          members={conversation.members}
          currentUserId={user.id}
          disabled={isBlocked}
          disabledReason={isBlocked ? "You've blocked this contact. Unblock them from chat info to send messages." : ""}
        />
      </div>

      <MessageInfoModal
        messageId={infoMessage?._id}
        sentAt={infoMessage?.createdAt}
        onClose={() => setInfoMessage(null)}
      />
    </div>
  );
};

export default ChatWindow;
