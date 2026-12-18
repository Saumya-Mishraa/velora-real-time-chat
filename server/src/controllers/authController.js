import bcrypt from "bcryptjs";
import User from "../models/User.js";
import { toPublicUrl } from "../utils/mediaUrl.js";
import { validateUsername, validatePassword, validateEmail } from "../utils/validators.js";
import { signToken, newResetToken, hashResetToken, safeEqualHex, RESET_TTL_MS } from "../utils/tokens.js";
import { sendPasswordResetEmail, sendPasswordChangedEmail, appUrl } from "../utils/mailer.js";
import { getSocketIds } from "../socket/registry.js";

const BCRYPT_ROUNDS = 12;
// Used to spend the same time on "no such user" as on a wrong password, so
// response timing can't be used to discover which accounts exist.
const DUMMY_HASH = bcrypt.hashSync("velora-timing-equaliser", BCRYPT_ROUNDS);

const isText = (v, max = 500) => typeof v === "string" && v.length > 0 && v.length <= max;

const publicUser = (user, req) => ({
  id: user._id,
  name: user.name,
  username: user.username,
  email: user.email,
  avatar: toPublicUrl(user.avatar, req),
  bio: user.bio,
  statusMessage: user.statusMessage,
  status: user.status,
  lastSeen: user.lastSeen,
  privacy: user.privacy,
  blockedUsers: user.blockedUsers,
});

// Closes every live socket of a user (their other devices) after their
// sessions were revoked. The device that made the request (it tells us its
// socket id) is kept: it is about to switch to its fresh token.
const dropSockets = (req, userId) => {
  const io = req.app.get("io");
  if (!io) return;
  const keep = String(req.headers["x-socket-id"] || "");
  for (const sid of getSocketIds(String(userId))) {
    if (sid !== keep) io.sockets.sockets.get(sid)?.disconnect(true);
  }
};

export const register = async (req, res) => {
  try {
    const { name, username, email, password, confirmPassword } = req.body;

    if (!name || !username || !email || !password) {
      return res.status(400).json({ message: "All fields are required." });
    }
    if (![name, username, email, password].every((v) => typeof v === "string")) {
      return res.status(400).json({ message: "Invalid input." });
    }
    if (confirmPassword !== undefined && password !== confirmPassword) {
      return res.status(400).json({ message: "Passwords do not match." });
    }
    // Single source of truth: utils/validators.js (login is intentionally
    // NOT validated this way so existing users with older credentials can
    // still sign in).
    const usernameCheck = validateUsername(username);
    if (!usernameCheck.ok) return res.status(400).json({ message: usernameCheck.message });
    const emailCheck = validateEmail(email);
    if (!emailCheck.ok) return res.status(400).json({ message: emailCheck.message });
    const passwordCheck = validatePassword(password, { username: usernameCheck.value, email: emailCheck.value });
    if (!passwordCheck.ok) return res.status(400).json({ message: passwordCheck.message });

    const existing = await User.findOne({
      $or: [{ email: emailCheck.value }, { username: usernameCheck.value }],
    });
    if (existing) {
      return res.status(409).json({ message: "Email or username already in use." });
    }

    const hashed = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const user = await User.create({
      name,
      username: usernameCheck.value,
      email: emailCheck.value,
      password: hashed,
      avatar: typeof req.body.avatar === "string" ? req.body.avatar : "",
    });

    const token = signToken(user);
    res.status(201).json({ token, user: publicUser(user, req) });
  } catch (err) {
    res.status(500).json({ message: "Registration failed." });
  }
};

export const login = async (req, res) => {
  try {
    const { identifier, password } = req.body; // identifier = email or username

    if (!isText(identifier, 254) || !isText(password, 200)) {
      return res.status(400).json({ message: "Email/username and password are required." });
    }

    const id = identifier.trim().toLowerCase();
    const user = await User.findOne({ $or: [{ email: id }, { username: id }] }).select("+password");

    // Always run one bcrypt comparison, whether or not the account exists.
    const match = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);
    if (!user || !match) {
      return res.status(401).json({ message: "Invalid credentials." });
    }

    // Quietly upgrade older hashes (cost 10) to the current cost.
    if (bcrypt.getRounds(user.password) < BCRYPT_ROUNDS) {
      user.password = await bcrypt.hash(password, BCRYPT_ROUNDS);
    }
    user.status = "online";
    user.lastSeen = new Date();
    await user.save();

    const token = signToken(user);
    res.json({ token, user: publicUser(user, req) });
  } catch (err) {
    res.status(500).json({ message: "Login failed." });
  }
};

export const logout = async (req, res) => {
  try {
    req.user.status = "offline";
    req.user.lastSeen = new Date();
    await req.user.save();
    res.json({ message: "Logged out." });
  } catch (err) {
    res.status(500).json({ message: "Logout failed." });
  }
};

export const me = async (req, res) => {
  res.json({ user: publicUser(req.user, req) });
};

// Same answer whether or not the email exists, so this endpoint can't be used
// to find out who has an account. The reset link goes ONLY to the account's
// inbox - it is never in the HTTP response.
const GENERIC_FORGOT = "If an account exists for that email, we've sent a password reset link. It expires in 15 minutes.";

export const forgotPassword = async (req, res) => {
  try {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (!email) return res.status(400).json({ message: "Please enter your email." });

    const user = await User.findOne({ email });
    if (user) {
      const token = newResetToken();
      user.resetTokenHash = hashResetToken(token);
      user.resetTokenExpires = new Date(Date.now() + RESET_TTL_MS);
      await user.save();
      const link = `${appUrl()}/reset-password?token=${encodeURIComponent(token)}`;
      // Not awaited: a slow mail server must not make "exists" answer slower
      // than "doesn't exist" (and so reveal it).
      sendPasswordResetEmail(user.email, user.name, link);
    }
    res.json({ message: GENERIC_FORGOT });
  } catch (err) {
    res.status(500).json({ message: "Could not process request." });
  }
};

export const resetPassword = async (req, res) => {
  const bad = () => res.status(400).json({ message: "This reset link is invalid or has expired. Please request a new one." });
  try {
    const { token, password } = req.body || {};
    if (!isText(token, 200) || !isText(password, 200)) return bad();

    const hash = hashResetToken(token);
    const user = await User.findOne({ resetTokenHash: hash, resetTokenExpires: { $gt: new Date() } }).select(
      "+resetTokenHash +resetTokenExpires +password"
    );
    if (!user || !safeEqualHex(user.resetTokenHash, hash)) return bad();

    const passwordCheck = validatePassword(password, { username: user.username, email: user.email });
    if (!passwordCheck.ok) return res.status(400).json({ message: passwordCheck.message });

    user.password = await bcrypt.hash(password, BCRYPT_ROUNDS);
    user.passwordChangedAt = new Date();
    user.tokenVersion = (user.tokenVersion || 0) + 1; // every existing session ends
    user.resetTokenHash = undefined; // single use
    user.resetTokenExpires = undefined;
    await user.save();

    dropSockets(req, user._id);
    sendPasswordChangedEmail(user.email, user.name);
    res.json({ message: "Password updated successfully. Please sign in with your new password." });
  } catch (err) {
    return bad();
  }
};

// Signed-in user changes their password: proves they know the current one,
// ends every OTHER session, and keeps this device signed in with a fresh token.
export const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!isText(currentPassword, 200) || !isText(newPassword, 200)) {
      return res.status(400).json({ message: "Current and new password are required." });
    }
    const user = await User.findById(req.user._id).select("+password");
    if (!(await bcrypt.compare(currentPassword, user.password))) {
      return res.status(400).json({ message: "Your current password is incorrect." });
    }
    const check = validatePassword(newPassword, { username: user.username, email: user.email });
    if (!check.ok) return res.status(400).json({ message: check.message });
    if (await bcrypt.compare(newPassword, user.password)) {
      return res.status(400).json({ message: "Choose a password different from your current one." });
    }

    user.password = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    user.passwordChangedAt = new Date();
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();

    dropSockets(req, user._id);
    sendPasswordChangedEmail(user.email, user.name);
    res.json({ message: "Password changed. You were signed out of your other devices.", token: signToken(user) });
  } catch (err) {
    res.status(500).json({ message: "Could not change password." });
  }
};

// "Log out of all other devices": every old token dies, this device gets a new one.
export const logoutAll = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();
    dropSockets(req, user._id);
    res.json({ message: "Signed out of all other devices.", token: signToken(user) });
  } catch (err) {
    res.status(500).json({ message: "Could not sign out other devices." });
  }
};
