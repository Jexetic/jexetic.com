// Chat-command endpoint for the autohost (backup) Twitch list. Same bot setup as chat-host.
// The bot command is !autohost; the URL stays /api/chat-backup.
//
//   GET /api/chat-backup?key=<CHAT_COMMAND_KEY>&q=<what the viewer typed after !autohost>
//
//   q = "add name1 name2"   -> append channels (names or twitch.tv links)
//   q = "remove name1"      -> remove channels
//   q = "list" or ""        -> show the list (order = priority)
//   q = "clear"             -> empty the list
//
// Needs: KV binding HOST_KV (key "backup"), secret CHAT_COMMAND_KEY.
// Restrict the command to moderators in your bot.

const text = (body, status = 200) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

const NAME = /^[a-z0-9_]{3,25}$/;
const MAX = 100;

function keyMatches(given, expected) {
  if (!expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

function normalize(value) {
  let v = String(value).trim();
  const url = v.match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
  if (url) v = url[1];
  return v.replace(/^@/, "").toLowerCase();
}

function show(list) {
  if (!list.length) return "Autohost list is empty.";
  let out = "Autohost list (" + list.length + "): ";
  const parts = [];
  for (let i = 0; i < list.length; i++) {
    const next = parts.concat(list[i]).join(", ");
    if ((out + next).length > 380) {
      return out + parts.join(", ") + " +" + (list.length - i) + " more";
    }
    parts.push(list[i]);
  }
  return out + parts.join(", ");
}

export async function onRequestGet({ request, env }) {
  if (!env.HOST_KV) return text("Autohost list isn't set up (missing HOST_KV).", 500);

  const params = new URL(request.url).searchParams;
  if (!keyMatches(params.get("key") || "", env.CHAT_COMMAND_KEY)) {
    return text("Not authorized.", 401);
  }

  const parts = (params.get("q") || "").trim().split(/\s+/).filter(Boolean);
  const action = (parts[0] || "list").toLowerCase();
  const names = parts.slice(1);

  const stored = await env.HOST_KV.get("backup", "json");
  let list = stored && Array.isArray(stored.channels) ? stored.channels : [];
  const save = () => env.HOST_KV.put("backup", JSON.stringify({ channels: list }));

  if (action === "list") return text(show(list));

  if (action === "clear") {
    list = [];
    await save();
    return text("Autohost list cleared.");
  }

  if (action === "add" || action === "remove") {
    if (!names.length) return text("Usage: !autohost " + action + " <channel> [channel ...]");
    const valid = [];
    const invalid = [];
    for (const n of names) {
      const c = normalize(n);
      (NAME.test(c) ? valid : invalid).push(NAME.test(c) ? c : n);
    }
    if (invalid.length) return text("Not valid channel names: " + invalid.join(", "));

    if (action === "add") {
      const added = [];
      for (const c of valid) {
        if (!list.includes(c)) {
          list.push(c);
          added.push(c);
        }
      }
      if (list.length > MAX) return text("The list can hold at most " + MAX + " channels.");
      await save();
      return text(added.length ? "Added " + added.join(", ") + ". " + show(list) : "Already on the list. " + show(list));
    }

    const gone = new Set(valid);
    const removed = list.filter((c) => gone.has(c));
    list = list.filter((c) => !gone.has(c));
    await save();
    return text(removed.length ? "Removed " + removed.join(", ") + ". " + show(list) : "Not on the list. " + show(list));
  }

  return text("Usage: !autohost add|remove <channel> | list | clear");
}
