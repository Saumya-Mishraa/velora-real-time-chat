import React, { useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import api from "../services/api.js";

const ForgotPassword = () => {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      // The reset link is e-mailed - the server never sends it back to the browser.
      const { data } = await api.post("/auth/forgot-password", { email });
      setMessage(data?.message || "If an account exists for that email, we've sent a password reset link.");
      setSent(true);
    } catch (err) {
      setError(err.response?.data?.message || "Couldn't send the reset email. Please check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-bg text-ink flex items-center justify-center px-4">
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-sm">
        <h1 className="font-display text-2xl font-semibold mb-1 text-center">Reset your password</h1>
        <p className="text-muted text-sm text-center mb-8">
          Enter your email and we'll help you get back in.
        </p>

        {sent ? (
          <div className="text-center space-y-4">
            <p className="text-sm text-ink" role="status">{message}</p>
            <p className="text-xs text-muted">
              Check your inbox, and your spam or promotions folder too. The link works once and expires in 15 minutes.
            </p>
            <button type="button" onClick={() => setSent(false)} className="text-xs text-ember hover:brightness-110">
              Use a different email
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            {error && (
              <p role="alert" className="text-sm text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">
                {error}
              </p>
            )}
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Your email"
              required
              className="w-full bg-sidebar border border-white/5 focus:border-ember/50 outline-none rounded-xl px-4 py-3 text-sm placeholder:text-muted transition-colors"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-ember text-bg font-medium rounded-xl py-3 hover:brightness-110 transition disabled:opacity-50"
            >
              {loading ? "Sending…" : "Send reset link"}
            </button>
          </form>
        )}

        <p className="text-sm text-muted text-center mt-6">
          <Link to="/login" className="text-ember hover:brightness-110">
            Back to login
          </Link>
        </p>
      </motion.div>
    </div>
  );
};

export default ForgotPassword;
