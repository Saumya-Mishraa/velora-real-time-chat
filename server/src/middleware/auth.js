import User from "../models/User.js";
import { verifyLoginToken, tokenMatchesUser } from "../utils/tokens.js";

export const protect = async (req, res, next) => {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.split(" ")[1] : null;

    if (!token) {
      return res.status(401).json({ message: "Not authorized, no token provided." });
    }

    const decoded = verifyLoginToken(token);
    const user = await User.findById(decoded.id);

    if (!user) {
      return res.status(401).json({ message: "Not authorized, user no longer exists." });
    }
    // The session was revoked (password changed/reset, or "log out of all devices").
    if (!tokenMatchesUser(decoded, user)) {
      return res.status(401).json({ message: "Not authorized, session ended. Please sign in again." });
    }

    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({ message: "Not authorized, token invalid or expired." });
  }
};
