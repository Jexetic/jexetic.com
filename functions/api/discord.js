// Discord slash commands: /host, /pill and /link do exactly what !host, !pill and !link do in Twitch chat.
//
//   POST /api/discord   <- set this as the "Interactions Endpoint URL" of your Discord application
//
//   /host [target]               same as !host <target>   (e.g. somestreamer, kick somestreamer, yt <id>, off, status)
//   /pill [text]                 same as !pill <text>     (e.g. Back in 10 | example.com, off, status)
//   /link set <name> <url>       same as !link <name> <url>
//   /link check <name>           same as !link <name>
//   /link delete <name>          same as !link delete <name>
//   /link list                   same as !link list
//
// The commands don't have their own logic: they pass what was typed to the chat-command endpoints
// (chat-host.js, chat-pill.js, chat-link.js), so Twitch chat and Discord always behave the same.
// Replies are only visible to the person who ran the command.
//
// Who can use them: the commands are registered with "Manage Server" as the default permission, so only
// admins see them until you allow a mod role in Server Settings > Integrations. Commands from any server
// other than DISCORD_GUILD_ID are refused, and every request must carry Discord's signature.
//
// Needs: secrets DISCORD_PUBLIC_KEY and DISCORD_GUILD_ID, plus what the chat commands need
// (HOST_KV, CHAT_COMMAND_KEY). Register the commands once with scripts/register-discord-commands.mjs.

import { onRequestGet as hostCommand } from "./chat-host.js";
import { onRequestGet as pillCommand } from "./chat-pill.js";
import { onRequestGet as linkCommand } from "./chat-link.js";

const PING = 1;
const APPLICATION_COMMAND = 2;
const PONG = 1;
const CHANNEL_MESSAGE = 4;
const EPHEMERAL = 64;
const NO_MENTIONS = { parse: [] };

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const reply = (content) =>
  json({
    type: CHANNEL_MESSAGE,
    data: { content: content.slice(0, 2000), flags: EPHEMERAL, allowed_mentions: NO_MENTIONS },
  });

function hexToBytes(hex) {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

async function signatureValid(request, body, publicKeyHex) {
  const sig = hexToBytes(request.headers.get("X-Signature-Ed25519") || "");
  const timestamp = request.headers.get("X-Signature-Timestamp") || "";
  const keyBytes = hexToBytes(publicKeyHex || "");
  if (!sig || sig.length !== 64 || !timestamp || !keyBytes || keyBytes.length !== 32) return false;
  try {
    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, sig, new TextEncoder().encode(timestamp + body));
  } catch (e) {
    return false;
  }
}

const option = (opts, name) => {
  const o = (opts || []).find((x) => x.name === name);
  return o && typeof o.value === "string" ? o.value : "";
};

// Turns a slash command into the text that would follow !host / !pill / !link in chat.
function toChatCommand(data) {
  const opts = data.options || [];
  if (data.name === "host") return { run: hostCommand, q: option(opts, "target") };
  if (data.name === "pill") return { run: pillCommand, q: option(opts, "text") };
  if (data.name === "link") {
    const sub = opts[0] || {};
    const name = option(sub.options, "name").trim();
    if (sub.name === "set") return { run: linkCommand, q: name + " " + option(sub.options, "url").trim() };
    if (sub.name === "check") return { run: linkCommand, q: name };
    if (sub.name === "delete") return { run: linkCommand, q: "delete " + name };
    if (sub.name === "list") return { run: linkCommand, q: "list" };
  }
  return null;
}

// Chat replies mention !host, !pill and !link; point Discord users at the slash commands instead.
const forDiscord = (s) =>
  s
    .replace(/!link <name> <url>/g, "/link set")
    .replace(/!link <name>/g, "/link check")
    .replace(/!link delete <name>/g, "/link delete")
    .replace(/!(host|pill|link)\b/g, "/$1");

export async function onRequest({ request, env }) {
  if (request.method !== "POST") {
    return new Response("Discord interactions endpoint. Discord sends POST requests here.", {
      status: 405,
      headers: { Allow: "POST", "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const body = await request.text();
  if (!(await signatureValid(request, body, env.DISCORD_PUBLIC_KEY))) {
    return new Response("Bad request signature.", { status: 401 });
  }

  let interaction;
  try {
    interaction = JSON.parse(body);
  } catch (e) {
    return new Response("Bad request.", { status: 400 });
  }

  if (interaction.type === PING) return json({ type: PONG });
  if (interaction.type !== APPLICATION_COMMAND) return new Response("Unsupported interaction.", { status: 400 });

  if (!env.DISCORD_GUILD_ID || interaction.guild_id !== env.DISCORD_GUILD_ID) {
    return reply("These commands only work in the Jexetic server.");
  }
  if (!env.CHAT_COMMAND_KEY) return reply("Commands aren't set up (missing CHAT_COMMAND_KEY).");

  const cmd = toChatCommand(interaction.data || {});
  if (!cmd) return reply("Unknown command.");

  const url = new URL(request.url);
  url.pathname = "/api/discord-command";
  url.search = new URLSearchParams({ key: env.CHAT_COMMAND_KEY, q: cmd.q.trim() }).toString();
  const res = await cmd.run({ request: new Request(url.toString()), env });
  return reply(forDiscord(await res.text()));
}
