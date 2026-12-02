// Chat-command endpoint for host mode. Built for chat bots that fetch a URL and
// post the reply (Fossabot's $(customapi ...), Nightbot's $(urlfetch ...)).
//
//   GET /api/chat-host?key=<CHAT_COMMAND_KEY>&q=<what the viewer typed after !host>
//
//   q = "somestreamer"            -> Twitch channel, host mode on
//   q = "kick somestreamer"       -> Kick channel, host mode on
//   q = "kick:somestreamer"       -> same
//   q = "kick.com/somestreamer"   -> same (twitch.tv/... links work too)
//   q = "off"                     -> host mode off (channel is remembered)
//   q = "on"                      -> back on with the saved channel
//   q = "" / "status"             -> report the current setting
//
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

function keyMatches(given, expected) {
  if (!expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function parseTarget(raw) {
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  let platform = null;
  let name = parts[0] || "";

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
  if (!env.HOST_KV) return text("Host mode isn't set up (missing HOST_KV).", 500);

  const params = new URL(request.url).searchParams;
  if (!keyMatches(params.get("key") || "", env.CHAT_COMMAND_KEY)) {
    return text("Not authorized.", 401);
  }

  const q = (params.get("q") || "").trim();
  const word = q.toLowerCase();
  const saved = (await env.HOST_KV.get("host", "json")) || {};
  const state = {
    platform: saved.platform === "kick" ? "kick" : "twitch",
    channel: saved.channel || null,
    enabled: !!saved.enabled,
  };
  const describe = () => state.channel + " on " + LABEL[state.platform];

  if (word === "" || word === "status") {
    if (state.enabled) return text("Hosting " + describe() + " while offline.");
    return text(state.channel ? "Host mode is off (last: " + describe() + ")." : "Host mode is off.");
  }

  if (word === "off" || word === "stop" || word === "clear") {
    state.enabled = false;
    await env.HOST_KV.put("host", JSON.stringify(state));
    return text("Host mode off.");
  }

  if (word === "on") {
    if (!state.channel) return text("No channel saved. Use: !host <channel> or !host kick <channel>");
    state.enabled = true;
    await env.HOST_KV.put("host", JSON.stringify(state));
    return text("Hosting " + describe() + " while offline.");
  }

  const target = parseTarget(q);
  if (!target) return text("That doesn't look like a valid channel name.");
  state.platform = target.platform;
  state.channel = target.channel;
  state.enabled = true;
  await env.HOST_KV.put("host", JSON.stringify(state));
  return text("Now hosting " + describe() + " while offline.");
}
