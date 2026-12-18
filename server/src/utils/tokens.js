import jwt from "jsonwebtoken";
import crypto from "node:crypto";

// Login tokens (JWT) carry a "token version" (tv). Every user has a
// tokenVersion in the database; bumping it (password change/reset, "log out of
// all devices") instantly invalidates every token issued before. Without this a
// stolen token stayed valid for its full 7 days no matter what the owner did.
//
// Tokens issued before this change have no `tv`; they count as version 0, so
// nobody is logged out by the upgrade itself.
export const signToken = (user) =>
  jwt.sign({ id: String(user._id), tv: user.tokenVersion || 0 }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || "7d",
  });

// Throws if the token is invalid/expired/for another purpose; otherwise
// returns the decoded payload. (Pure signature/purpose check - the caller
// still compares `tv` with the user's current tokenVersion.)
export const verifyLoginToken = (token) => {
  const decoded = jwt.verify(token, process.env.JWT_SECRET);
  // Only real login tokens: a token minted for any other purpose must never
  // work as a session (the old password-reset JWT did).
  if (decoded.purpose) throw new Error("Wrong token purpose");
  return decoded;
};

export const tokenMatchesUser = (decoded, user) => (decoded.tv || 0) === (user.tokenVersion || 0);

// Password-reset tokens: random, single-use, stored HASHED (so a database leak
// can't be turned into account takeovers), 15 minutes.
export const RESET_TTL_MS = 15 * 60 * 1000;
export const newResetToken = () => crypto.randomBytes(32).toString("base64url");
export const hashResetToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");
export const safeEqualHex = (a, b) => {
  const x = Buffer.from(String(a), "hex");
  const y = Buffer.from(String(b), "hex");
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};
