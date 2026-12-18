import express from "express";
import http from "http";
import cors from "cors";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { Server } from "socket.io";
import helmet from "helmet";

// Load environment variables
dotenv.config();

import User from "./models/User.js";
import { connectDB } from "./config/db.js";
import mimeTypes from "mime-types";
import { INLINE_MIME_PREFIXES, INLINE_MIME_EXACT } from "./middleware/upload.js";
import { resolveMedia } from "./middleware/resolveMedia.js";
import { apiLimiter } from "./middleware/rateLimit.js";
import { requireSignedUpload, installOutgoingMediaSigner, signingEnabled } from "./utils/signedMedia.js";
import { mailMode } from "./utils/mailer.js";
import Status from "./models/Status.js";
import { initSocket } from "./socket/socketHandler.js";

import authRoutes from "./routes/authRoutes.js";
import userRoutes from "./routes/userRoutes.js";
import conversationRoutes from "./routes/conversationRoutes.js";
import messageRoutes from "./routes/messageRoutes.js";
import uploadRoutes from "./routes/uploadRoutes.js";
import callRoutes from "./routes/callRoutes.js";
import statusRoutes from "./routes/statusRoutes.js";
import momentRoutes from "./routes/momentRoutes.js";
import gifRoutes from "./routes/gifRoutes.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
const server = http.createServer(app);

// Render (and most PaaS platforms) sit behind a reverse proxy, so without
// this, req.protocol always reports "http" even when the public request
// was https — which breaks any URL we build from req.protocol/req.get("host")
// (see routes/uploadRoutes.js).
app.set("trust proxy", 1);

// Standard security headers (no sniffing, no framing, HSTS, referrer policy...).
// Cross-origin resource policy stays "cross-origin" because the web app lives
// on a different domain than this API and loads images/files from it.
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    crossOriginEmbedderPolicy: false,
  })
);

// Allowed frontend origins. Sources, all merged:
//   - the built-in local/dev + legacy deployed origins below
//   - CLIENT_URL  (one URL, or several separated by commas)
//   - CLIENT_URLS (same, an alias)
// Entries are matched ignoring case and any trailing slash - a very common
// mistake is "https://my-app.vercel.app/" in the env var, which never equals
// the browser's "https://my-app.vercel.app" Origin and silently blocks BOTH the
// REST API and the real-time socket. A "*" wildcard is supported for preview
// deployments, e.g. https://*.vercel.app
const normalizeOrigin = (o) => String(o || "").trim().replace(/\/+$/, "").toLowerCase();
const envOrigins = [process.env.CLIENT_URL, process.env.CLIENT_URLS]
  .filter(Boolean)
  .flatMap((v) => String(v).split(","))
  .map(normalizeOrigin)
  .filter(Boolean);
const allowedOrigins = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "https://nuvora-client.onrender.com",
  "https://localhost",
  ...envOrigins,
].map(normalizeOrigin);
const wildcardToRegExp = (pattern) =>
  new RegExp("^" + pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^./]+(?:\\.[^./]+)*") + "$");
const originMatchers = allowedOrigins.map((o) => (o.includes("*") ? wildcardToRegExp(o) : o));
const isOriginAllowed = (origin) => {
  const o = normalizeOrigin(origin);
  return originMatchers.some((m) => (typeof m === "string" ? m === o : m.test(o)));
};
console.log("Allowed frontend origins:", allowedOrigins.join(", "));

const warnedOrigins = new Set();

// CORS configuration
const corsOptions = {
  origin: (origin, callback) => {
    // Allow requests without an origin
    // (for example, Postman or server-to-server requests)
    if (!origin) {
      return callback(null, true);
    }

    if (isOriginAllowed(origin)) {
      return callback(null, true);
    }

    // Say so in the server log (once per origin) - otherwise a mis-set
    // CLIENT_URL just looks like "the app can't connect" with no clue why.
    if (!warnedOrigins.has(origin)) {
      warnedOrigins.add(origin);
      console.warn(
        `[CORS] Blocked origin "${origin}". Add it to CLIENT_URL on this server (comma-separate several). Allowed: ${allowedOrigins.join(", ")}`
      );
    }
    return callback(new Error("Not allowed by CORS"));
  },
  credentials: true,
};

// Socket.IO configuration
const io = new Server(server, {
  cors: corsOptions,
  // Detect dead connections (phone left Wi-Fi, laptop lid closed, proxy dropped
  // the socket) in ~30s instead of ~45s, so "online" / "last seen" catch up sooner.
  pingInterval: 15000,
  pingTimeout: 15000,
});

// Makes the Socket.IO server reachable from REST controllers (req.app.get("io"))
// so actions like creating a conversation can push real-time updates —
// e.g. joining the other member's socket to the new conversation room —
// without waiting for that socket to reconnect.
app.set("io", io);

// Gzip API responses (message pages, conversation lists...). Loaded
// optionally so the server still boots if `npm install` hasn't been re-run
// since "compression" was added to package.json.
try {
  const { default: compression } = await import("compression");
  app.use(compression({ threshold: 1024 }));
} catch {
  console.warn("Optional dependency 'compression' not installed - responses are sent uncompressed. Run `npm install` in /server.");
}

// Express CORS
app.use(cors(corsOptions));

// Parse JSON
app.use(express.json({ limit: "10mb" }));

// Static uploads folder. Hardened: no content sniffing, and anything that
// isn't plainly safe to render inline (images, audio, video, PDF, text)
// is forced to download so an uploaded file can never execute in the
// app's origin. `?download=1[&name=...]` forces a download for any type.
app.use(
  "/uploads",
  requireSignedUpload,
  express.static(path.join(__dirname, "uploads"), {
    index: false,
    dotfiles: "deny",
    setHeaders: (res, filePath) => {
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      const type = String(mimeTypes.lookup(filePath) || "").toLowerCase();
      const inlineSafe =
        INLINE_MIME_PREFIXES.some((p) => type.startsWith(p)) ||
        INLINE_MIME_EXACT.some((p) => type.startsWith(p));
      const q = res.req?.query || {};
      if (q.download || !inlineSafe || type.includes("svg")) {
        const rawName = typeof q.name === "string" && q.name ? q.name : path.basename(filePath);
        const safeName = rawName.replace(/[^\w.\- ()]/g, "_").slice(0, 150);
        res.setHeader("Content-Disposition", `attachment; filename="${safeName}"`);
      }
    },
  })
);

// Health check
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    message: "Velora server is running",
    // Handy when debugging a deployment: a number > 0 means real-time
    // connections are reaching this server.
    sockets: io.engine?.clientsCount ?? 0,
  });
});

// Resolve stored media references (avatars/wallpapers) to absolute URLs.
// Flood protection for the whole API (login/reset have much stricter limits of their own).
app.use("/api", apiLimiter);
app.use("/api", resolveMedia);

// API Routes
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/conversations", conversationRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/upload", uploadRoutes);
app.use("/api/calls", callRoutes);
app.use("/api/status", statusRoutes);
app.use("/api/moments", momentRoutes);
app.use("/api/gifs", gifRoutes);

// Central error handler
app.use((err, req, res, next) => {
  console.error("Server Error:", err);

  res.status(err.status || 500).json({
    message: err.message || "Server error.",
  });
});

// Every link pushed over sockets must carry a signature (see utils/signedMedia.js).
installOutgoingMediaSigner(io);

// Initialize Socket.IO
initSocket(io);

// Server port
const PORT = process.env.PORT || 5000;

// Connect to MongoDB first, then start server
connectDB()
  .then(async () => {
    // A restart / redeploy kills every socket without running the disconnect
    // handlers, which used to leave those people "online" forever with a stale
    // last-seen time. Nobody is connected to a freshly started process, so
    // reset them (last seen = now: the latest moment they could have been seen).
    try {
      const reset = await User.updateMany({ status: "online" }, { status: "offline", lastSeen: new Date() });
      if (reset.modifiedCount) console.log(`Reset ${reset.modifiedCount} stale "online" user(s) after restart.`);
    } catch (err) {
      console.warn("Couldn't reset stale presence:", err.message);
    }
    server.listen(PORT, "0.0.0.0", () => {
      console.log(`Velora server running on port ${PORT}`);
      // Loud, specific warnings for the two mistakes that quietly weaken security.
      const jwtSecret = String(process.env.JWT_SECRET || "");
      if (jwtSecret.length < 32 || /secret|password|velora|changeme|1234/i.test(jwtSecret)) {
        console.warn(
          `[SECURITY] JWT_SECRET is weak (${jwtSecret.length} characters${/secret|password|velora|changeme|1234/i.test(jwtSecret) ? ", contains a guessable word" : ""}). ` +
            "Anyone who sees one login token can guess it and forge tokens for ANY user. Use 64+ random characters, e.g. run: node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\""
        );
      }
      const cloudFlag = String(process.env.USE_CLOUDINARY || "");
      if (cloudFlag && cloudFlag !== "true" && cloudFlag.toLowerCase() === "true") {
        console.warn(
          `[CONFIG] USE_CLOUDINARY is "${cloudFlag}" but must be exactly "true" (lowercase) - Cloudinary is currently OFF and uploads go to local disk (lost on every redeploy on hosts like Render).`
        );
      }
      const mode = mailMode();
      console.log(
        `Email: ${mode === "brevo" ? "Brevo API" : mode === "smtp" ? `SMTP (${process.env.SMTP_HOST || "smtp.gmail.com"})` : "NOT CONFIGURED - password reset emails will only be printed here (set BREVO_API_KEY or SMTP_USER/SMTP_PASS)"}`
      );
      console.log(
        `Uploads: ${process.env.USE_CLOUDINARY === "true" ? "Cloudinary (public, unguessable links)" : signingEnabled() ? "local disk, PRIVATE signed expiring links" : "local disk, public links (UPLOADS_PUBLIC=true)"}`
      );
    });
    // Belt and braces for the 24h Status rule: the TTL index normally
    // deletes expired statuses, and this sweep covers databases where
    // TTL isn't available. Reads already ignore expired rows.
    const sweep = () => Status.deleteMany({ expiresAt: { $lte: new Date() } }).catch(() => {});
    sweep();
    setInterval(sweep, 10 * 60 * 1000).unref();
  })
  .catch((error) => {
    console.error("Failed to start server:", error.message);
    process.exit(1);
  });