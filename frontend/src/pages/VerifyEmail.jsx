import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import api from "../services/api";
import { useAuth } from "../context/AuthContext";
import { Icon } from "../components/ui";

export default function VerifyEmail() {
  const [params] = useSearchParams();
  const { isAuthed, updateUser } = useAuth();
  const [state, setState] = useState({ status: "working", message: "Confirming your email…" });
  const started = useRef(false);

  useEffect(() => {
    // Run once, even under React's development double-render.
    if (started.current) return;
    started.current = true;
    api
      .post("/auth/verify-email", { token: params.get("token") || "" })
      .then((res) => {
        setState({ status: "done", message: res.data.message });
        if (isAuthed) updateUser({ email_verified: true });
      })
      .catch((err) => setState({ status: "error", message: err.response?.data?.message || "This link is invalid or has expired." }));
  }, [params, isAuthed, updateUser]);

  const ok = state.status === "done";
  return (
    <div className="container-x flex min-h-[60vh] items-center justify-center py-16">
      <div className="glass-strong w-full max-w-md rounded-2xl p-8 text-center">
        <span
          className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full border ${
            ok ? "border-win/30 bg-win/10 text-win" : state.status === "error" ? "border-live/30 bg-live/10 text-live" : "border-gold/30 bg-gold/10 text-gold"
          }`}
        >
          {state.status === "working" ? (
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-current border-t-transparent" />
          ) : ok ? (
            <Icon.Verified className="h-8 w-8" />
          ) : (
            <Icon.Alert className="h-7 w-7" />
          )}
        </span>
        <h1 className="mt-5 font-display text-4xl text-ivory">{ok ? "You're verified" : state.status === "error" ? "Link not valid" : "One moment"}</h1>
        <p className="mt-2 text-mute">{state.message}</p>
        <Link to={ok ? "/browse" : isAuthed ? "/profile" : "/login"} className="btn-gold mt-8 w-full">
          {ok ? "Start exploring" : isAuthed ? "Go to your profile" : "Log in"}
        </Link>
      </div>
    </div>
  );
}
