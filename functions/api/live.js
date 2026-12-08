// GET /api/live -> { "live": "twitch" | null, "host": { "platform", "channel" } | null, "pill": string | null, "pillUrl": string | null }
//
//   live: "twitch" when your Twitch channel is live. Your stream (and its pill) always overrides the saved
//         host and pill on the page, so while you're live the host and pill aren't even read.
//   host, pill, pillUrl: the saved settings (HOST_KV keys "host" and "pill"), returned when you're offline.
//               Either can be set without the other; pillUrl is the optional link the whole pill opens.
//
// GET /api/live?own=1 -> { "live": "twitch" | null, "ok": boolean }
//   Light version for open tabs that re-check periodically: only your own Twitch channel,
//   no KV reads.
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
  const channel = (env.TWITCH_CHANNEL || "jexetic").toLowerCase();
  const t = await getToken(env);
  const res = await fetch(
    "https://api.twitch.tv/helix/streams?user_login=" + encodeURIComponent(channel),
    { headers: { "Client-Id": env.TWITCH_CLIENT_ID, Authorization: "Bearer " + t } }
  );
  if (res.status === 401) token = null;
  if (!res.ok) throw new Error("streams request failed");
  const data = await res.json();
  return (data.data || []).length > 0;
}

// Saved host and pill. Older records may carry "enabled": false (switched off); those count as no host.
async function readSaved(env) {
  let host = null;
  let pill = null;
  let pillUrl = null;
  if (!env.HOST_KV) return { host, pill, pillUrl, ok: true };
  try {
    const h = await env.HOST_KV.get("host", "json");
    if (h && h.channel && h.enabled !== false) {
      host = {
        platform: ["kick", "youtube"].includes(h.platform) ? h.platform : "twitch",
        channel: h.channel,
      };
    }
    const p = await env.HOST_KV.get("pill", "json");
    if (p && typeof p.text === "string" && p.text) {
      pill = p.text;
      // only ever hand the page an http(s) link
      if (typeof p.url === "string" && p.url.length <= 300 && /^https?:\/\//i.test(p.url)) pillUrl = p.url;
    }
  } catch (e) {
    return { host: null, pill: null, pillUrl: null, ok: false };
  }
  return { host, pill, pillUrl, ok: true };
}

export async function onRequestGet({ env, request }) {
  const hasTwitch = !!(env.TWITCH_CLIENT_ID && env.TWITCH_CLIENT_SECRET);
  const ownOnly = new URL(request.url).searchParams.get("own") === "1";
  let healthy = true;

  const reply = (body) =>
    new Response(JSON.stringify(body), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": healthy ? "public, max-age=30" : "no-store",
      },
    });

  let live = false;
  if (hasTwitch) {
    try {
      live = await isLive(env);
    } catch (e) {
      healthy = false;
    }
  }

  // Light mode for periodic re-checks from open tabs: one Twitch lookup, nothing else.
  if (ownOnly) return reply({ live: live ? "twitch" : null, ok: healthy });

  if (live) return reply({ live: "twitch", host: null, pill: null, pillUrl: null });

  const saved = await readSaved(env);
  if (!saved.ok) healthy = false;
  return reply({ live: null, host: saved.host, pill: saved.pill, pillUrl: saved.pillUrl });
}
