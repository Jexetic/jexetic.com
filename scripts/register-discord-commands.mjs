// Registers the /host, /pill and /link slash commands in your Discord server. Run it once, and again
// only if the command list below changes. Needs Node 18 or newer, nothing to install.
//
//   DISCORD_APPLICATION_ID=... DISCORD_BOT_TOKEN=... DISCORD_GUILD_ID=... node scripts/register-discord-commands.mjs
//
// The bot token is only used here, to register the commands; the site never needs it.
// Commands are registered for one server (they show up right away), and only members with
// "Manage Server" can use them until you allow a role in Server Settings > Integrations.

const { DISCORD_APPLICATION_ID: app, DISCORD_BOT_TOKEN: token, DISCORD_GUILD_ID: guild } = process.env;
if (!app || !token || !guild) {
  console.error("Set DISCORD_APPLICATION_ID, DISCORD_BOT_TOKEN and DISCORD_GUILD_ID first.");
  process.exit(1);
}

const STRING = 3;
const SUB_COMMAND = 1;
const MANAGE_GUILD = String(1 << 5);
const GUILD_ONLY = [0];

const str = (name, description, required = false) => ({ type: STRING, name, description, required });
const base = { default_member_permissions: MANAGE_GUILD, contexts: GUILD_ONLY };

const commands = [
  {
    ...base,
    name: "host",
    description: "Host a stream on jexetic.com while offline (same as !host)",
    options: [str("target", "Twitch name, kick <name>, yt <video id or link>, off, or status")],
  },
  {
    ...base,
    name: "pill",
    description: "Set the pill above the stream (same as !pill)",
    options: [str("text", "Text, optionally | link (e.g. Back in 10 | example.com), off, or status")],
  },
  {
    ...base,
    name: "link",
    description: "Short links at jexetic.com/<name> (same as !link)",
    options: [
      {
        type: SUB_COMMAND,
        name: "set",
        description: "Make or change jexetic.com/<name>",
        options: [str("name", "Letters, numbers, - and _", true), str("url", "Where it goes, e.g. discord.gg/abc", true)],
      },
      { type: SUB_COMMAND, name: "check", description: "See where a link goes", options: [str("name", "Link name", true)] },
      { type: SUB_COMMAND, name: "delete", description: "Remove a link", options: [str("name", "Link name", true)] },
      { type: SUB_COMMAND, name: "list", description: "List all links" },
    ],
  },
];

const res = await fetch(`https://discord.com/api/v10/applications/${app}/guilds/${guild}/commands`, {
  method: "PUT",
  headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify(commands),
});
const out = await res.text();
if (!res.ok) {
  console.error(`Discord said ${res.status}: ${out}`);
  process.exit(1);
}
console.log("Registered: " + JSON.parse(out).map((c) => "/" + c.name).join(", "));
