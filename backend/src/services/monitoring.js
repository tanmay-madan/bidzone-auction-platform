import config from "../config.js";

// Optional error monitoring with Sentry. Nothing is loaded unless
// SENTRY_DSN is set, so the free deployment stays light.
let sentry = null;

export async function initMonitoring() {
  if (!config.sentryDsn) return;
  try {
    sentry = await import("@sentry/node");
    sentry.init({
      dsn: config.sentryDsn,
      environment: config.isProd ? "production" : "development",
      tracesSampleRate: 0,
      sendDefaultPii: false,
    });
    process.on("unhandledRejection", (reason) => sentry.captureException(reason));
    console.log("Error monitoring enabled (Sentry)");
  } catch (err) {
    console.error("Could not start Sentry:", err.message);
  }
}

export function captureError(err, req) {
  if (!sentry) return;
  sentry.withScope((scope) => {
    if (req) {
      scope.setTag("route", `${req.method} ${req.route?.path || req.path}`);
      if (req.user?.id) scope.setUser({ id: String(req.user.id) });
    }
    sentry.captureException(err);
  });
}
