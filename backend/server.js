require('dotenv').config();
const http = require('http');
const net = require('net');
const express = require('express');
const cors = require('cors');
const { WebSocketServer } = require('ws');
const mcServer = require('flying-squid');
const assetDownloaderRouter = require('./asset-downloader');
const defaultSettings = require('./settings.json');

// --- 1. Settings & Port Configuration ---
const settings = {
  ...defaultSettings,
  // Guarantee online-mode is strictly false for browser client / unauthenticated play
  'online-mode': false,
  onlineMode: false,
  plugins: defaultSettings.plugins || {}
};

const MC_TCP_PORT = parseInt(process.env.MC_PORT || settings.port || 25565, 10);
const MC_TCP_HOST = process.env.MC_HOST || '127.0.0.1';
const HTTP_PORT = parseInt(process.env.PORT || 8080, 10);

settings.port = MC_TCP_PORT;

// --- 2. Initialize Flying-Squid Minecraft Server ---
console.log(`[Minecraft] Starting flying-squid Minecraft server on port ${MC_TCP_PORT}...`);
console.log(`[Minecraft] Online mode: ${settings['online-mode']} (offline/browser-compatible)`);

let servInstance = null;
try {
  servInstance = mcServer.createMCServer(settings);
  console.log(`[Minecraft] Flying-squid server initialized successfully for Minecraft version ${settings.version}`);
} catch (err) {
  console.error('[Minecraft] Error initializing flying-squid server:', err);
  process.exit(1);
}

// --- 3. Express App & Asset Downloader API ---
const app = express();

// Enable CORS for Vercel frontends and external clients
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(express.json());

// Healthcheck endpoint for Render / Railway / AWS container health checks
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'healthy',
    uptime: process.uptime(),
    minecraftPort: MC_TCP_PORT,
    version: settings.version,
    onlineMode: false,
    timestamp: new Date().toISOString()
  });
});

// Root informational endpoint
app.get('/', (req, res) => {
  res.json({
    name: 'mc-web-stack-backend',
    description: 'Browser-playable Minecraft Server & WebSocket Proxy',
    status: 'online',
    endpoints: {
      health: '/health',
      versionMeta: '/api/version/:version',
      skinProxy: '/api/skin/:username',
      wsProxy: `ws://${req.headers.host || 'localhost:' + HTTP_PORT}`
    }
  });
});

// Mount Asset & Skin Downloader Router at /api
app.use('/api', assetDownloaderRouter);

// Global Express error handler
app.use((err, req, res, next) => {
  console.error('[HTTP] Unhandled Express Error:', err);
  res.status(500).json({
    error: 'Internal Server Error',
    message: err.message
  });
});

// --- 4. HTTP Server & WebSocket-to-TCP Proxy ---
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

wss.on('connection', (ws, req) => {
  const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  console.log(`[Proxy] Client connected from ${clientIp}`);

  // Raw TCP connection to internal Minecraft server
  const tcpSocket = new net.Socket();
  tcpSocket.setNoDelay(true);

  let isTcpConnected = false;
  const queuedBuffers = [];

  tcpSocket.connect(MC_TCP_PORT, MC_TCP_HOST, () => {
    isTcpConnected = true;
    console.log(`[Proxy] Bridged WS connection (${clientIp}) to internal TCP ${MC_TCP_HOST}:${MC_TCP_PORT}`);

    // Flush any pending chunks received during TCP handshake
    while (queuedBuffers.length > 0) {
      const pendingBuf = queuedBuffers.shift();
      if (!tcpSocket.destroyed) {
        tcpSocket.write(pendingBuf);
      }
    }
  });

  // Pipe incoming WebSocket message buffers into tcpSocket.write()
  ws.on('message', (data, isBinary) => {
    let buffer;
    if (Buffer.isBuffer(data)) {
      buffer = data;
    } else if (data instanceof ArrayBuffer) {
      buffer = Buffer.from(data);
    } else if (Array.isArray(data)) {
      buffer = Buffer.concat(data);
    } else {
      buffer = Buffer.from(data);
    }

    if (!isTcpConnected) {
      queuedBuffers.push(buffer);
    } else if (!tcpSocket.destroyed) {
      tcpSocket.write(buffer);
    }
  });

  // Pipe incoming tcpSocket data chunks back to ws.send(chunk, { binary: true })
  tcpSocket.on('data', (chunk) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(chunk, { binary: true }, (err) => {
        if (err) {
          console.error('[Proxy] Failed sending chunk to WS client:', err.message);
        }
      });
    }
  });

  // Handle client WebSocket close
  ws.on('close', (code, reason) => {
    console.log(`[Proxy] Client WS closed connection (${code}: ${reason?.toString() || 'no reason'})`);
    if (!tcpSocket.destroyed) {
      tcpSocket.end();
    }
  });

  // Handle client WebSocket error
  ws.on('error', (err) => {
    console.error(`[Proxy] WebSocket client error (${clientIp}):`, err.message);
    if (!tcpSocket.destroyed) {
      tcpSocket.destroy();
    }
  });

  // Handle TCP server socket close
  tcpSocket.on('close', (hadError) => {
    console.log(`[Proxy] Internal TCP connection closed (hadError: ${hadError})`);
    if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
      ws.close(1000, 'Upstream Minecraft server closed connection');
    }
  });

  // Handle TCP server socket error
  tcpSocket.on('error', (err) => {
    console.error(`[Proxy] Internal TCP connection error:`, err.message);
    if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
      ws.close(1011, `Minecraft server connection error: ${err.message}`);
    }
  });
});

// Start listening on HTTP & WebSocket port
server.listen(HTTP_PORT, () => {
  console.log(`[HTTP & WS] Gateway server listening on http://0.0.0.0:${HTTP_PORT}`);
  console.log(`[HTTP & WS] WebSocket Proxy active at ws://0.0.0.0:${HTTP_PORT}`);
  console.log(`[HTTP & WS] Asset API routes available at http://0.0.0.0:${HTTP_PORT}/api`);
});

// Graceful shutdown handling
function gracefulShutdown(signal) {
  console.log(`\n[Shutdown] Received ${signal}. Closing server connections...`);
  
  wss.clients.forEach((client) => {
    if (client.readyState === client.OPEN) {
      client.close(1001, 'Server shutting down');
    }
  });

  server.close(() => {
    console.log('[Shutdown] HTTP & WS server closed.');
    if (servInstance && typeof servInstance.quit === 'function') {
      servInstance.quit('Server shutdown');
    }
    process.exit(0);
  });

  setTimeout(() => {
    console.error('[Shutdown] Force exit after timeout');
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

module.exports = { app, server, servInstance };
