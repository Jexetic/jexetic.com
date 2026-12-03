// Chat-command endpoint for host mode. Built for chat bots that fetch a URL and
// post the reply (Fossabot's $(customapi ...), Nightbot's $(urlfetch ...)).
//
//   GET /api/chat-host?key=<CHAT_COMMAND_KEY>&q=<what the viewer typed after !host>
//
//   q = "somestreamer"                 -> Twitch channel, host mode on
//   q = "kick somestreamer"            -> Kick channel (also "kick:name" or a kick.com link)
//   q = "youtube dQw4w9WgXcQ"          -> YouTube video or stream as the host
//                                         (also "yt <id>", "youtube:<id>", or any youtube.com / youtu.be link)
//   q = "youtube dQw4w9WgXcQ Some Streamer"  -> same, and "Some Streamer" is the channel name the pill shows
//                                         ("Offline, hosting Some Streamer on YouTube", linked to the stream).
//                                         Text after a Twitch or Kick channel is ignored. Max 60 chars.
//   q = "off"                          -> host mode off (the target is remembered)
//   q = "on"                           -> back on with the saved target
//   q = "" / "status"                  -> report the current setting
//
// For the lowest-priority fallback video, use /api/chat-featured instead.
// Needs: KV binding HOST_KV, secret CHAT_COMMAND_KEY.
// Restrict the command to moderators in your bot; the key keeps the URL private.

const text = (body, status = 200) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

const LABEL = { twitch: "Twitch", kick: "Kick" };
const NAME_RULES = {
  twitch: /^[a-z0-9_]{3,25}$/,
  kick: /^[a-z0-9_-]{3,25}$/,
};
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const MAX_NAME = 60;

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

function cleanName(words) {
  return words.join(" ").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
}

// Returns { platform, channel, name } or null. For YouTube, the words after the ID are the channel name.
function parseTarget(raw) {
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] || "";

  // YouTube needs a prefix or a link, since an 11-character ID could also be a Twitch name.
  let yt = null;
  let used = 1;
  const ytPrefixed = first.match(/^(?:youtube|yt):(.+)$/i);
  if (ytPrefixed) yt = ytPrefixed[1];
  else if (/^(youtube|yt)$/i.test(first) && parts[1]) {
    yt = parts[1];
    used = 2;
  } else if (/(youtu\.be\/|youtube\.com\/)/i.test(first)) yt = first;
  if (yt !== null) {
    const id = youtubeId(yt);
    return id ? { platform: "youtube", channel: id, name: cleanName(parts.slice(used)) } : null;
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
  return NAME_RULES[platform].test(name) ? { platform, channel: name, name: "" } : null;
}

export async function onRequestGet({ request, env }) {
  if (!env.HOST_KV) return text("Host mode isn't set up (missing HOST_KV).", 500);

  const params = new URL(request.url).searchParams;
  if (!keyMatches(params.get("key") || "", env.CHAT_COMMAND_KEY)) {
    return text("Not authorized.", 401);
  }

  const q = (params.get("q") || "").trim();
  const word = q.toLowerCase();
  const saved = (await env.HOST_KV.get("host", "json")) || {};
  const state = {
    platform: ["kick", "youtube"].includes(saved.platform) ? saved.platform : "twitch",
    channel: saved.channel || null,
    enabled: !!saved.enabled,
    name: typeof saved.name === "string" ? saved.name : "",
  };
  const yt = () => state.platform === "youtube";
  const describe = () => {
    if (!yt()) return state.channel + " on " + LABEL[state.platform];
    return state.name ? state.name + " on YouTube" : "YouTube stream " + state.channel;
  };
  const active = () => "Hosting " + describe() + " while offline.";
  const save = () => env.HOST_KV.put("host", JSON.stringify(state));

  if (word === "" || word === "status") {
    if (state.enabled) return text(active());
    return text(state.channel ? "Host mode is off (last: " + describe() + ")." : "Host mode is off.");
  }

  if (word === "off" || word === "stop" || word === "clear") {
    state.enabled = false;
    await save();
    return text("Host mode off.");
  }

  if (word === "on") {
    if (!state.channel) return text("Nothing saved. Use: !host <channel>, !host kick <channel> or !host youtube <id>");
    state.enabled = true;
    await save();
    return text(active());
  }

  const target = parseTarget(q);
  if (!target) return text("That doesn't look like a valid channel name or YouTube video ID.");
  state.platform = target.platform;
  state.channel = target.channel;
  state.name = target.name; // a new host replaces the old name ("" = pill says "a stream")
  state.enabled = true;
  await save();
  return text("Now hosting " + describe() + " while offline.");
}
