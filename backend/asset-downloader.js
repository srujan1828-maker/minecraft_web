const express = require('express');

const router = express.Router();

const MOJANG_MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const TLAUNCHER_SKIN_BASE = 'https://auth.tlauncher.org/skin/profile/texture/login';

// In-memory cache to reduce external latency and avoid rate-limiting
const manifestCache = {
  data: null,
  timestamp: 0,
  TTL_MS: 10 * 60 * 1000 // 10 minutes cache
};

const versionPackageCache = new Map();

/**
 * Helper to fetch with timeout using AbortController
 */
async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    return response;
  } finally {
    clearTimeout(id);
  }
}

/**
 * Fetches Mojang version manifest v2 with caching
 */
async function getMojangManifest() {
  const now = Date.now();
  if (manifestCache.data && now - manifestCache.timestamp < manifestCache.TTL_MS) {
    return manifestCache.data;
  }

  const response = await fetchWithTimeout(MOJANG_MANIFEST_URL, {
    headers: { 'User-Agent': 'mc-web-stack-asset-downloader/1.0' }
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch Mojang version manifest: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  manifestCache.data = data;
  manifestCache.timestamp = now;
  return data;
}

/**
 * GET /api/version/:version
 * Fetches Mojang's official version manifest, looks up the requested version,
 * and returns direct download URLs for the client .jar and asset index JSON.
 */
router.get('/version/:version', async (req, res) => {
  const targetVersion = req.params.version ? req.params.version.trim() : '';

  if (!targetVersion) {
    return res.status(400).json({
      error: 'Missing version parameter',
      message: 'Please provide a valid Minecraft version (e.g., 1.16.5)'
    });
  }

  try {
    // 1. Fetch official version manifest
    const manifest = await getMojangManifest();
    const versionEntry = manifest.versions?.find((v) => v.id.toLowerCase() === targetVersion.toLowerCase());

    if (!versionEntry) {
      return res.status(404).json({
        error: 'Version not found',
        requestedVersion: targetVersion,
        latestRelease: manifest.latest?.release,
        latestSnapshot: manifest.latest?.snapshot
      });
    }

    // Check version package cache
    if (versionPackageCache.has(versionEntry.id)) {
      return res.json(versionPackageCache.get(versionEntry.id));
    }

    // 2. Fetch specific version package details
    const pkgResponse = await fetchWithTimeout(versionEntry.url, {
      headers: { 'User-Agent': 'mc-web-stack-asset-downloader/1.0' }
    });

    if (!pkgResponse.ok) {
      return res.status(502).json({
        error: 'Failed to retrieve version package from Mojang CDN',
        statusCode: pkgResponse.status,
        url: versionEntry.url
      });
    }

    const pkgData = await pkgResponse.json();

    const result = {
      version: pkgData.id,
      type: pkgData.type,
      releaseTime: pkgData.releaseTime,
      downloads: {
        client: {
          url: pkgData.downloads?.client?.url || null,
          sha1: pkgData.downloads?.client?.sha1 || null,
          size: pkgData.downloads?.client?.size || null
        },
        server: {
          url: pkgData.downloads?.server?.url || null,
          sha1: pkgData.downloads?.server?.sha1 || null,
          size: pkgData.downloads?.server?.size || null
        }
      },
      assetIndex: {
        id: pkgData.assetIndex?.id || null,
        url: pkgData.assetIndex?.url || null,
        sha1: pkgData.assetIndex?.sha1 || null,
        totalSize: pkgData.assetIndex?.totalSize || null
      },
      assets: pkgData.assets || null
    };

    versionPackageCache.set(versionEntry.id, result);
    return res.json(result);
  } catch (err) {
    console.error(`[Asset Downloader] Error fetching version ${targetVersion}:`, err.message);

    if (err.name === 'AbortError') {
      return res.status(504).json({
        error: 'Gateway Timeout',
        message: 'Mojang manifest CDN request timed out. Please retry shortly.'
      });
    }

    return res.status(502).json({
      error: 'Upstream Error',
      message: err.message
    });
  }
});

/**
 * GET /api/skin/:username
 * Proxies requests to TLauncher's skin/cape profile API
 * (https://auth.tlauncher.org/skin/profile/texture/login/${username})
 */
router.get('/skin/:username', async (req, res) => {
  const username = req.params.username ? req.params.username.trim() : '';

  if (!username) {
    return res.status(400).json({
      error: 'Missing username parameter',
      message: 'Please provide a valid player username'
    });
  }

  // Sanitize username (Minecraft usernames are 3-16 alphanumeric chars + underscores)
  const sanitizedUsername = encodeURIComponent(username);
  const targetUrl = `${TLAUNCHER_SKIN_BASE}/${sanitizedUsername}`;

  try {
    const skinResponse = await fetchWithTimeout(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) mc-web-stack/1.0',
        'Accept': 'application/json'
      }
    }, 6000);

    if (!skinResponse.ok) {
      return res.status(skinResponse.status).json({
        error: 'Skin provider returned an error',
        statusCode: skinResponse.status,
        username
      });
    }

    const data = await skinResponse.json();

    // Set permissive CORS and caching headers for skin textures
    res.setHeader('Cache-Control', 'public, max-age=300'); // 5 minutes cache
    return res.json(data);
  } catch (err) {
    console.error(`[Skin Proxy] Error proxying skin for ${username}:`, err.message);

    if (err.name === 'AbortError') {
      return res.status(504).json({
        error: 'Gateway Timeout',
        message: 'TLauncher skin service timed out. Please retry shortly.',
        username
      });
    }

    return res.status(502).json({
      error: 'Skin Upstream Error',
      message: err.message,
      username
    });
  }
});

module.exports = router;
