// Chat-command endpoint for host mode. Built for chat bots that fetch a URL and
// post the reply (Nightbot's $(urlfetch ...) and similar).
//
//   GET /api/chat-host?key=<CHAT_COMMAND_KEY>&q=<what the viewer typed after !host>
//
//   q = "somestreamer"  -> set channel and turn host mode on
//   q = "off"           -> turn host mode off (channel is remembered)
//   q = "on"            -> turn it back on with the saved channel
//   q = "" / "status"   -> report the current setting
//
// Needs: KV binding HOST_KV, secret CHAT_COMMAND_KEY.
// Restrict the command to moderators in your bot; the key keeps the URL private.

const text = (body, status = 200) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

function keyMatches(given, expected) {
  if (!expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function parseChannel(raw) {
  let s = raw.trim().split(/\s+/)[0] || "";
  const url = s.match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
  if (url) s = url[1];
  s = s.replace(/^@/, "").toLowerCase();
  return /^[a-z0-9_]{3,25}$/.test(s) ? s : null;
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
  const state = { channel: saved.channel || null, enabled: !!saved.enabled };

  if (word === "" || word === "status") {
    if (state.enabled) return text("Hosting " + state.channel + " while offline.");
    return text(state.channel ? "Host mode is off (last: " + state.channel + ")." : "Host mode is off.");
  }

  if (word === "off" || word === "stop" || word === "clear") {
    state.enabled = false;
    await env.HOST_KV.put("host", JSON.stringify(state));
    return text("Host mode off.");
  }

  if (word === "on") {
    if (!state.channel) return text("No channel saved. Use: !host <channel>");
    state.enabled = true;
    await env.HOST_KV.put("host", JSON.stringify(state));
    return text("Hosting " + state.channel + " while offline.");
  }

  const channel = parseChannel(q);
  if (!channel) return text("That doesn't look like a Twitch channel name.");
  state.channel = channel;
  state.enabled = true;
  await env.HOST_KV.put("host", JSON.stringify(state));
  return text("Now hosting " + channel + " while offline.");
}
