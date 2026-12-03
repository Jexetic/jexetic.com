// Featured video: a YouTube video or stream shown last, only when you're offline, nothing is
// hosted, and nobody on the backup Twitch list is online.
//
//   GET  /api/featured   -> { "id": string | null, "enabled": boolean }            (public)
//   POST /api/featured   -> set the video and/or turn it on or off                 (needs token)
//        Authorization: Bearer <ADMIN_TOKEN>
//        Body (JSON): { "id": "dQw4w9WgXcQ", "enabled": true }
//        "id" is the 11-character video ID (a watch / live / youtu.be link also works).
//
// Needs: KV binding HOST_KV (key "featured"), secret ADMIN_TOKEN.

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

const YT_ID = /^[A-Za-z0-9_-]{11}$/; // video IDs are case-sensitive

function videoId(value) {
  const v = String(value).trim();
  const m = v.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|live\/|embed\/|shorts\/|v\/))([A-Za-z0-9_-]{11})/i);
  return m ? m[1] : v;
}

async function readState(env) {
  const f = await env.HOST_KV.get("featured", "json");
  return { id: (f && f.id) || null, enabled: !!(f && f.enabled) };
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
  if (body.id !== undefined) {
    const id = videoId(body.id);
    if (!YT_ID.test(id)) return json({ error: "Invalid YouTube video ID" }, 400);
    state.id = id;
  }
  if (body.enabled !== undefined) state.enabled = body.enabled === true;
  if (state.enabled && !state.id) return json({ error: "Set a video before enabling it" }, 400);

  await env.HOST_KV.put("featured", JSON.stringify(state));
  return json(state);
}
