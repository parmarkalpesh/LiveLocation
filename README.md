# Live Location

A web app for sharing a phone or computer's live location through a time-limited link.

## Run locally

Use Node.js 20 or newer.

On Windows, double-click [Start.bat](Start.bat) to start the server and open the app in your browser. Double-click [Stop.bat](Stop.bat) to stop that server and end its active links.

To run the server from a terminal:

```sh
npm start
```

Open [localhost:3000](http://localhost:3000). Choose 15 minutes, 1 hour, or 8 hours, select **Start sharing**, and grant your browser location access. Copy the link or use the native share menu where available. Open the link in another tab to see the recipient view. Select **Stop sharing** to close the link early.

Use **Map** or **Satellite** in the map's upper-right corner. Satellite view uses the Sentinel-2 cloudless 2016 mosaic at 10-meter resolution. [EOxCloudless imagery and license](https://cloudless.eox.at/#license).

On a shared link, **Get directions in Google Maps** opens a route to the latest pin. Google Maps can use the recipient's current location or let them enter a starting point.

## Deploy to Cloudflare Workers Free without an API key

Cloudflare Workers and its SQLite-backed Durable Objects serve the app and store each live sharing session. The included `wrangler.jsonc` creates the storage binding on the first deploy. You need a Cloudflare account for deployment. The app uses the binding directly and needs no API key, database token, or environment variables.

From this project folder, sign in through your browser and deploy:

```sh
npx wrangler@4 login
npx wrangler@4 deploy
```

Open the HTTPS `workers.dev` URL printed by Wrangler. Generate a share link there and test it on another device. **Stop sharing** closes the link immediately. Otherwise, the session expires after the duration selected by the sender. [Workers Free limits](https://developers.cloudflare.com/workers/platform/pricing/) · [Wrangler sign-in](https://developers.cloudflare.com/workers/wrangler/commands/general/#login).

## Deploy to Vercel

1. Import the repository into Vercel from the project root, or run `vercel` in this folder to link it with the CLI. The included `vercel.json` configures the static pages and the live-link API.
2. Connect [Upstash for Redis](https://vercel.com/marketplace/upstash/upstash-kv) to the project. The integration supplies `KV_REST_API_URL` and `KV_REST_API_TOKEN`. For an existing database, add `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` as server-side Vercel environment variables instead. Set them for the environments you plan to deploy.
3. Deploy or redeploy after adding the variables. From a linked CLI project, run `vercel --prod`.
4. Open the production HTTPS address to start sharing. To test on another device, open the shared link there and verify that it closes after you select **Stop sharing**.

Vercel Functions keep each session's latest location in Redis until its link expires or the sender stops sharing. Share the production URL with recipients. Vercel Preview URLs can require sign-in when deployment protection is enabled.

### If live location storage is unavailable

In Vercel, open your project and check **Settings → Environment Variables**. Confirm either complete Redis variable pair from step 2 is set for the environment serving your URL. Copy the HTTPS REST URL and Standard REST token from the same Upstash database. The `redis://` or `rediss://` connection string and the Read Only token will not work for creating sessions.

After saving the settings, redeploy to apply them. If sharing still fails, open the deployment's runtime logs for `/api/sessions` to distinguish missing configuration from a failed Redis request.

## Share across devices from another host

Run the Node server behind a publicly reachable HTTPS host and generate links from that address. Browser location access requires HTTPS or localhost. Keep the sender's tab open. Phones can pause updates when the browser moves to the background or the screen locks.

The standalone server listens on port 3000 by default. Set `PORT` and `HOST` if your host requires different settings. Run a single instance because standalone sessions are stored in memory and end when the server restarts. Street and satellite imagery require internet access. [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/).
