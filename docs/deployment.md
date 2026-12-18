# ARES backend deployment (optional)

ARES can run as a static PWA on GitHub Pages or as a full-stack Node.js app. The static GitHub Pages version does **not** run the Express backend. GitHub OAuth, repository writes and server-side web fetching require the Node.js service.

## Deploy with Render Blueprint

1. Open the Render dashboard and choose **New → Blueprint**.
2. Connect the public repository `nosayy/Ares` and select branch `main`.
3. Render reads the root `render.yaml` and prepares the Node.js web service.
4. After the service is created, open its Environment settings and set:
   - `APP_URL`: the exact public HTTPS URL assigned to the ARES web service, without a trailing slash.
   - `GITHUB_CLIENT_ID`: OAuth App client ID.
   - `GITHUB_CLIENT_SECRET`: OAuth App client secret.
5. In the GitHub OAuth App settings, set **Authorization callback URL** to `{APP_URL}/auth/callback`.
6. Open ARES through the Render URL, not the GitHub Pages URL, when using backend features.

The app and API are served from the same origin on Render, so browser requests to `/api/*` and secure session cookies remain same-origin. Do not configure permissive cross-origin access as a workaround.

## Important limits

- The Render free web service can spin down after 15 minutes without inbound traffic and may take time to wake up. This is an optional free-tier hosting trade-off, not an always-on guarantee.
- OAuth sessions are currently stored in server process memory. A restart or instance replacement signs the user out. Do not assume GitHub login survives restarts.
- `/health` checks only that the HTTP server is responding. It does not test OAuth secrets or GitHub availability.
- Never commit OAuth secrets or access tokens. Configure them only in the hosting dashboard.
- GitHub Pages continues to work for local AI and local browser features that do not need the Express API.
