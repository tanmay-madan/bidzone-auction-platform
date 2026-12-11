import { useState } from "react";
import { Link } from "react-router-dom";
import api from "../services/api";
import AuthShell from "../components/AuthShell";
import { Alert, Icon } from "../components/ui";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const res = await api.post("/auth/forgot-password", { email });
      setSent(res.data.message);
    } catch (err) {
      setError(err.response?.data?.message || "Could not send the email. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      eyebrow="Account recovery"
      title="Forgot password"
      subtitle="Enter your email and we'll send you a link to choose a new password."
      footer={
        <>
          Remembered it?{" "}
          <Link to="/login" className="font-medium text-gold hover:text-gold-light">Back to log in</Link>
        </>
      }
    >
      {sent ? (
        <div className="space-y-4 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-gold/30 bg-gold/10 text-gold">
            <Icon.Mail className="h-6 w-6" />
          </span>
          <p className="text-ivory">{sent}</p>
          <p className="text-sm text-mute">The link works for 30 minutes. Check your spam folder if it doesn't arrive.</p>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="label" htmlFor="email">Email</label>
            <input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="input" />
          </div>
          {error && <Alert>{error}</Alert>}
          <button type="submit" disabled={busy} className="btn-gold w-full py-3">
            {busy ? "Sending…" : "Send reset link"}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
