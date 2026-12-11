import { useState } from "react";
import api from "../services/api";
import { useAuth } from "../context/AuthContext";
import { Icon } from "./ui";

// Gentle reminder for accounts that haven't confirmed their email yet.
export default function VerifyBanner() {
  const { user } = useAuth();
  const [hidden, setHidden] = useState(() => sessionStorage.getItem("bidzone_verify_hidden") === "1");
  const [state, setState] = useState("idle"); // idle | sending | sent | error
  const [message, setMessage] = useState("");

  if (!user || user.email_verified !== false || hidden) return null;

  async function resend() {
    setState("sending");
    try {
      const res = await api.post("/auth/resend-verification");
      setMessage(res.data.message);
      setState("sent");
    } catch (err) {
      setMessage(err.response?.data?.message || "Could not send the email.");
      setState("error");
    }
  }

  function hide() {
    sessionStorage.setItem("bidzone_verify_hidden", "1");
    setHidden(true);
  }

  return (
    <div className="px-3 pt-3 sm:px-5">
      <div className="glass mx-auto flex max-w-7xl animate-rise flex-wrap items-center gap-3 rounded-xl border-gold/25 px-4 py-2.5 text-sm">
        <Icon.Mail className="h-4 w-4 shrink-0 text-gold" />
        <span className="flex-1 text-mute">
          {state === "sent" || state === "error" ? message : <>Please confirm <span className="text-ivory">{user.email}</span> to get bid alerts and receipts.</>}
        </span>
        {state !== "sent" && (
          <button onClick={resend} disabled={state === "sending"} className="font-medium text-gold hover:text-gold-light">
            {state === "sending" ? "Sending…" : "Resend link"}
          </button>
        )}
        <button onClick={hide} className="text-mute hover:text-ivory" aria-label="Dismiss">
          <Icon.X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
