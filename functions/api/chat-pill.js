// Chat-command endpoint for !pill: the text in the pill above the embed (or on its own, with no embed),
// and optionally a link that the whole pill opens.
//
//   GET /api/chat-pill?key=<CHAT_COMMAND_KEY>&q=<what the viewer typed after !pill>
//
//   q = "Back in 10 minutes"                  -> text only, no link (a URL in the text stays plain text)
//   q = "Back in 10 minutes | example.com"    -> text, plus a link (everything after the first "|" is the link)
//   q = "Watch the replay | youtu.be/abc"     -> "https://" is added if you leave it off
//   q = "| https://example.com/page"          -> link only; the pill text becomes "example.com/page"
//   q = "off"                                 -> clear the pill and its link (also "clear" / "none")
//   q = "" / "status"                         -> show the current pill
//
// Links must be http or https, with no spaces and a dot in the address. Anything else is rejected
// and the current pill is left unchanged. Text is capped at 120 characters.
// A new !pill replaces both the text and the link. !host also sets the pill (and links it to the hosted channel).
//
// The saved pill only shows while you're offline; while you're live the page shows "Jexetic is live on Twitch!".
// Needs: KV binding HOST_KV, secret CHAT_COMMAND_KEY. Restrict the command to moderators in your bot.

const text = (body, status = 200) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

const MAX_PILL = 120;
const MAX_URL = 300;
const BLOCKED = /^(?:javascript|data|vbscript|file|mailto|tel|blob|about):/i;

function keyMatches(given, expected) {
  if (!expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

const clean = (s) => s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

// Returns { href, label } for a usable link, or null.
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
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
  return { href: url.href, label: url.hostname.replace(/^www\./, "") + path };
}

export async function onRequestGet({ request, env }) {
  if (!env.HOST_KV) return text("Pill isn't set up (missing HOST_KV).", 500);

  const params = new URL(request.url).searchParams;
  if (!keyMatches(params.get("key") || "", env.CHAT_COMMAND_KEY)) {
    return text("Not authorized.", 401);
  }

  const q = clean(params.get("q") || "");
  const word = q.toLowerCase();

  if (word === "" || word === "status") {
    const p = await env.HOST_KV.get("pill", "json");
    if (!p || !p.text) return text("No pill set.");
    return text('Pill: "' + p.text + '"' + (p.url ? " (links to " + p.url + ")" : " (no link)"));
  }

  if (word === "off" || word === "clear" || word === "none") {
    await env.HOST_KV.delete("pill");
    return text("Pill cleared.");
  }

  // "text | link": the first "|" splits them, so the text is kept exactly as typed.
  const bar = q.indexOf("|");
  let pillText = bar === -1 ? q : clean(q.slice(0, bar));
  const rawLink = bar === -1 ? "" : q.slice(bar + 1).trim();

  let link = null;
  if (rawLink) {
    link = normalizeUrl(rawLink);
    if (!link) {
      return text("That link doesn't look valid, so nothing changed. Use something like example.com or https://example.com (no spaces).");
    }
  }
  if (!pillText && link) pillText = link.label;
  if (!pillText) return text("Usage: !pill <text> [| <link>], or !pill off");

  const cut = pillText.length > MAX_PILL;
  pillText = pillText.slice(0, MAX_PILL).trim();
  const record = link ? { text: pillText, url: link.href } : { text: pillText };
  await env.HOST_KV.put("pill", JSON.stringify(record));
  return text(
    'Pill set: "' + pillText + '"' + (cut ? " (shortened to " + MAX_PILL + " characters)" : "") +
      (link ? " (links to " + link.href + ")" : " (no link)") + ". Shows when you're offline."
  );
}
