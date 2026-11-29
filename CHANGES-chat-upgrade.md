# Chat upgrade — what changed and why

## 1. Smooth, real-time chatting
- **Optimistic sending**: a message appears in the chat the instant you send it (clock icon),
  then gets its tick when the server confirms. Offline messages wait in an outbox and go out on
  reconnect; a failed one shows *Retry / Discard*. The server de-duplicates by `clientId`, so a
  retry can never create a double message. (`ChatWindow.jsx`, `socketHandler.js`)
- **Photos / videos / files / voice notes** show immediately from the local file with a progress
  percentage and upload in the background — the composer is never locked while a file uploads.
- **Typing lag fixed**: every keystroke used to write to localStorage and re-render the whole chat
  list. Drafts are now saved debounced (`useDrafts.js`); typing events are throttled.
- **Bubbles no longer re-animate/re-measure the whole list**: removed the framer-motion `layout`
  animation from every message, memoized `MessageBubble`, new messages use a cheap CSS ease-in.
- Scroll stays pinned to the newest message (also while images load / the tray opens), older
  history loads automatically when you scroll up without the view jumping, and a pill shows
  "N new messages" if you're reading old ones.
- 1–3 emoji-only messages render large (WhatsApp style).

## 2. Faster DM opening
- Last-known messages paint on the **first frame** (cache), then refresh in the background
  (`utils/chatCache.js`). The first open shows a skeleton instead of "Loading…".
- The chat list **prefetches** your most recent chats and any row you hover/touch.
- Server: message history query runs membership check + page in parallel, uses `.lean()`, and
  returns `hasMore`; `message:send` went from ~7 sequential DB round trips to 1 parallel batch
  + the write; replied-to messages are now checked to belong to the same chat (security fix);
  gzip via the optional `compression` package.

## 3. Offline calls
- The server answers immediately with `offline` instead of ringing for 35 s; a missed call is
  still logged for the other person. The caller sees **one** "Unavailable right now" card
  (Close / Try again) that closes itself after 8 s — no ringtone, camera released at once.
- Also fixed: hanging up while the invite was still in flight left the call ringing on the server.

## 4. Flip camera
- `utils/camera.js`: releases the current camera first (phones can only open one), tries the
  opposite `facingMode`, falls back to cycling devices by id, and restores the original camera if
  nothing works. Works while "Calling…" (before connection) as well as mid-call, in 1:1 and
  group calls, keeps camera-off state, shows a spinner and clear error messages.

## 5. GIFs, stickers, emoji
- One tray (Emoji / GIFs / Stickers) docked above the keyboard area instead of floating popups.
- Emoji uses the device's native emoji (no per-emoji image downloads), inserts **at the cursor**,
  and stays open for multiple picks. Picker + trending GIFs are preloaded while idle.
- GIFs/stickers: cached results, debounced search with cancellation, infinite scroll, skeletons,
  no layout jumps. Optional **server-side key** (`GIPHY_API_KEY` in `server/.env`, route
  `/api/gifs`) so the key isn't in the browser; `VITE_GIPHY_API_KEY` still works.
  **Without either key GIFs/stickers can't load — the tray now says so clearly.**

## 6. Live location (redesigned)
- "Share location" sheet opens on a live map of where you are: **Share live location**
  (15 min / 1 h / 8 h) or **Send current location** (one-time pin). Tapping the button is the consent.
- Chat card: avatar pin with pulse, time-left bar, "updated Ns ago", tap for a full-screen map
  with follow/recenter, directions, and Stop. A "Sharing live location · Stop" banner sits at the
  top of the chat while you share. Shares resume after a page reload if permission is already granted.

## 7. Status black screen
Likely causes, all addressed: real-time payloads carried a different media URL shape than REST
(relative `/uploads/..` vs absolute) so a fresh status could point at the wrong origin until a
refresh; the 5.5 s timer ran before the image had loaded; no error/retry/loading state; blocked
autoplay-with-sound left a frozen video; the poster's own status waited for a socket event.
Now: absolute URLs everywhere (statuses **and** live chat media), spinner until loaded,
auto-retry ×2 then a *Try again* button, timer starts only after load, muted-autoplay fallback with
"Tap for sound", the poster's own status shows instantly from the local file, next statuses are
preloaded, Cloudinary images are resized and iPhone `.mov` is served as H.264 MP4.

## Setup notes
- Server: `cd server && npm install` (adds the optional `compression` package).
- Optional: set `GIPHY_API_KEY` in `server/.env` for GIFs/stickers.
- Live location needs HTTPS (or localhost) and the browser's location permission.
