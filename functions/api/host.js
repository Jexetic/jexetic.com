// Admin API for the saved host and pill (the chat commands do the same job through /api/chat-host and /api/chat-pill).
//
//   GET  /api/host   -> { "host": { "platform", "channel" } | null, "pill": string | null }     (public)
//   POST /api/host   (needs token)  Authorization: Bearer <ADMIN_TOKEN>, JSON body, any of:
//        { "platform": "kick", "channel": "name" }   set the host and its default pill
//                                                    ("Jexetic is hosting name on Kick"; YouTube clears the pill)
//        { "pill": "Back soon!" }                    set only the pill ("" clears it)
//        { "platform": "twitch", "channel": "name", "pill": "Custom text" }   both, with your own pill text
//        { "off": true }                             clear the host and the pill
//
// "channel" for YouTube is the 11-character video ID (a watch / live / youtu.be link also works).
// Needs: KV binding HOST_KV, secret ADMIN_TOKEN. Optional: DISPLAY_NAME (default "Jexetic").

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

function authorized(request, env) {
  if (!env.ADMIN_TOKEN) return false;
  const header = request.headers.get("Authorization") || "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (given.length !== env.ADMIN_TOKEN.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) {
    diff |= given.charCodeAt(i) ^ env.ADMIN_TOKEN.charCodeAt(i);
  }
  return diff === 0;
}

const LABEL = { twitch: "Twitch", kick: "Kick" };
const NAME_RULES = {
  twitch: /^[a-z0-9_]{3,25}$/,
  kick: /^[a-z0-9_-]{3,25}$/,
  youtube: /^[A-Za-z0-9_-]{11}$/, // video IDs are case-sensitive
};
const MAX_PILL = 120;

function normalize(platform, value) {
  const v = String(value).trim();
  if (platform === "youtube") {
    const m = v.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|live\/|embed\/|shorts\/))([A-Za-z0-9_-]{11})/i);
    return m ? m[1] : v;
  }
  return v.replace(/^@/, "").toLowerCase();
}

const cleanPill = (v) => String(v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_PILL);

async function readState(env) {
  const h = await env.HOST_KV.get("host", "json");
  const p = await env.HOST_KV.get("pill", "json");
  const hosting = h && h.channel && h.enabled !== false;
  return {
    host: hosting ? { platform: ["kick", "youtube"].includes(h.platform) ? h.platform : "twitch", channel: h.channel } : null,
    pill: p && p.text ? p.text : null,
  };
}

export async function onRequestGet({ env }) {
  if (!env.HOST_KV) return json({ error: "HOST_KV binding is missing" }, 500);
  return json(await readState(env));
}

export async function onRequestPost({ request, env }) {
  if (!env.HOST_KV) return json({ error: "HOST_KV binding is missing" }, 500);
  if (!authorized(request, env)) return json({ error: "Unauthorized" }, 401);

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: "Body must be JSON" }, 400);
  }

  if (body.off === true) {
    await env.HOST_KV.delete("host");
    await env.HOST_KV.delete("pill");
    return json(await readState(env));
  }

  const setsHost = body.channel !== undefined || body.platform !== undefined;
  let host = null;
  if (setsHost) {
    const platform = String(body.platform === undefined ? "twitch" : body.platform).trim().toLowerCase();
    if (!NAME_RULES[platform]) return json({ error: 'platform must be "twitch", "kick" or "youtube"' }, 400);
    if (body.channel === undefined) return json({ error: "channel is required with platform" }, 400);
    const channel = normalize(platform, body.channel);
    if (!NAME_RULES[platform].test(channel)) {
      return json({ error: "Invalid " + (platform === "youtube" ? "video ID" : "channel name") + " for " + platform }, 400);
    }
    host = { platform, channel };
  }

  if (host) await env.HOST_KV.put("host", JSON.stringify(host));

  if (body.pill !== undefined) {
    const pill = cleanPill(body.pill);
    if (pill) await env.HOST_KV.put("pill", JSON.stringify({ text: pill }));
    else await env.HOST_KV.delete("pill");
  } else if (host) {
    // new host without an explicit pill: default pill for Twitch/Kick, none for YouTube
    if (LABEL[host.platform]) {
      const pill = (env.DISPLAY_NAME || "Jexetic") + " is hosting " + host.channel + " on " + LABEL[host.platform];
      await env.HOST_KV.put("pill", JSON.stringify({ text: pill }));
    } else {
      await env.HOST_KV.delete("pill");
    }
  }

  return json(await readState(env));
}
