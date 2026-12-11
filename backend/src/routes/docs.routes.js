import { Router } from "express";
import { buildOpenApi } from "../docs/openapi.js";

const router = Router();

function apiBase(req) {
  if (process.env.PUBLIC_API_URL) return process.env.PUBLIC_API_URL.replace(/\/$/, "");
  return `${req.protocol}://${req.get("host")}/api`;
}

router.get("/openapi.json", (req, res) => {
  res.json(buildOpenApi(apiBase(req)));
});

// Swagger UI, loaded from a CDN so the API ships no extra dependency.
router.get("/docs", (req, res) => {
  res.type("html").send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>BidZone API Docs</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui.css" />
  <style>body{margin:0} .topbar{display:none}</style>
</head>
<body>
  <div id="swagger"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui-bundle.js" crossorigin></script>
  <script>
    window.ui = SwaggerUIBundle({
      url: "openapi.json",
      dom_id: "#swagger",
      persistAuthorization: true,
      tryItOutEnabled: true,
      docExpansion: "none",
    });
  </script>
</body>
</html>`);
});

export default router;
