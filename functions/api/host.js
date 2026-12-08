// Admin API for the saved host and pill (the chat commands do the same job through /api/chat-host and /api/chat-pill).
//
//   GET  /api/host   -> { "host": { "platform", "channel" } | null, "pill": string | null, "pillUrl": string | null }   (public)
//   POST /api/host   (needs token)  Authorization: Bearer <ADMIN_TOKEN>, JSON body, any of:
//        { "platform": "kick", "channel": "name" }   set the host and its default pill
//                                                    ("Jexetic is hosting name on Kick", linked to the channel; YouTube clears the pill)
//        { "pill": "Back soon!" }                    set only the pill ("" clears it); no link
//        { "pill": "Back soon!", "pillUrl": "example.com" }   pill text plus a link (http/https only; https:// is added if missing)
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
const PAGE = { twitch: "https://twitch.tv/", kick: "https://kick.com/" };
const MAX_URL = 300;
const BLOCKED = /^(?:javascript|data|vbscript|file|mailto|tel|blob|about):/i;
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

// Returns the cleaned link, or null if it isn't a usable http(s) link.
function normalizeUrl(raw) {
  let u = String(raw).trim();
  if (!u || /\s/.test(u) || u.length > MAX_URL || BLOCKED.test(u)) return null;
  if (!/^https?:\/\//i.test(u)) {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) return null;
    u = "https://" + u;
  }
  let url;
  try {
    url = new URL(u);
  } catch (e) {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || !url.hostname.includes(".")) return null;
  return url.href;
}

async function readState(env) {
  const h = await env.HOST_KV.get("host", "json");
  const p = await env.HOST_KV.get("pill", "json");
  const hosting = h && h.channel && h.enabled !== false;
  return {
    host: hosting ? { platform: ["kick", "youtube"].includes(h.platform) ? h.platform : "twitch", channel: h.channel } : null,
    pill: p && p.text ? p.text : null,
    pillUrl: p && p.text && p.url ? p.url : null,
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

  if (body.pillUrl !== undefined && body.pill === undefined) {
    return json({ error: "pillUrl needs pill (the text) too" }, 400);
  }
  let pillUrl = null;
  if (body.pillUrl !== undefined && String(body.pillUrl).trim() !== "") {
    pillUrl = normalizeUrl(body.pillUrl);
    if (!pillUrl) return json({ error: "pillUrl must be an http(s) link with no spaces, like example.com" }, 400);
  }

  if (host) await env.HOST_KV.put("host", JSON.stringify(host));

  if (body.pill !== undefined) {
    const pill = cleanPill(body.pill);
    if (pill) await env.HOST_KV.put("pill", JSON.stringify(pillUrl ? { text: pill, url: pillUrl } : { text: pill }));
    else await env.HOST_KV.delete("pill");
  } else if (host) {
    // new host without an explicit pill: default pill (linked to the channel) for Twitch/Kick, none for YouTube
    if (LABEL[host.platform]) {
      const pill = (env.DISPLAY_NAME || "Jexetic") + " is hosting " + host.channel + " on " + LABEL[host.platform];
      await env.HOST_KV.put("pill", JSON.stringify({ text: pill, url: PAGE[host.platform] + host.channel }));
    } else {
      await env.HOST_KV.delete("pill");
    }
  }

  return json(await readState(env));
}
