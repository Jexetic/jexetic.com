// Short links: jexetic.com/<name> redirects to the URL saved for <name>, case-insensitively
// (/Discord, /DISCORD and /discord are the same link). Links are made with the !link chat
// command (functions/api/chat-link.js) and live in HOST_KV under "link:<name>".
//
// Anything that isn't a saved link falls through to the normal static site, so the home page,
// favicon and avatar keep working. public/_routes.json skips this function for those files.

export async function onRequestGet({ params, env, next }) {
  const name = String(params.slug || "").toLowerCase();
  if (!env.HOST_KV || !/^[a-z0-9_-]{1,40}$/.test(name)) return next();

  const url = await env.HOST_KV.get("link:" + name, { cacheTtl: 60 });
  if (!url) return next();

  return new Response(null, {
    status: 302, // not 301: browsers cache 301s forever, so changing a link wouldn't take
    headers: { Location: url, "Cache-Control": "no-store" },
  });
}
