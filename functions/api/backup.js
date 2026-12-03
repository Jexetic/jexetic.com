// Backup Twitch list: channels to show automatically (first one that's online, in list order)
// when you're offline and no Twitch/Kick channel is being hosted.
//
//   GET  /api/backup   -> { "channels": ["name1", "name2"] }                     (public)
//   POST /api/backup   -> change the list                                         (needs token)
//        Authorization: Bearer <ADMIN_TOKEN>
//        Body (JSON), any of:
//          { "add": "name" | ["name", ...] }      append (skips duplicates)
//          { "remove": "name" | ["name", ...] }
//          { "channels": ["a", "b"] }             replace the whole list
//          { "channels": [] }                     clear it
//
// Max 100 channels (Twitch checks that many in a single request).
// Needs: KV binding HOST_KV (key "backup"), secret ADMIN_TOKEN.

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

const NAME = /^[a-z0-9_]{3,25}$/;
const MAX = 100;

function normalize(value) {
  let v = String(value).trim();
  const url = v.match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
  if (url) v = url[1];
  return v.replace(/^@/, "").toLowerCase();
}

const asArray = (v) => (Array.isArray(v) ? v : [v]);

async function readList(env) {
  const b = await env.HOST_KV.get("backup", "json");
  return b && Array.isArray(b.channels) ? b.channels : [];
}

export async function onRequestGet({ env }) {
  if (!env.HOST_KV) return json({ error: "HOST_KV binding is missing" }, 500);
  return json({ channels: await readList(env) });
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

  let list = await readList(env);
  const bad = [];
  const clean = (values) =>
    asArray(values).map((v) => {
      const n = normalize(v);
      if (!NAME.test(n)) bad.push(String(v));
      return n;
    });

  if (body.channels !== undefined) {
    list = [...new Set(clean(body.channels))];
  }
  if (body.remove !== undefined) {
    const gone = new Set(clean(body.remove));
    list = list.filter((c) => !gone.has(c));
  }
  if (body.add !== undefined) {
    for (const n of clean(body.add)) if (!list.includes(n)) list.push(n);
  }

  if (bad.length) return json({ error: "Invalid channel name(s): " + bad.join(", ") }, 400);
  if (list.length > MAX) return json({ error: "The list can hold at most " + MAX + " channels" }, 400);

  await env.HOST_KV.put("backup", JSON.stringify({ channels: list }));
  return json({ channels: list });
}
