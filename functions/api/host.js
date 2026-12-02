// Host mode: show another Twitch or Kick channel in the embed while you're offline.
//
//   GET  /api/host   -> { "platform": "twitch"|"kick", "channel": string|null, "enabled": boolean }  (public)
//   POST /api/host   -> set platform, channel and/or enabled                                         (needs token)
//        Authorization: Bearer <ADMIN_TOKEN>
//        Body (JSON): { "platform": "kick", "channel": "somestreamer", "enabled": true }
//
// Needs: KV binding HOST_KV, secret ADMIN_TOKEN.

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

const NAME_RULES = {
  twitch: /^[a-z0-9_]{3,25}$/,
  kick: /^[a-z0-9_-]{3,25}$/,
};

async function readState(env) {
  const h = await env.HOST_KV.get("host", "json");
  return {
    platform: h && h.platform === "kick" ? "kick" : "twitch",
    channel: (h && h.channel) || null,
    enabled: !!(h && h.enabled),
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

  const state = await readState(env);

  if (body.platform !== undefined) {
    const platform = String(body.platform).trim().toLowerCase();
    if (!NAME_RULES[platform]) return json({ error: 'platform must be "twitch" or "kick"' }, 400);
    state.platform = platform;
  }
  if (body.channel !== undefined) {
    const channel = String(body.channel).trim().replace(/^@/, "").toLowerCase();
    if (!NAME_RULES[state.platform].test(channel)) {
      return json({ error: "Invalid channel name for " + state.platform }, 400);
    }
    state.channel = channel;
  } else if (body.platform !== undefined && state.channel && !NAME_RULES[state.platform].test(state.channel)) {
    return json({ error: "Saved channel isn't valid on " + state.platform + ", send a channel too" }, 400);
  }
  if (body.enabled !== undefined) {
    state.enabled = body.enabled === true;
  }
  if (state.enabled && !state.channel) {
    return json({ error: "Set a channel before enabling host mode" }, 400);
  }

  await env.HOST_KV.put("host", JSON.stringify(state));
  return json(state);
}
