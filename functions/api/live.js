// GET /api/live -> { "live": "twitch" | null, "host": { "platform", "channel" } | null }
//   live: "twitch" when your Twitch channel is live
//   host: channel to show while you're offline (null when host mode is off)
//
// Environment variables: TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET (Secret),
// optional TWITCH_CHANNEL (default "jexetic"). KV binding: HOST_KV.

let token = null;
let tokenExpires = 0;

async function getToken(env) {
  if (token && Date.now() < tokenExpires) return token;
  const res = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.TWITCH_CLIENT_ID,
      client_secret: env.TWITCH_CLIENT_SECRET,
      grant_type: "client_credentials",
    }),
  });
  if (!res.ok) throw new Error("token request failed");
  const data = await res.json();
  token = data.access_token;
  tokenExpires = Date.now() + (data.expires_in - 300) * 1000;
  return token;
}

async function isLive(env) {
  const channel = env.TWITCH_CHANNEL || "jexetic";
  const t = await getToken(env);
  const res = await fetch(
    "https://api.twitch.tv/helix/streams?user_login=" + encodeURIComponent(channel),
    { headers: { "Client-Id": env.TWITCH_CLIENT_ID, Authorization: "Bearer " + t } }
  );
  if (res.status === 401) token = null;
  if (!res.ok) throw new Error("streams request failed");
  const data = await res.json();
  return data.data.length > 0;
}

export async function onRequestGet({ env }) {
  let live = false;
  let healthy = true;
  try {
    live = await isLive(env);
  } catch (e) {
    healthy = false;
  }

  let host = null;
  if (!live && env.HOST_KV) {
    try {
      const h = await env.HOST_KV.get("host", "json");
      if (h && h.enabled && h.channel) {
        host = { platform: ["kick", "youtube"].includes(h.platform) ? h.platform : "twitch", channel: h.channel };
      }
    } catch (e) {}
  }

  return new Response(JSON.stringify({ live: live ? "twitch" : null, host }), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": healthy ? "public, max-age=30" : "no-store",
    },
  });
}
