// Chat-command endpoint for !host. Built for chat bots that fetch a URL and post the reply
// (Fossabot's $(customapi ...), Nightbot's $(urlfetch ...)).
//
//   GET /api/chat-host?key=<CHAT_COMMAND_KEY>&q=<what the viewer typed after !host>
//
//   q = "somestreamer"            -> host a Twitch channel
//   q = "kick somestreamer"       -> host a Kick channel (also "kick:name" or a kick.com link)
//   q = "youtube dQw4w9WgXcQ"     -> host a YouTube stream (also "yt <id>", "youtube:<id>", or a youtube.com / youtu.be link)
//   q = "off"                     -> clear the host AND the pill
//   q = "" / "status"             -> report the current host and pill
//
// Setting a Twitch or Kick host also sets the pill to "Jexetic is hosting <name> on Twitch" (or Kick),
// and the pill links to that channel's page. A YouTube host sets no pill (the site can't tell what the
// stream is) and clears any old one; use !pill to set one, e.g. !pill Watch live | youtube.com/watch?v=...
// Anything typed after the channel is ignored.
//
// The host only shows while you're offline: your own live stream always takes over the page.
// Needs: KV binding HOST_KV, secret CHAT_COMMAND_KEY. Optional: DISPLAY_NAME (default "Jexetic").
// Restrict the command to moderators in your bot; the key keeps the URL private.

const text = (body, status = 200) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

const LABEL = { twitch: "Twitch", kick: "Kick" };
const PAGE = { twitch: "https://twitch.tv/", kick: "https://kick.com/" };
const NAME_RULES = {
  twitch: /^[a-z0-9_]{3,25}$/,
  kick: /^[a-z0-9_-]{3,25}$/,
};
const YT_ID = /^[A-Za-z0-9_-]{11}$/;

function keyMatches(given, expected) {
  if (!expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function youtubeId(s) {
  const m = s.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|live\/|embed\/|shorts\/|v\/))([A-Za-z0-9_-]{11})/i);
  if (m) return m[1];
  return YT_ID.test(s) ? s : null; // video IDs are case-sensitive, never lowercase them
}

// Returns { platform, channel } or null.
function parseTarget(raw) {
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] || "";

  // YouTube needs a prefix or a link, since an 11-character ID could also be a Twitch name.
  let yt = null;
  const ytPrefixed = first.match(/^(?:youtube|yt):(.+)$/i);
  if (ytPrefixed) yt = ytPrefixed[1];
  else if (/^(youtube|yt)$/i.test(first) && parts[1]) yt = parts[1];
  else if (/(youtu\.be\/|youtube\.com\/)/i.test(first)) yt = first;
  if (yt !== null) {
    const id = youtubeId(yt);
    return id ? { platform: "youtube", channel: id } : null;
  }

  let platform = null;
  let name = first;
  const prefixed = name.match(/^(kick|twitch):(.+)$/i);
  if (prefixed) {
    platform = prefixed[1].toLowerCase();
    name = prefixed[2];
  } else if (/^(kick|twitch)$/i.test(name) && parts[1]) {
    platform = name.toLowerCase();
    name = parts[1];
  }

  const url = name.match(/(kick\.com|twitch\.tv)\/([A-Za-z0-9_-]+)/i);
  if (url) {
    platform = url[1].toLowerCase().startsWith("kick") ? "kick" : "twitch";
    name = url[2];
  }

  name = name.replace(/^@/, "").toLowerCase();
  platform = platform || "twitch";
  return NAME_RULES[platform].test(name) ? { platform, channel: name } : null;
}

export async function onRequestGet({ request, env }) {
  if (!env.HOST_KV) return text("Host isn't set up (missing HOST_KV).", 500);

  const params = new URL(request.url).searchParams;
  if (!keyMatches(params.get("key") || "", env.CHAT_COMMAND_KEY)) {
    return text("Not authorized.", 401);
  }

  const q = (params.get("q") || "").trim();
  const word = q.toLowerCase();
  const who = env.DISPLAY_NAME || "Jexetic";

  if (word === "" || word === "status") {
    const h = await env.HOST_KV.get("host", "json");
    const p = await env.HOST_KV.get("pill", "json");
    const hosting = h && h.channel && h.enabled !== false;
    const hostText = hosting
      ? "Host: " + (h.platform === "youtube" ? "a YouTube stream (" + h.channel + ")" : h.channel + " on " + (LABEL[h.platform] || "Twitch"))
      : "No host set";
    const pillText = p && p.text ? 'Pill: "' + p.text + '"' + (p.url ? " (links to " + p.url + ")" : "") : "No pill set";
    return text(hostText + ". " + pillText + ".");
  }

  if (word === "off" || word === "stop" || word === "clear") {
    await env.HOST_KV.delete("host");
    await env.HOST_KV.delete("pill");
    return text("Host and pill cleared.");
  }

  const target = parseTarget(q);
  if (!target) return text("That doesn't look like a valid channel name or YouTube video ID.");

  await env.HOST_KV.put("host", JSON.stringify({ platform: target.platform, channel: target.channel }));

  if (target.platform === "youtube") {
    await env.HOST_KV.delete("pill");
    return text("Now hosting a YouTube stream (" + target.channel + ") with no pill. Set one with !pill <text>. Shows when you're offline.");
  }

  const pill = who + " is hosting " + target.channel + " on " + LABEL[target.platform];
  const url = PAGE[target.platform] + target.channel;
  await env.HOST_KV.put("pill", JSON.stringify({ text: pill, url }));
  return text("Now hosting " + target.channel + " on " + LABEL[target.platform] + '. Pill: "' + pill + '" (links to ' + url + "). Shows when you're offline.");
}
