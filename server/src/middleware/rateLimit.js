import { rateLimit, ipKeyGenerator } from "express-rate-limit";

// Brute-force protection. Counters are per server process (in memory), which is
// right for a single instance like a typical Render/Railway deployment.
const base = {
  standardHeaders: "draft-7",
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, trustProxy: false },
};
const tooMany = (message) => (req, res) => res.status(429).json({ message });

// Normalises "Alice@x.com " / "alice@x.com" so changing letter case or adding
// spaces can't be used to dodge the per-account limit.
const idPart = (req) => String(req.body?.identifier || req.body?.email || "").trim().toLowerCase().slice(0, 120);

export const loginLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 8, // 8 wrong-or-right attempts per account per IP per 15 minutes
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${idPart(req)}`,
  handler: tooMany("Too many sign-in attempts. Please wait 15 minutes and try again."),
});

// Many different accounts from one IP (credential stuffing).
export const loginIpLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 40,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  handler: tooMany("Too many sign-in attempts from this network. Please wait a few minutes."),
});

export const registerLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  limit: 10,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  handler: tooMany("Too many accounts created from this network. Please try again later."),
});

// Also stops the endpoint being used to spam someone's inbox.
export const forgotLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  limit: 5,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${idPart(req)}`,
  handler: tooMany("Too many reset requests. Please try again in an hour."),
});

export const resetLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  limit: 10,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  handler: tooMany("Too many attempts. Please try again in an hour."),
});

// Sensitive actions for a signed-in user (change password, log out everywhere).
export const accountActionLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: (req) => `${req.user ? String(req.user._id) : ipKeyGenerator(req.ip)}`,
  handler: tooMany("Too many attempts. Please wait a few minutes."),
});

// Generous ceiling on the whole API: stops floods without ever being noticed
// by normal use (a busy chat makes a few requests per second at most).
export const apiLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: 600,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
  skip: (req) => req.path === "/health",
  handler: tooMany("Too many requests. Please slow down."),
});
