/**
 * Lumio Discord QR Pairing Worker
 * Bind a KV namespace as PAIRS.
 * Set DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, APP_ORIGIN as Worker variables/secrets.
 * Register https://YOUR-WORKER.workers.dev/callback as the Discord OAuth2 redirect URI.
 */
const cors = (env) => ({
  "Access-Control-Allow-Origin": env.APP_ORIGIN || "https://cdn.jsdelivr.net",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Vary": "Origin"
});
const json = (data, status, env) => new Response(JSON.stringify(data), {
  status, headers: { ...cors(env), "Content-Type": "application/json", "Cache-Control": "no-store" }
});
const random = (n=32) => {
  const b = new Uint8Array(n); crypto.getRandomValues(b);
  return [...b].map(x=>x.toString(16).padStart(2,"0")).join("");
};
async function sha(value) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
function callbackUrl(request) { return new URL("/callback", new URL(request.url).origin).toString(); }
async function handle(request, env) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { headers: cors(env) });
  if (!env.PAIRS || !env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET) return json({error:"Worker setup is incomplete. Configure PAIRS, DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET."},500,env);

  if (url.pathname === "/health") return json({ok:true,service:"Lumio Discord QR Pairing"},200,env);

  if (url.pathname === "/pair/start" && request.method === "POST") {
    const id = random(16), key = random(32), state = random(32);
    const redirect = callbackUrl(request);
    const pair = { keyHash: await sha(key), status:"pending", created:Date.now() };
    await env.PAIRS.put("pair:"+id, JSON.stringify(pair), { expirationTtl: 600 });
    await env.PAIRS.put("state:"+state, id, { expirationTtl: 600 });
    const auth = new URL("https://discord.com/oauth2/authorize");
    auth.searchParams.set("client_id", env.DISCORD_CLIENT_ID);
    auth.searchParams.set("response_type","code");
    auth.searchParams.set("redirect_uri",redirect);
    auth.searchParams.set("scope","identify guilds");
    auth.searchParams.set("state",state);
    auth.searchParams.set("prompt","consent");
    return json({id,key,authorizeUrl:auth.toString(),expiresIn:600},200,env);
  }

  if (url.pathname === "/pair/poll" && request.method === "GET") {
    const id = url.searchParams.get("id") || "", key = url.searchParams.get("key") || "";
    if (!/^[a-f0-9]{32}$/.test(id) || !/^[a-f0-9]{64}$/.test(key)) return json({error:"Invalid pairing request."},400,env);
    const raw = await env.PAIRS.get("pair:"+id);
    if (!raw) return json({status:"expired"},200,env);
    const pair = JSON.parse(raw);
    if (await sha(key) !== pair.keyHash) return json({error:"Pairing key rejected."},403,env);
    if (pair.status === "approved") {
      await env.PAIRS.delete("pair:"+id);
      return json({status:"approved",profile:pair.profile,guilds:pair.guilds},200,env);
    }
    if (pair.status === "error") {
      await env.PAIRS.delete("pair:"+id);
      return json({status:"error",error:pair.error || "Discord authorization failed."},200,env);
    }
    return json({status:"pending"},200,env);
  }

  if (url.pathname === "/callback" && request.method === "GET") {
    const code = url.searchParams.get("code"), state = url.searchParams.get("state");
    if (!code || !state) return new Response("Discord sign-in was cancelled or returned an invalid response. Close this tab and try again.",{status:400});
    const pairId = await env.PAIRS.get("state:"+state);
    await env.PAIRS.delete("state:"+state);
    if (!pairId) return new Response("This Lumio pairing request expired. Return to Lumio and create a new QR code.",{status:400});
    const pairRaw = await env.PAIRS.get("pair:"+pairId);
    if (!pairRaw) return new Response("This Lumio pairing request expired. Return to Lumio and create a new QR code.",{status:400});
    const redirect = callbackUrl(request);
    try {
      const body = new URLSearchParams({
        client_id:env.DISCORD_CLIENT_ID,
        client_secret:env.DISCORD_CLIENT_SECRET,
        grant_type:"authorization_code",
        code,
        redirect_uri:redirect
      });
      const tokenResponse = await fetch("https://discord.com/api/v10/oauth2/token",{
        method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body
      });
      const token = await tokenResponse.json();
      if (!tokenResponse.ok || !token.access_token) throw new Error("Discord did not approve the connection.");
      const headers = {Authorization:"Bearer "+token.access_token};
      const [userResponse,guildResponse] = await Promise.all([
        fetch("https://discord.com/api/v10/users/@me",{headers}),
        fetch("https://discord.com/api/v10/users/@me/guilds",{headers})
      ]);
      if (!userResponse.ok || !guildResponse.ok) throw new Error("Could not load your Discord account details.");
      const [profile,guilds] = await Promise.all([userResponse.json(),guildResponse.json()]);
      const latest = JSON.parse(await env.PAIRS.get("pair:"+pairId) || "{}");
      latest.status = "approved";
      latest.profile = {
        id:profile.id, username:profile.username, global_name:profile.global_name || profile.username,
        avatar:profile.avatar, discriminator:profile.discriminator
      };
      latest.guilds = Array.isArray(guilds) ? guilds.slice(0,200).map(g=>({
        id:g.id,name:g.name,icon:g.icon,owner:!!g.owner,permissions:g.permissions
      })) : [];
      await env.PAIRS.put("pair:"+pairId,JSON.stringify(latest),{expirationTtl:300});
      return new Response("<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'><title>Lumio connected</title><body style='margin:0;background:#17181d;color:#f5f5f7;font:16px system-ui;display:grid;min-height:100vh;place-items:center'><main style='text-align:center;padding:32px'><div style='font-size:42px'>✓</div><h1>Discord connected</h1><p style='color:#aeb2c0'>Return to Lumio. Your desktop will finish connecting automatically.</p></main></body>",{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
    } catch (error) {
      const latest = JSON.parse(await env.PAIRS.get("pair:"+pairId) || "{}");
      latest.status="error"; latest.error=error.message || "Discord authorization failed.";
      await env.PAIRS.put("pair:"+pairId,JSON.stringify(latest),{expirationTtl:120});
      return new Response("Lumio could not finish connecting to Discord. Return to your Lumio tab and try again.",{status:400});
    }
  }
  return json({error:"Not found"},404,env);
}
export default { fetch: handle };
