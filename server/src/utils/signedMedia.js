import crypto from "node:crypto";
import { Socket } from "socket.io";

// Private uploads (local-disk storage).
//
// /uploads/<random-name> used to be a plain public folder: anyone holding a
// link - a forwarded screenshot of the address, a leaked log, a former chat
// member - could open a photo/voice note/document forever, even after "delete
// for everyone". Now every link the API or socket hands out carries a signature
// and an expiry:
//
//     /uploads/<file>?exp=<unix seconds>&sig=<HMAC-SHA256>
//
// - Only signed-in requests/sockets (i.e. chat members) ever receive such links.
// - A link stops working after 24-48h (UPLOAD_LINK_HOURS), so a leaked link dies.
// - The expiry is rounded to a time bucket, so the SAME url is produced for
//   everyone within a day: browsers keep caching images instead of re-downloading.
// - The database keeps the plain "/uploads/<file>" reference; signatures are
//   added on the way OUT and stripped on the way IN (toStoredRef).
//
// Cloudinary-hosted files are not affected: those are separate https URLs.
// Set UPLOADS_PUBLIC=true to switch signing off (old behaviour).

export const UPLOADS_PREFIX = "/uploads/";

export const signingEnabled = () => process.env.UPLOADS_PUBLIC !== "true";

const secret = () => process.env.UPLOAD_SIGNING_SECRET || process.env.JWT_SECRET || "";
const linkMs = () => (Number(process.env.UPLOAD_LINK_HOURS) > 0 ? Number(process.env.UPLOAD_LINK_HOURS) : 24) * 3600 * 1000;

const sigFor = (pathname, exp) => crypto.createHmac("sha256", secret()).update(`${pathname}|${exp}`).digest("base64url");

// Valid for between 1x and 2x the link lifetime, constant within a bucket.
const currentExp = (now = Date.now()) => Math.floor((Math.floor(now / linkMs()) * linkMs() + 2 * linkMs()) / 1000);

/** "/uploads/abc.jpg" -> "/uploads/abc.jpg?exp=...&sig=..." (idempotent). */
export const signUploadPath = (ref, now) => {
  if (!signingEnabled() || typeof ref !== "string" || !ref.startsWith(UPLOADS_PREFIX) || ref.includes("?")) return ref;
  const exp = currentExp(now);
  return `${ref}?exp=${exp}&sig=${sigFor(ref, exp)}`;
};

/** Signs a relative "/uploads/.." path or an absolute URL pointing at one. */
export const signMediaString = (value) => {
  if (typeof value !== "string" || value.length < 9 || !signingEnabled()) return value;
  if (value.startsWith(UPLOADS_PREFIX)) return signUploadPath(value);
  const m = /^(https?:\/\/[^/?#]+)(\/uploads\/[^?#]+)$/i.exec(value);
  return m ? `${m[1]}${signUploadPath(m[2])}` : value;
};

const isPlain = (v) => v !== null && typeof v === "object" && (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype);
const isBinary = (v) => Buffer.isBuffer(v) || v instanceof ArrayBuffer || ArrayBuffer.isView(v);

/** Deep copy of an outgoing payload with every local upload link signed. */
export const signOutgoing = (value, seen = new WeakSet()) => {
  if (typeof value === "string") return signMediaString(value);
  if (value === null || typeof value !== "object" || isBinary(value)) return value;
  if (seen.has(value)) return value;
  seen.add(value);
  // Mongoose docs / ObjectIds / Dates serialise themselves; do the same here
  // so their media fields get signed too.
  const node = !isPlain(value) && typeof value.toJSON === "function" ? value.toJSON() : value;
  if (node === null || typeof node !== "object") return node;
  if (Array.isArray(node)) return node.map((n) => signOutgoing(n, seen));
  const out = {};
  for (const [k, v] of Object.entries(node)) out[k] = signOutgoing(v, seen);
  return out;
};

/** Express guard for /uploads: requires a valid, unexpired signature. */
export const requireSignedUpload = (req, res, next) => {
  if (!signingEnabled()) return next();
  const { exp, sig } = req.query;
  const pathname = req.originalUrl.split("?")[0];
  const expNum = Number(exp);
  if (
    typeof sig === "string" &&
    Number.isFinite(expNum) &&
    expNum * 1000 > Date.now() &&
    sig.length === sigFor(pathname, expNum).length &&
    crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sigFor(pathname, expNum)))
  ) {
    return next();
  }
  res.setHeader("Cache-Control", "no-store");
  return res.status(403).json({ message: "This file link has expired or isn't valid. Reload Velora to get a fresh one." });
};

// Every event Velora pushes over Socket.IO - to one socket, a room, or all -
// and every acknowledgement it answers with passes through here, so no code path
// can hand out an unsigned link by accident.
export const installOutgoingMediaSigner = (io) => {
  if (!signingEnabled()) return;
  const patch = (proto) => {
    if (proto.__veloraSigned) return;
    const original = proto.emit;
    proto.emit = function emit(event, ...args) {
      return original.call(this, event, ...args.map((a) => (typeof a === "function" ? a : signOutgoing(a))));
    };
    proto.__veloraSigned = true;
  };
  patch(Socket.prototype); // socket.emit(...)
  patch(Object.getPrototypeOf(io.to("__velora_probe__"))); // io.to(room).emit / io.emit / socket.to().emit

  // Acknowledgement callbacks (the `ack?.({ message })` answers to client events).
  io.use((socket, next) => {
    socket.use((packet, nextPacket) => {
      const last = packet[packet.length - 1];
      if (typeof last === "function") packet[packet.length - 1] = (...a) => last(...a.map((x) => signOutgoing(x)));
      nextPacket();
    });
    next();
  });
};
