# MC Web Stack (`mc-web-stack`)

A production-ready monorepo running the genuine **Minecraft Java Edition** client in the browser with an integrated server and proxy stack.

- **`/frontend`**: The genuine **Minecraft Java Edition** client (`EaglercraftX 1.8.8` compiled via TeaVM to WebAssembly/JavaScript) running 100% in the browser. Features the authentic Mojang title screen, rotating 3D panorama, singleplayer world generator (Survival, Creative, Hardcore), sounds, mobs, textures, shaders, settings, and multiplayer WebSocket client.
- **`/backend`**: Stateful Node.js service running:
  - The `flying-squid` Minecraft server (`127.0.0.1:25565`, `online-mode: false`).
  - Bidirectional **WebSocket-to-TCP binary stream proxy** (`process.env.PORT || 8080`) bridging browser `wss://` traffic to `127.0.0.1:25565`.
  - Express **Asset & Skin Downloader Router** (`/api`) querying Mojang's official version manifest (`piston-meta.mojang.com`) and TLauncher's skin API (`auth.tlauncher.org`).

---

## Workspace Structure

```text
mc-web-stack/
├── backend/
│   ├── package.json
│   ├── server.js             # Bootstraps flying-squid + WS-to-TCP proxy + Asset API
│   ├── asset-downloader.js   # Express router for Mojang CDNs & TLauncher skins
│   ├── settings.json         # flying-squid configuration (online-mode: false)
│   └── .gitignore
├── frontend/
│   ├── index.html
│   ├── package.json
│   ├── vite.config.js
│   ├── vercel.json           # Vercel static build, CORS & WebGL asset caching
│   ├── config.json           # Connection parameters & localhost fallback
│   ├── public/config.json    # Served static runtime configuration
│   └── src/
│       ├── main.js           # Three.js WebGL voxel client & HUD
│       ├── mc-protocol.js    # Binary Minecraft 1.16.5 (754) WS client
│       └── style.css
└── README.md
```

---

## Local Development

### 1. Start the Backend Server

```bash
cd backend
npm install
npm start
```

This starts:
- `flying-squid` Minecraft 1.16.5 server on internal TCP port `25565` (`online-mode: false`, Creative mode, `diamond_square` world generation).
- WebSocket-to-TCP binary stream proxy on `ws://localhost:8080`.
- Asset & Skin API endpoints on `http://localhost:8080/api`:
  - `GET /api/version/1.16.5` — fetches Mojang's official version manifest (`piston-meta.mojang.com`) and returns direct download URLs for `client.jar` and `assetIndex`.
  - `GET /api/skin/:username` — proxies TLauncher's skin/cape texture API (`auth.tlauncher.org`).
  - `GET /health` — server health and uptime check.

### 2. Run or Build the Frontend

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000` in your browser. By default, `frontend/public/config.json` points to `ws://localhost:8080` and `http://localhost:8080/api`.

To verify the production static bundle:

```bash
cd frontend
npm run build
```

This outputs optimized static files into `frontend/dist/`.

---

## Deploying `/backend` to Render or Railway

Because `flying-squid` maintains world state and long-lived TCP/WebSocket connections, deploy `/backend` to a stateful Node.js host such as **Render** or **Railway**.

### Option A: Render
1. Push this repository to GitHub/GitLab.
2. In the Render Dashboard, click **New + -> Web Service** and connect your repository.
3. Configure the service settings:
   - **Root Directory**: `backend`
   - **Environment**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `node server.js`
   - **Health Check Path**: `/health`
4. *(Optional)* Add a **Persistent Disk** mounted at `/opt/render/project/src/backend/world` (or `./world`) so terrain edits survive restarts.
5. Deploy and copy your Render HTTPS URL (e.g., `https://mc-web-stack-backend.onrender.com`).

### Option B: Railway
1. Create a new project in Railway and select **Deploy from GitHub repo**.
2. Set the **Root Directory** to `/backend` in Service Settings.
3. Railway detects `package.json` and runs `npm start` (`node server.js`) automatically, injecting `process.env.PORT`.
4. Generate a public domain under **Settings -> Networking** (e.g., `mc-web-stack-backend.up.railway.app`).

> **Note:** Both Render and Railway terminate TLS automatically, meaning your WebSocket proxy is reachable externally over `wss://<your-backend-domain>` while bridging internally to `127.0.0.1:25565`.

---

## Deploying `/frontend` to Vercel

1. Update the `production` URLs in `frontend/config.json` and `frontend/public/config.json` to match your deployed backend domain:

```json
{
  "server": "localhost",
  "port": 8080,
  "proxyUrl": "ws://localhost:8080",
  "apiUrl": "http://localhost:8080/api",
  "version": "1.16.5",
  "defaultUsername": "Player",
  "production": {
    "proxyUrl": "wss://your-backend-domain.onrender.com",
    "apiUrl": "https://your-backend-domain.onrender.com/api"
  }
}
```

2. Deploy directly from the `frontend` directory using the Vercel CLI:

```bash
cd frontend
npx vercel --prod
```

Vercel automatically reads `frontend/vercel.json`:
- Builds via `npm run build` into `dist/`
- Applies permissive CORS headers and immutable caching for WebGL assets (`.wasm`, `.js`, textures).

---

## Controls

| Input | Action |
|---|---|
| **W / A / S / D** | Move |
| **Mouse** | Look around (Pointer Lock) |
| **Space** | Jump |
| **Left Shift** | Sneak |
| **Left Click** | Break block |
| **Right Click** | Place block |
| **1–9 / Scroll Wheel** | Select hotbar block |
| **T / /** | Open chat / command bar |
| **Esc** | Pause menu / release cursor |
