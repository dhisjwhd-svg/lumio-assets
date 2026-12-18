# Lumio Discord QR pairing setup

The Discord app module is hosted at `assets/apps/Discord.html`. Its QR pairing backend is `assets/apps/discord-pair-worker.js`.

## 1. Create the Cloudflare Worker

Create a Worker and paste the contents of `discord-pair-worker.js`.

Create a KV namespace and bind it to the Worker using the exact binding name:

`PAIRS`

Add these Worker variables:

- `DISCORD_CLIENT_ID`: the Application ID from your Discord Developer Application.
- `APP_ORIGIN`: `https://cdn.jsdelivr.net`

Add this Worker secret (use the Discord application's OAuth2 Client Secret):

- `DISCORD_CLIENT_SECRET`

Never put the Client Secret in the Lumio HTML file, GitHub repository, QR code, or browser storage.

## 2. Register the OAuth redirect

After the Worker is deployed, its callback URL is:

`https://YOUR-WORKER.workers.dev/callback`

Add that exact URL under your Discord application's OAuth2 Redirects and save.

The Discord application must be configured for the OAuth2 authorization-code flow. The Worker uses the `identify` and `guilds` scopes.

## 3. Connect Lumio

Open the Discord app in Lumio. Open its settings (gear), paste your Worker base URL, and choose **Save Worker**. The app checks the Worker's health endpoint before saving.

Then choose **Sign in with QR code**. Scan the QR code with your phone camera and approve the official Discord authorization page. Keep Lumio open while it waits for approval.

## Security and scope

- The QR contains an official Discord OAuth2 authorization URL, not a Discord session token.
- The Worker exchanges the one-time authorization code and fetches the profile and server list.
- The Worker does not store the OAuth access token; pairing data expires automatically.
- Pairing records expire after 10 minutes; completed profile/server results expire after 5 minutes.
- This is QR-based OAuth account linking, not Discord's private first-party desktop QR-login protocol.
- This version loads the profile and server list. It does not implement channel messages or DMs.
