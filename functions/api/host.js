// Host mode: show another Twitch channel in the embed while you're offline.
//
//   GET  /api/host   -> { "channel": string | null, "enabled": boolean }   (public)
//   POST /api/host   -> set channel and/or enabled                         (needs token)
//        Authorization: Bearer <ADMIN_TOKEN>
//        Body (JSON): { "channel": "somestreamer", "enabled": true }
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

async function readState(env) {
  const h = await env.HOST_KV.get("host", "json");
  return { channel: (h && h.channel) || null, enabled: !!(h && h.enabled) };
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

  if (body.channel !== undefined) {
    const channel = String(body.channel).trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_]{3,25}$/.test(channel)) {
      return json({ error: "Invalid Twitch channel name" }, 400);
    }
    state.channel = channel;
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
