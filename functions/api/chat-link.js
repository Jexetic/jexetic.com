// Chat-command endpoint for !link: make short links at jexetic.com/<name>.
//
//   GET /api/chat-link?key=<CHAT_COMMAND_KEY>&q=<what was typed after !link>
//
//   q = "discord discord.gg/abc123"   -> jexetic.com/discord now goes to https://discord.gg/abc123
//                                        (replaces the old link if "discord" was already taken)
//   q = "discord"                     -> say where jexetic.com/discord goes
//   q = "delete discord"              -> remove it (also "remove" / "del")
//   q = "list"                        -> list the saved names
//   q = ""                            -> usage
//
// Names are case-insensitive (stored lowercase): letters, numbers, "-" and "_", up to 40 characters.
// A few names are reserved because the site already uses them. Links must be http or https;
// "https://" is added if you leave it off.
// Needs: KV binding HOST_KV, secret CHAT_COMMAND_KEY. Restrict the command to moderators in your bot.

const text = (body, status = 200) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

const NAME = /^[a-z0-9_-]{1,40}$/;
const RESERVED = new Set(["api", "index", "favicon", "avatar", "delete", "remove", "del", "list"]);
const MAX_URL = 500;
const BLOCKED = /^(?:javascript|data|vbscript|file|mailto|tel|blob|about):/i;
const PREFIX = "link:";
const USAGE = "Usage: !link <name> <url> to make jexetic.com/<name>, !link <name> to check one, !link delete <name>, or !link list";

function keyMatches(given, expected) {
  if (!expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

// Returns the cleaned link, or null if it isn't a usable http(s) link.
function normalizeUrl(raw) {
  let u = raw.trim();
  if (!u || /\s/.test(u) || u.length > MAX_URL || BLOCKED.test(u)) return null;
  if (!/^https?:\/\//i.test(u)) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) return null; // some other scheme, e.g. ftp://
    u = "https://" + u;
  }
  let url;
  try {
    url = new URL(u);
  } catch (e) {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || !url.hostname.includes(".")) return null;
  return url.href;
}

const cleanName = (s) => s.replace(/^\/+|\/+$/g, "").replace(/^(?:https?:\/\/)?(?:www\.)?jexetic\.com\//i, "").toLowerCase();

export async function onRequestGet({ request, env }) {
  if (!env.HOST_KV) return text("Links aren't set up (missing HOST_KV).", 500);

  const params = new URL(request.url).searchParams;
  if (!keyMatches(params.get("key") || "", env.CHAT_COMMAND_KEY)) {
    return text("Not authorized.", 401);
  }

  const parts = (params.get("q") || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return text(USAGE);
  const first = parts[0].toLowerCase();

  if (first === "list" && parts.length === 1) {
    const res = await env.HOST_KV.list({ prefix: PREFIX, limit: 1000 });
    const names = res.keys.map((k) => k.name.slice(PREFIX.length));
    if (names.length === 0) return text("No short links yet. " + USAGE);
    let out = names.length + " link" + (names.length === 1 ? "" : "s") + ": ";
    const shown = [];
    for (const n of names) {
      if ((out + shown.concat(n).join(", ")).length > 380) break;
      shown.push(n);
    }
    out += shown.join(", ");
    if (shown.length < names.length) out += ", and " + (names.length - shown.length) + " more";
    return text(out);
  }

  if ((first === "delete" || first === "remove" || first === "del") && parts.length === 2) {
    const name = cleanName(parts[1]);
    const old = NAME.test(name) ? await env.HOST_KV.get(PREFIX + name) : null;
    if (!old) return text("There's no link called " + parts[1] + ".");
    await env.HOST_KV.delete(PREFIX + name);
    return text("Deleted jexetic.com/" + name + " (it went to " + old + ").");
  }

  const name = cleanName(parts[0]);
  if (!NAME.test(name)) {
    return text("Link names can only use letters, numbers, - and _ (up to 40 characters).");
  }

  if (parts.length === 1) {
    const url = await env.HOST_KV.get(PREFIX + name);
    return text(url ? "jexetic.com/" + name + " goes to " + url : "There's no link called " + name + ". " + USAGE);
  }

  if (parts.length > 2) return text("Links can't have spaces in them. " + USAGE);
  if (RESERVED.has(name)) return text('"' + name + '" is reserved, pick another name.');

  const url = normalizeUrl(parts[1]);
  if (!url) return text("That link doesn't look valid, so nothing changed. Use something like example.com or https://example.com.");

  const old = await env.HOST_KV.get(PREFIX + name);
  await env.HOST_KV.put(PREFIX + name, url);
  return text(
    (old ? "Updated" : "Made") + " jexetic.com/" + name + " -> " + url + (old && old !== url ? " (it went to " + old + ")" : "")
  );
}
