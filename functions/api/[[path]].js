// Catch-all for /api/ paths that don't exist. Without it, Cloudflare Pages falls back to
// index.html, so a chat bot calling an old or mistyped endpoint would paste page HTML into chat.
// The real endpoints (live, host, chat-host, chat-pill, chat-link, discord) are more specific routes and always win.
//
// Replies in plain text (like the chat endpoints) with status 404, for any method.

const RETIRED = {
  "chat-backup": "!autohost was retired.",
  "chat-featured": "!featured was retired.",
  backup: "The backup list was retired.",
  featured: "The featured video was retired.",
};

export function onRequest({ params }) {
  const parts = Array.isArray(params.path) ? params.path : [];
  const name = (parts[0] || "").toLowerCase();
  const body = (parts.length === 1 && RETIRED[name]) || "Unknown API endpoint.";
  return new Response(body, {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
