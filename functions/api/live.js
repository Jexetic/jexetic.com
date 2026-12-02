// Cloudflare Pages Function: GET /api/live -> { "live": true | false }
// Needs two environment variables (Settings > Variables and Secrets):
//   TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET (store the secret as "Secret")
// Optional: TWITCH_CHANNEL (defaults to "jexetic")

let token = null;
let tokenExpires = 0;

async function getToken(env) {
  if (token && Date.now() < tokenExpires) return token;
  const res = await fetch("https://id.twitch.tv/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.TWITCH_CLIENT_ID,
      client_secret: env.TWITCH_CLIENT_SECRET,
      grant_type: "client_credentials",
    }),
  });
  if (!res.ok) throw new Error("token request failed");
  const data = await res.json();
  token = data.access_token;
  tokenExpires = Date.now() + (data.expires_in - 300) * 1000;
  return token;
}

export async function onRequestGet({ env }) {
  const channel = env.TWITCH_CHANNEL || "jexetic";
  const ok = { "Content-Type": "application/json", "Cache-Control": "public, max-age=30" };
  const fail = { "Content-Type": "application/json", "Cache-Control": "no-store" };
  try {
    const t = await getToken(env);
    const res = await fetch(
      "https://api.twitch.tv/helix/streams?user_login=" + encodeURIComponent(channel),
      { headers: { "Client-Id": env.TWITCH_CLIENT_ID, Authorization: "Bearer " + t } }
    );
    if (res.status === 401) token = null;
    if (!res.ok) throw new Error("streams request failed");
    const data = await res.json();
    return new Response(JSON.stringify({ live: data.data.length > 0 }), { headers: ok });
  } catch (e) {
    return new Response(JSON.stringify({ live: false }), { headers: fail });
  }
}
