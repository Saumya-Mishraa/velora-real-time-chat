import React, { useState } from "react";
import { KeyRound, LogOut, Loader2, ShieldCheck } from "lucide-react";
import api from "../services/api.js";
import { useAuth } from "../context/AuthContext.jsx";
import { validatePassword } from "../utils/validators.js";

const inputCls =
  "w-full bg-chat border border-white/5 focus:border-ember/40 outline-none rounded-xl px-4 py-2.5 text-sm placeholder:text-muted";

// Settings -> Privacy -> Security: change password, and end every other session.
// The server swaps the login token on both actions; this device is handed the
// new one, every other device is signed out immediately.
const SecuritySection = () => {
  const { replaceToken } = useAuth();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(null); // "password" | "all"
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmAll, setConfirmAll] = useState(false);

  const check = validatePassword(next);

  const changePassword = async (e) => {
    e.preventDefault();
    setError("");
    setNotice("");
    if (!current) return setError("Enter your current password.");
    if (!check.ok) return setError(check.message);
    if (next !== confirm) return setError("The new passwords don’t match.");
    setBusy("password");
    try {
      const { data } = await api.post("/auth/change-password", { currentPassword: current, newPassword: next });
      replaceToken(data.token);
      setNotice(data.message || "Password changed.");
      setCurrent("");
      setNext("");
      setConfirm("");
      setOpen(false);
    } catch (err) {
      setError(err.response?.data?.message || "Couldn’t change your password. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  const logoutAll = async () => {
    setError("");
    setNotice("");
    setBusy("all");
    try {
      const { data } = await api.post("/auth/logout-all");
      replaceToken(data.token);
      setNotice(data.message || "Signed out of all other devices.");
      setConfirmAll(false);
    } catch (err) {
      setError(err.response?.data?.message || "Couldn’t sign out other devices. Please try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mt-5 pt-4 border-t border-white/10 space-y-3" data-testid="security-section">
      <h4 className="text-sm font-medium flex items-center gap-2">
        <ShieldCheck size={15} className="text-ember" /> Security
      </h4>

      {error && (
        <p role="alert" className="text-sm text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3 py-2">
          {notice}
        </p>
      )}

      {!open ? (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            setNotice("");
          }}
          className="w-full flex items-center gap-3 text-left rounded-xl border border-white/10 hover:bg-white/5 px-4 py-3 min-h-[48px]"
        >
          <KeyRound size={17} className="text-muted" />
          <span>
            <span className="block text-sm">Change password</span>
            <span className="block text-xs text-muted">You’ll stay signed in here; other devices are signed out.</span>
          </span>
        </button>
      ) : (
        <form onSubmit={changePassword} className="space-y-2.5 rounded-xl border border-white/10 p-3">
          <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Current password" className={inputCls} />
          <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} placeholder="New password" className={inputCls} />
          {next && !check.ok && <p className="text-xs text-amber">{check.message}</p>}
          <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Confirm new password" className={inputCls} />
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={() => { setOpen(false); setError(""); }} className="flex-1 min-h-[44px] rounded-full bg-white/10 hover:bg-white/15 text-sm">
              Cancel
            </button>
            <button type="submit" disabled={busy === "password"} className="flex-1 min-h-[44px] rounded-full bg-ember text-bg font-medium text-sm hover:brightness-110 disabled:opacity-50 flex items-center justify-center gap-2">
              {busy === "password" && <Loader2 size={15} className="animate-spin" />} Update password
            </button>
          </div>
        </form>
      )}

      {!confirmAll ? (
        <button
          type="button"
          onClick={() => {
            setConfirmAll(true);
            setNotice("");
          }}
          className="w-full flex items-center gap-3 text-left rounded-xl border border-white/10 hover:bg-white/5 px-4 py-3 min-h-[48px]"
        >
          <LogOut size={17} className="text-muted" />
          <span>
            <span className="block text-sm">Sign out of all other devices</span>
            <span className="block text-xs text-muted">Use this if you lost a phone or signed in somewhere you shouldn’t have.</span>
          </span>
        </button>
      ) : (
        <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-3 space-y-2.5" role="alertdialog" aria-label="Confirm sign out of other devices">
          <p className="text-sm">Sign out everywhere except this device?</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setConfirmAll(false)} className="flex-1 min-h-[44px] rounded-full bg-white/10 hover:bg-white/15 text-sm">
              Cancel
            </button>
            <button type="button" onClick={logoutAll} disabled={busy === "all"} className="flex-1 min-h-[44px] rounded-full bg-red-500/90 hover:bg-red-500 text-white font-medium text-sm disabled:opacity-50 flex items-center justify-center gap-2">
              {busy === "all" && <Loader2 size={15} className="animate-spin" />} Sign out others
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default SecuritySection;
