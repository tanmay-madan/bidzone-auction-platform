import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import api from "../services/api";
import { useAuth } from "../context/AuthContext";
import AuthShell from "../components/AuthShell";
import { Alert } from "../components/ui";

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const navigate = useNavigate();
  const { logout } = useAuth();
  const [form, setForm] = useState({ password: "", confirm: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError("");
    if (form.password !== form.confirm) return setError("The passwords don't match.");
    setBusy(true);
    try {
      await api.post("/auth/reset-password", { token, password: form.password });
      // Every session was signed out on the server, including this one.
      logout();
      navigate("/login", { replace: true, state: { notice: "Password updated. Log in with your new password." } });
    } catch (err) {
      setError(err.response?.data?.message || "Could not reset the password.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      eyebrow="Account recovery"
      title="Choose a new password"
      subtitle="Pick something you don't use anywhere else. All your other sessions will be signed out."
      footer={
        <>
          Link expired?{" "}
          <Link to="/forgot-password" className="font-medium text-gold hover:text-gold-light">Send a new one</Link>
        </>
      }
    >
      {!token ? (
        <Alert>This reset link is incomplete. Open the link from your email again.</Alert>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="label" htmlFor="password">New password</label>
            <input id="password" type="password" required minLength={6} maxLength={72} autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="input" />
          </div>
          <div>
            <label className="label" htmlFor="confirm">Confirm new password</label>
            <input id="confirm" type="password" required autoComplete="new-password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} className="input" />
          </div>
          {error && <Alert>{error}</Alert>}
          <button type="submit" disabled={busy} className="btn-gold w-full py-3">
            {busy ? "Saving…" : "Update password"}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
