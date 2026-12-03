// Chat-command endpoint for the featured video (YouTube, lowest priority). Same bot setup as chat-host.
//
//   GET /api/chat-featured?key=<CHAT_COMMAND_KEY>&q=<what the viewer typed after !featured>
//
//   q = "dQw4w9WgXcQ"        -> set the video and turn it on (a youtube.com / youtu.be link works too)
//   q = "off"                -> turn it off (the video is remembered)
//   q = "on"                 -> turn it back on
//   q = "" / "status"        -> report the current setting
//
// Needs: KV binding HOST_KV (key "featured"), secret CHAT_COMMAND_KEY.
// Restrict the command to moderators in your bot.

const text = (body, status = 200) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

function keyMatches(given, expected) {
  if (!expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function videoId(raw) {
  const first = raw.trim().split(/\s+/)[0] || "";
  const m = first.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|live\/|embed\/|shorts\/|v\/))([A-Za-z0-9_-]{11})/i);
  const id = m ? m[1] : first;
  return YT_ID.test(id) ? id : null; // never lowercase, IDs are case-sensitive
}

export async function onRequestGet({ request, env }) {
  if (!env.HOST_KV) return text("Featured video isn't set up (missing HOST_KV).", 500);

  const params = new URL(request.url).searchParams;
  if (!keyMatches(params.get("key") || "", env.CHAT_COMMAND_KEY)) {
    return text("Not authorized.", 401);
  }

  const q = (params.get("q") || "").trim();
  const word = q.toLowerCase();
  const saved = (await env.HOST_KV.get("featured", "json")) || {};
  const state = { id: saved.id || null, enabled: !!saved.enabled };
  const save = () => env.HOST_KV.put("featured", JSON.stringify(state));

  if (word === "" || word === "status") {
    if (state.enabled) return text("Featured video is on: " + state.id + " (shows last, when nothing else is on).");
    return text(state.id ? "Featured video is off (last: " + state.id + ")." : "No featured video set.");
  }

  if (word === "off" || word === "stop" || word === "clear") {
    state.enabled = false;
    await save();
    return text("Featured video off.");
  }

  if (word === "on") {
    if (!state.id) return text("No video saved. Use: !featured <youtube id or link>");
    state.enabled = true;
    await save();
    return text("Featured video on: " + state.id + ".");
  }

  const id = videoId(q);
  if (!id) return text("That doesn't look like a YouTube video ID or link.");
  state.id = id;
  state.enabled = true;
  await save();
  return text("Featured video set: " + id + " (shows last, when nothing else is on).");
}
