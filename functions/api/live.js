// GET /api/live -> { "live": "twitch" | null, "host": { "platform", "channel", "source", "name" } | null }
//   source: "host" | "backup" | "featured" (the page styles the pill from this)
//   name: for a YouTube host, the channel name to show in the pill (null if none was given)
//
// What the page shows, in priority order:
//   1. You, if your Twitch channel is live              -> live: "twitch"
//   2. Host: Twitch channel, Kick channel or YouTube video (HOST_KV "host")   -> host
//   3. First online channel from the backup Twitch list (HOST_KV "backup", list order = priority) -> host
//   4. Featured video, a YouTube video ID (HOST_KV "featured")                -> host, platform "youtube"
//
// GET /api/live?own=1 -> { "live": "twitch" | null, "ok": boolean }
//   Light version for open tabs that re-check periodically: only your own Twitch channel,
//   no KV reads and no backup-list lookup.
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

// One Twitch request for up to 100 channels. Returns the set of logins that are live.
async function liveLogins(env, logins) {
  const t = await getToken(env);
  const params = new URLSearchParams();
  logins.slice(0, 100).forEach((l) => params.append("user_login", l));
  params.set("first", "100");
  const res = await fetch("https://api.twitch.tv/helix/streams?" + params.toString(), {
    headers: { "Client-Id": env.TWITCH_CLIENT_ID, Authorization: "Bearer " + t },
  });
  if (res.status === 401) token = null;
  if (!res.ok) throw new Error("streams request failed");
  const data = await res.json();
  return new Set((data.data || []).map((s) => String(s.user_login).toLowerCase()));
}

export async function onRequestGet({ env, request }) {
  const hasTwitch = !!(env.TWITCH_CLIENT_ID && env.TWITCH_CLIENT_SECRET);
  const own = (env.TWITCH_CHANNEL || "jexetic").toLowerCase();
  const ownOnly = new URL(request.url).searchParams.get("own") === "1";
  let healthy = true;

  // Light mode for periodic re-checks from open tabs: one Twitch lookup, nothing else.
  if (ownOnly) {
    let live = false;
    if (hasTwitch) {
      try {
        live = (await liveLogins(env, [own])).has(own);
      } catch (e) {
        healthy = false;
      }
    }
    return new Response(JSON.stringify({ live: live ? "twitch" : null, ok: healthy }), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": healthy ? "public, max-age=30" : "no-store",
      },
    });
  }

  const reply = (body) =>
    new Response(JSON.stringify(body), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": healthy ? "public, max-age=30" : "no-store",
      },
    });

  // 1. You
  if (hasTwitch) {
    try {
      if ((await liveLogins(env, [own])).has(own)) return reply({ live: "twitch", host: null });
    } catch (e) {
      healthy = false;
    }
  }

  // 2. Host (Twitch, Kick or YouTube)
  let manual = null;
  if (env.HOST_KV) {
    try {
      const h = await env.HOST_KV.get("host", "json");
      if (h && h.enabled && h.channel) {
        manual = {
          platform: ["kick", "youtube"].includes(h.platform) ? h.platform : "twitch",
          channel: h.channel,
          source: "host",
          name: h.platform === "youtube" && typeof h.name === "string" && h.name ? h.name : null,
        };
      }
    } catch (e) {
      healthy = false;
    }
  }
  if (manual) return reply({ live: null, host: manual });

  // 3. Backup Twitch list: first online channel, in list order
  if (hasTwitch && env.HOST_KV) {
    try {
      const b = await env.HOST_KV.get("backup", "json");
      const list = b && Array.isArray(b.channels) ? b.channels.filter((c) => c !== own) : [];
      if (list.length) {
        const online = await liveLogins(env, list);
        const pick = list.find((c) => online.has(c));
        if (pick) return reply({ live: null, host: { platform: "twitch", channel: pick, source: "backup" } });
      }
    } catch (e) {
      healthy = false;
    }
  }

  // 4. Featured video (lowest priority)
  if (env.HOST_KV) {
    try {
      const f = await env.HOST_KV.get("featured", "json");
      if (f && f.enabled && /^[A-Za-z0-9_-]{11}$/.test(f.id || "")) {
        return reply({ live: null, host: { platform: "youtube", channel: f.id, source: "featured" } });
      }
    } catch (e) {
      healthy = false;
    }
  }

  return reply({ live: null, host: null });
}
