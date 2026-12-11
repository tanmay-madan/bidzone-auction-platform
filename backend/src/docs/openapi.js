// OpenAPI 3 description of the BidZone API, served at /api/openapi.json
// and rendered with Swagger UI at /api/docs.

const json = (schema) => ({ "application/json": { schema } });
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const ok = (description, schema) => ({ description, ...(schema ? { content: json(schema) } : {}) });
const err = (description) => ({ description, content: json(ref("Error")) });
const auth = [{ bearerAuth: [] }];
const idParam = { name: "id", in: "path", required: true, schema: { type: "integer", minimum: 1 } };
const body = (schema, required = true) => ({ required, content: json(schema) });

const obj = (properties, required = []) => ({ type: "object", properties, ...(required.length ? { required } : {}) });
const str = (extra = {}) => ({ type: "string", ...extra });
const num = (extra = {}) => ({ type: "number", ...extra });
const int = (extra = {}) => ({ type: "integer", ...extra });
const bool = { type: "boolean" };
const date = { type: "string", format: "date-time" };

const CATEGORIES = ["electronics", "fashion", "collectibles", "art", "home", "vehicles", "sports", "books", "other"];

export function buildOpenApi(serverUrl) {
  return {
    openapi: "3.0.3",
    info: {
      title: "BidZone API",
      version: "2.0.0",
      description:
        "Real-time auction platform. Every bid runs inside a PostgreSQL transaction that locks the auction row " +
        "(SELECT ... FOR UPDATE), so concurrent bids are serialised and each one lands exactly once.\n\n" +
        "**Try it:** call `POST /auth/login` with `demo@bidzone.local` / `password123`, copy the `token`, " +
        "click **Authorize** and paste it.",
    },
    servers: [{ url: serverUrl }],
    tags: [
      { name: "Auth" },
      { name: "Auctions" },
      { name: "Bidding" },
      { name: "Watchlist" },
      { name: "Payments" },
      { name: "Reviews & profiles" },
      { name: "Notifications & live" },
      { name: "Photos" },
      { name: "Admin" },
      { name: "System" },
    ],
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
      schemas: {
        Error: obj({ error: str({ example: "VALIDATION_ERROR" }), message: str(), field: str() }),
        User: obj({
          id: int(),
          name: str(),
          email: str({ format: "email" }),
          role: str({ enum: ["user", "admin"] }),
          email_verified: bool,
        }),
        AuthResult: obj({ user: ref("User"), token: str({ description: "JWT, valid for 7 days" }) }),
        Auction: obj({
          id: int(),
          title: str(),
          description: str(),
          image_url: str({ nullable: true }),
          gallery: { type: "array", items: str() },
          category: str({ enum: CATEGORIES }),
          starting_price: num(),
          current_highest_bid: num(),
          current_highest_bidder_id: int({ nullable: true }),
          min_increment: num(),
          starts_at: date,
          ends_at: date,
          status: str({ enum: ["UPCOMING", "ACTIVE", "CLOSED", "REMOVED"] }),
          seller_id: int(),
          seller_name: str(),
          seller_verified: bool,
          seller_rating: num({ nullable: true }),
          seller_review_count: int(),
          bid_count: int(),
          watch_count: int(),
        }),
        AuctionInput: obj(
          {
            title: str({ maxLength: 200 }),
            description: str({ maxLength: 5000 }),
            image_url: str({ description: "Cover photo (http/https). Upload with POST /images." }),
            gallery: { type: "array", maxItems: 4, items: str(), description: "Up to 4 extra photo links" },
            category: str({ enum: CATEGORIES, default: "other" }),
            starting_price: num({ minimum: 0 }),
            min_increment: num({ exclusiveMinimum: true, minimum: 0 }),
            starts_at: date,
            ends_at: date,
          },
          ["title", "starting_price", "min_increment", "starts_at", "ends_at"]
        ),
        BidResult: obj({
          success: bool,
          message: str(),
          bid: obj({ id: int(), auction_id: int(), amount: num() }),
          auction: obj({
            current_highest_bid: num(),
            current_highest_bidder_id: int(),
            ends_at: date,
            anti_sniping_extended: bool,
          }),
          outbid_by_auto_bid: { ...bool, description: "true when another bidder's auto-bid answered and is now leading" },
        }),
        Notification: obj({
          id: int(),
          type: str(),
          title: str(),
          body: str(),
          auction_id: int({ nullable: true }),
          is_read: bool,
          created_at: date,
        }),
      },
    },
    paths: {
      "/health": { get: { tags: ["System"], summary: "API and database health", responses: { 200: ok("Healthy") } } },
      "/categories": {
        get: { tags: ["Auctions"], summary: "List auction categories", responses: { 200: ok("Categories") } },
      },

      "/auth/register": {
        post: {
          tags: ["Auth"],
          summary: "Create an account (sends a confirmation email)",
          requestBody: body(obj({ name: str(), email: str({ format: "email" }), password: str({ minLength: 6 }) }, ["name", "email", "password"])),
          responses: { 201: ok("Account created", ref("AuthResult")), 400: err("Invalid input"), 409: err("Email taken"), 429: err("Rate limited") },
        },
      },
      "/auth/login": {
        post: {
          tags: ["Auth"],
          summary: "Log in",
          requestBody: body(obj({ email: str({ example: "demo@bidzone.local" }), password: str({ example: "password123" }) }, ["email", "password"])),
          responses: { 200: ok("Logged in", ref("AuthResult")), 401: err("Wrong email or password"), 403: err("Account suspended"), 429: err("Too many attempts") },
        },
      },
      "/auth/me": { get: { tags: ["Auth"], summary: "Current user", security: auth, responses: { 200: ok("User"), 401: err("Not logged in") } } },
      "/auth/verify-email": {
        post: {
          tags: ["Auth"],
          summary: "Confirm an email address with the emailed token",
          requestBody: body(obj({ token: str() }, ["token"])),
          responses: { 200: ok("Confirmed"), 400: err("Invalid or expired link") },
        },
      },
      "/auth/resend-verification": {
        post: { tags: ["Auth"], summary: "Send a new confirmation email", security: auth, responses: { 200: ok("Sent"), 429: err("Rate limited") } },
      },
      "/auth/forgot-password": {
        post: {
          tags: ["Auth"],
          summary: "Email a password reset link (same answer whether or not the account exists)",
          requestBody: body(obj({ email: str({ format: "email" }) }, ["email"])),
          responses: { 200: ok("Request accepted"), 429: err("Rate limited") },
        },
      },
      "/auth/reset-password": {
        post: {
          tags: ["Auth"],
          summary: "Set a new password with the emailed token (signs out all sessions)",
          requestBody: body(obj({ token: str(), password: str({ minLength: 6 }) }, ["token", "password"])),
          responses: { 200: ok("Password updated"), 400: err("Invalid token or password") },
        },
      },
      "/profile": {
        get: { tags: ["Auth"], summary: "My profile and stats", security: auth, responses: { 200: ok("Profile") } },
        patch: { tags: ["Auth"], summary: "Update my profile", security: auth, responses: { 200: ok("Updated"), 400: err("Invalid input"), 409: err("Email taken") } },
      },
      "/profile/password": {
        put: { tags: ["Auth"], summary: "Change password (returns a new token, other sessions end)", security: auth, responses: { 200: ok("Changed"), 400: err("Wrong current password") } },
      },

      "/auctions": {
        get: {
          tags: ["Auctions"],
          summary: "Browse auctions",
          parameters: [
            { name: "search", in: "query", schema: str() },
            { name: "status", in: "query", schema: str({ enum: ["ACTIVE", "UPCOMING", "CLOSED"] }) },
            { name: "category", in: "query", schema: str({ enum: CATEGORIES }) },
            { name: "sort", in: "query", schema: str({ enum: ["ending", "newest", "price_high", "price_low", "popular"] }) },
          ],
          responses: { 200: ok("Auctions", obj({ auctions: { type: "array", items: ref("Auction") } })) },
        },
        post: {
          tags: ["Auctions"],
          summary: "List an item",
          security: auth,
          requestBody: body(ref("AuctionInput")),
          responses: { 201: ok("Created", obj({ id: int() })), 400: err("Invalid input"), 401: err("Not logged in") },
        },
      },
      "/auctions/{id}": {
        parameters: [idParam],
        get: { tags: ["Auctions"], summary: "Auction details", responses: { 200: ok("Auction", obj({ auction: ref("Auction") })), 404: err("Not found") } },
        put: {
          tags: ["Auctions"],
          summary: "Edit (seller only, before the first bid)",
          security: auth,
          requestBody: body(ref("AuctionInput")),
          responses: { 200: ok("Updated"), 403: err("Not the seller"), 409: err("Already has bids") },
        },
        delete: { tags: ["Auctions"], summary: "Delete (seller only, before the first bid)", security: auth, responses: { 200: ok("Deleted"), 403: err("Not the seller"), 409: err("Already has bids") } },
      },
      "/my-auctions": { get: { tags: ["Auctions"], summary: "Auctions I'm selling", security: auth, responses: { 200: ok("Auctions") } } },
      "/activity": { get: { tags: ["Auctions"], summary: "Latest accepted bids across the platform", responses: { 200: ok("Activity") } } },

      "/auctions/{id}/bids": {
        parameters: [idParam],
        get: { tags: ["Bidding"], summary: "Bid history (highest first)", responses: { 200: ok("Bids") } },
        post: {
          tags: ["Bidding"],
          summary: "Place a bid (row-locked, idempotent)",
          security: auth,
          parameters: [{ name: "Idempotency-Key", in: "header", schema: str({ maxLength: 100 }), description: "Retries with the same key return the original result" }],
          requestBody: body(obj({ amount: num({ example: 530000 }) }, ["amount"])),
          responses: {
            201: ok("Bid accepted", ref("BidResult")),
            400: err("Invalid amount"),
            403: err("Seller cannot bid"),
            409: err("BID_TOO_LOW, AUCTION_CLOSED or AUCTION_NOT_STARTED"),
            429: err("Bidding too fast"),
          },
        },
      },
      "/auctions/{id}/auto-bid": {
        parameters: [idParam],
        put: {
          tags: ["Bidding"],
          summary: "Set or change my auto-bid maximum (proxy bidding)",
          description: "The system bids for you one increment at a time, up to max_amount, inside the same row-locked transaction as manual bids.",
          security: auth,
          requestBody: body(obj({ max_amount: num({ example: 600000 }) }, ["max_amount"])),
          responses: { 200: ok("Saved; includes whether you are leading"), 409: err("Limit too low or auction closed") },
        },
        delete: { tags: ["Bidding"], summary: "Turn off my auto-bid", security: auth, responses: { 200: ok("Turned off") } },
      },
      "/auctions/{id}/price-history": {
        parameters: [idParam],
        get: { tags: ["Bidding"], summary: "Accepted bids in time order (for the price chart)", responses: { 200: ok("Points") } },
      },
      "/auctions/{id}/me": {
        parameters: [idParam],
        get: { tags: ["Bidding"], summary: "My state on an auction: watching, auto-bid, payment, review", security: auth, responses: { 200: ok("State") } },
      },
      "/my-bids": { get: { tags: ["Bidding"], summary: "Auctions I've bid on", security: auth, responses: { 200: ok("Bids") } } },

      "/auctions/{id}/watch": {
        parameters: [idParam],
        post: { tags: ["Watchlist"], summary: "Watch an auction", security: auth, responses: { 200: ok("Watching") } },
        delete: { tags: ["Watchlist"], summary: "Stop watching", security: auth, responses: { 200: ok("Not watching") } },
      },
      "/watchlist": { get: { tags: ["Watchlist"], summary: "My watchlist", security: auth, responses: { 200: ok("Auctions") } } },

      "/payments/config": { get: { tags: ["Payments"], summary: "Payment mode (razorpay or demo)", responses: { 200: ok("Config") } } },
      "/payments/mine": { get: { tags: ["Payments"], summary: "My purchases and sales", security: auth, responses: { 200: ok("Payments") } } },
      "/auctions/{id}/payment/order": {
        parameters: [idParam],
        post: { tags: ["Payments"], summary: "Start paying for a won auction", security: auth, responses: { 200: ok("Order"), 403: err("Not the winner"), 409: err("Not closed yet or already paid") } },
      },
      "/auctions/{id}/payment/verify": {
        parameters: [idParam],
        post: {
          tags: ["Payments"],
          summary: "Confirm the payment (Razorpay signature checked on the server)",
          security: auth,
          requestBody: body(obj({ razorpay_order_id: str(), razorpay_payment_id: str(), razorpay_signature: str() }), false),
          responses: { 200: ok("Paid"), 400: err("Signature invalid") },
        },
      },

      "/auctions/{id}/review": {
        parameters: [idParam],
        post: {
          tags: ["Reviews & profiles"],
          summary: "Review the seller (winner only, after paying)",
          security: auth,
          requestBody: body(obj({ rating: int({ minimum: 1, maximum: 5 }), comment: str({ maxLength: 1000 }) }, ["rating"])),
          responses: { 201: ok("Saved"), 403: err("Not allowed"), 409: err("Already reviewed") },
        },
      },
      "/users/{id}": {
        parameters: [idParam],
        get: { tags: ["Reviews & profiles"], summary: "Public seller profile with rating, reviews and listings", responses: { 200: ok("Profile"), 404: err("Not found") } },
      },

      "/notifications": {
        get: { tags: ["Notifications & live"], summary: "My notifications", security: auth, responses: { 200: ok("Notifications", obj({ notifications: { type: "array", items: ref("Notification") } })) } },
      },
      "/notifications/read-all": { post: { tags: ["Notifications & live"], summary: "Mark all as read", security: auth, responses: { 200: ok("Done") } } },
      "/stream": {
        get: {
          tags: ["Notifications & live"],
          summary: "Server-Sent Events stream of bids, closings and (with ?token=) private notifications",
          parameters: [{ name: "token", in: "query", schema: str() }],
          responses: { 200: ok("text/event-stream") },
        },
      },

      "/images": {
        post: {
          tags: ["Photos"],
          summary: "Upload a photo (raw JPEG, PNG or WebP bytes, max 3 MB)",
          security: auth,
          requestBody: { required: true, content: { "image/jpeg": { schema: str({ format: "binary" }) }, "image/png": { schema: str({ format: "binary" }) }, "image/webp": { schema: str({ format: "binary" }) } } },
          responses: { 201: ok("Uploaded"), 400: err("Not an image"), 413: err("Too large") },
        },
      },
      "/images/{id}": { parameters: [idParam], get: { tags: ["Photos"], summary: "Get a photo", responses: { 200: ok("Image bytes"), 404: err("Not found") } } },

      "/admin/stats": { get: { tags: ["Admin"], summary: "Platform statistics", security: auth, responses: { 200: ok("Stats"), 403: err("Not an admin") } } },
      "/admin/users": {
        get: { tags: ["Admin"], summary: "List users", security: auth, parameters: [{ name: "search", in: "query", schema: str() }], responses: { 200: ok("Users"), 403: err("Not an admin") } },
      },
      "/admin/users/{id}/ban": {
        parameters: [idParam],
        post: { tags: ["Admin"], summary: "Suspend or restore an account", security: auth, requestBody: body(obj({ banned: bool }, ["banned"])), responses: { 200: ok("Updated"), 403: err("Not allowed") } },
      },
      "/admin/auctions": { get: { tags: ["Admin"], summary: "List all auctions", security: auth, responses: { 200: ok("Auctions"), 403: err("Not an admin") } } },
      "/admin/auctions/relist-unsold": {
        post: { tags: ["Admin"], summary: "Reopen ended auctions that got no bids, with new dates", security: auth, responses: { 200: ok("Relisted"), 403: err("Not an admin") } },
      },
      "/admin/auctions/{id}/remove": {
        parameters: [idParam],
        post: { tags: ["Admin"], summary: "Take a listing down", security: auth, requestBody: body(obj({ reason: str({ minLength: 3, maxLength: 300 }) }, ["reason"])), responses: { 200: ok("Removed"), 409: err("Already removed or paid") } },
      },
    },
  };
}
