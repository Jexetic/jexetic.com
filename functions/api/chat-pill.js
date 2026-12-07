// Chat-command endpoint for !pill: the text in the pill above the embed (or on its own, with no embed).
//
//   GET /api/chat-pill?key=<CHAT_COMMAND_KEY>&q=<what the viewer typed after !pill>
//
//   q = "Back in 10 minutes"   -> set the pill text (max 120 characters)
//   q = "off"                  -> clear the pill (also "clear" / "none")
//   q = "" / "status"          -> show the current pill
//
// The pill is independent of the host: it can be set with or without one. !host sets a default pill,
// and !host off clears both. Like the host, the saved pill only shows while you're offline;
// while you're live the page shows "Jexetic is live on Twitch!".
//
// Needs: KV binding HOST_KV, secret CHAT_COMMAND_KEY. Restrict the command to moderators in your bot.

const text = (body, status = 200) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });

const MAX_PILL = 120;

function keyMatches(given, expected) {
  if (!expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) {
    diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

const clean = (s) => s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

export async function onRequestGet({ request, env }) {
  if (!env.HOST_KV) return text("Pill isn't set up (missing HOST_KV).", 500);

  const params = new URL(request.url).searchParams;
  if (!keyMatches(params.get("key") || "", env.CHAT_COMMAND_KEY)) {
    return text("Not authorized.", 401);
  }

  const q = clean(params.get("q") || "");
  const word = q.toLowerCase();

  if (word === "" || word === "status") {
    const p = await env.HOST_KV.get("pill", "json");
    return text(p && p.text ? 'Pill: "' + p.text + '"' : "No pill set.");
  }

  if (word === "off" || word === "clear" || word === "none") {
    await env.HOST_KV.delete("pill");
    return text("Pill cleared.");
  }

  const pill = q.slice(0, MAX_PILL).trim();
  await env.HOST_KV.put("pill", JSON.stringify({ text: pill }));
  return text('Pill set: "' + pill + '"' + (q.length > MAX_PILL ? " (shortened to " + MAX_PILL + " characters)" : "") + ". Shows when you're offline.");
}
