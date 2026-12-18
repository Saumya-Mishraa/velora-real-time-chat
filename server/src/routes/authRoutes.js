import express from "express";
import {
  register, login, logout, me, forgotPassword, resetPassword, changePassword, logoutAll,
} from "../controllers/authController.js";
import { checkUsername } from "../controllers/authExtrasController.js";
import { protect } from "../middleware/auth.js";
import {
  loginLimiter, loginIpLimiter, registerLimiter, forgotLimiter, resetLimiter, accountActionLimiter,
} from "../middleware/rateLimit.js";

const router = express.Router();

router.get("/check-username", checkUsername);
router.post("/register", registerLimiter, register);
router.post("/login", loginIpLimiter, loginLimiter, login);
router.post("/logout", protect, logout);
router.get("/me", protect, me);
router.post("/forgot-password", forgotLimiter, forgotPassword);
router.post("/reset-password", resetLimiter, resetPassword);
router.post("/change-password", protect, accountActionLimiter, changePassword);
router.post("/logout-all", protect, accountActionLimiter, logoutAll);

export default router;
