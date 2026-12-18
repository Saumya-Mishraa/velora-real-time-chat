import nodemailer from "nodemailer";

// Sends transactional email (password reset, "your password was changed").
//
// Three modes, picked automatically:
//   1. BREVO_API_KEY set   -> Brevo's HTTPS API. Use this on hosts that block
//                             SMTP ports (Render's free plan does).
//   2. SMTP_USER + SMTP_PASS set -> SMTP (Gmail by default, with an App Password).
//   3. neither             -> nothing is sent; the message is printed in the
//                             SERVER log only. It is never returned to the browser.
//
// Credentials only ever come from environment variables, never from code.

const FROM_ADDRESS = () => process.env.MAIL_FROM_ADDRESS || process.env.SMTP_USER || "";
const FROM_NAME = () => process.env.MAIL_FROM_NAME || "Velora";

export const mailMode = () => {
  if (process.env.BREVO_API_KEY) return "brevo";
  if (process.env.SMTP_USER && process.env.SMTP_PASS) return "smtp";
  return "log";
};

let smtp = null;
const smtpTransport = () => {
  if (!smtp) {
    const port = Number(process.env.SMTP_PORT) || 465;
    smtp = nodemailer.createTransport({
      host: process.env.SMTP_HOST || "smtp.gmail.com",
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: String(process.env.SMTP_PASS).replace(/\s+/g, "") },
      // Fail fast instead of hanging a request when the host blocks SMTP.
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  }
  return smtp;
};
// Test hook: lets tests swap in a fake transport.
export const __setSmtpTransportForTests = (t) => {
  smtp = t;
};

const sendViaBrevo = async ({ to, subject, text, html }) => {
  const res = await fetch(process.env.BREVO_API_URL || "https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json", "api-key": process.env.BREVO_API_KEY },
    body: JSON.stringify({
      sender: { name: FROM_NAME(), email: FROM_ADDRESS() },
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text,
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Brevo responded ${res.status}: ${(await res.text()).slice(0, 200)}`);
};

/** Resolves true if the message was handed to a mail provider. Never throws. */
export const sendMail = async ({ to, subject, text, html }) => {
  const mode = mailMode();
  try {
    if (mode === "brevo") {
      await sendViaBrevo({ to, subject, text, html });
      return true;
    }
    if (mode === "smtp") {
      await smtpTransport().sendMail({ from: `"${FROM_NAME()}" <${FROM_ADDRESS()}>`, to, subject, text, html });
      return true;
    }
    console.warn(`[mail] No mail provider configured (set BREVO_API_KEY or SMTP_USER/SMTP_PASS). Email NOT sent.\n  To: ${to}\n  Subject: ${subject}\n  ${text.replace(/\n/g, "\n  ")}`);
    return false;
  } catch (err) {
    console.error(`[mail] Could not send "${subject}" to ${to} via ${mode}:`, err.message);
    return false;
  }
};

// The link in the email points at the web app. APP_URL wins; otherwise the
// first concrete (non-wildcard) CLIENT_URL entry.
export const appUrl = () => {
  const explicit = process.env.APP_URL;
  if (explicit) return explicit.replace(/\/+$/, "");
  const first = String(process.env.CLIENT_URL || process.env.CLIENT_URLS || "")
    .split(",")
    .map((s) => s.trim())
    .find((s) => s && !s.includes("*"));
  return (first || "http://localhost:5173").replace(/\/+$/, "");
};

const shell = (title, bodyHtml) => `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f4f7;font-family:Arial,Helvetica,sans-serif;color:#1a1a22">
<div style="max-width:480px;margin:0 auto;background:#fff;border-radius:12px;padding:28px">
<h2 style="margin:0 0 12px;font-size:20px">${title}</h2>${bodyHtml}
<p style="color:#8a8a99;font-size:12px;margin-top:24px">Velora &middot; If you didn't expect this email you can safely ignore it.</p>
</div></body></html>`;

export const sendPasswordResetEmail = (to, name, link) =>
  sendMail({
    to,
    subject: "Reset your Velora password",
    text: `Hi ${name || "there"},\n\nWe got a request to reset your Velora password. Open this link within 15 minutes:\n\n${link}\n\nIf you didn't ask for this, ignore this email - your password won't change.`,
    html: shell(
      "Reset your password",
      `<p>Hi ${escapeHtml(name || "there")},</p><p>We got a request to reset your Velora password. The link works once and expires in 15 minutes.</p>
<p style="margin:24px 0"><a href="${link}" style="background:#ff6b4a;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold">Choose a new password</a></p>
<p style="font-size:13px;color:#555">Or paste this into your browser:<br><span style="word-break:break-all">${link}</span></p>`
    ),
  });

export const sendPasswordChangedEmail = (to, name) =>
  sendMail({
    to,
    subject: "Your Velora password was changed",
    text: `Hi ${name || "there"},\n\nYour Velora password was just changed and you were signed out of all devices. If this wasn't you, reset your password right away.`,
    html: shell(
      "Your password was changed",
      `<p>Hi ${escapeHtml(name || "there")},</p><p>Your Velora password was just changed and you were signed out of all devices.</p><p><b>If this wasn't you</b>, reset your password right away.</p>`
    ),
  });

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
