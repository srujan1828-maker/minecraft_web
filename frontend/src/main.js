import * as THREE from 'three';
import { MinecraftWebClient, STATE } from './mc-protocol.js';

// --- Block Registry ---
const BLOCKS = [
  { id: 1, name: 'Grass Block', top: '#59a637', side: '#7d5b3e', bottom: '#7d5b3e', sideTopTint: '#59a637' },
  { id: 2, name: 'Dirt', top: '#7d5b3e', side: '#7d5b3e', bottom: '#7d5b3e' },
  { id: 3, name: 'Stone', top: '#7d7d7d', side: '#7d7d7d', bottom: '#7d7d7d' },
  { id: 4, name: 'Cobblestone', top: '#686868', side: '#686868', bottom: '#686868', pattern: 'cobble' },
  { id: 5, name: 'Oak Planks', top: '#a8834f', side: '#a8834f', bottom: '#a8834f', pattern: 'planks' },
  { id: 6, name: 'Oak Log', top: '#b8945f', side: '#694e2c', bottom: '#b8945f', pattern: 'log' },
  { id: 7, name: 'Oak Leaves', top: '#3c7a26', side: '#3c7a26', bottom: '#3c7a26', transparent: false },
  { id: 8, name: 'Sand', top: '#dfd39a', side: '#dfd39a', bottom: '#dfd39a' },
  { id: 9, name: 'Bricks', top: '#94473c', side: '#94473c', bottom: '#94473c', pattern: 'bricks' }
];

// --- Procedural Minecraft Pixel Texture Generator ---
function createBlockTexture(hexColor, pattern = null, topBorderHex = null) {
  const size = 16;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = hexColor;
  ctx.fillRect(0, 0, size, size);

  // Subtle pixel noise for authentic Minecraft look
  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) {
      const shade = (Math.random() - 0.5) * 28;
      ctx.fillStyle = shade > 0 ? `rgba(255,255,255,${shade / 255})` : `rgba(0,0,0,${-shade / 255})`;
      ctx.fillRect(x, y, 1, 1);
    }
  }

  if (pattern === 'cobble') {
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(0, 4, 16, 1);
    ctx.fillRect(0, 10, 16, 1);
    ctx.fillRect(5, 0, 1, 4);
    ctx.fillRect(11, 4, 1, 6);
    ctx.fillRect(7, 10, 1, 6);
  } else if (pattern === 'planks') {
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    for (let y = 0; y < 16; y += 4) ctx.fillRect(0, y, 16, 1);
    ctx.fillRect(8, 0, 1, 4);
    ctx.fillRect(3, 4, 1, 4);
    ctx.fillRect(12, 8, 1, 4);
    ctx.fillRect(6, 12, 1, 4);
  } else if (pattern === 'bricks') {
    ctx.fillStyle = '#c9c2b8';
    for (let y = 0; y < 16; y += 4) ctx.fillRect(0, y, 16, 1);
    for (let y = 0; y < 16; y += 8) {
      ctx.fillRect(4, y, 1, 4);
      ctx.fillRect(12, y, 1, 4);
      ctx.fillRect(0, y + 4, 1, 4);
      ctx.fillRect(8, y + 4, 1, 4);
    }
  } else if (pattern === 'log') {
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(2, 0, 1, 16);
    ctx.fillRect(7, 0, 2, 16);
    ctx.fillRect(13, 0, 1, 16);
  }

  if (topBorderHex) {
    ctx.fillStyle = topBorderHex;
    ctx.fillRect(0, 0, size, 3);
    for (let x = 0; x < size; x++) {
      if (x % 2 === 0) ctx.fillRect(x, 3, 1, 1);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildBlockMaterials() {
  const materialsById = new Map();
  for (const b of BLOCKS) {
    const topMat = new THREE.MeshLambertMaterial({ map: createBlockTexture(b.top, b.pattern) });
    const sideMat = new THREE.MeshLambertMaterial({ map: createBlockTexture(b.side, b.pattern, b.sideTopTint) });
    const bottomMat = new THREE.MeshLambertMaterial({ map: createBlockTexture(b.bottom, b.pattern) });
    // BoxGeometry face order: +x, -x, +y, -y, +z, -z
    materialsById.set(b.id, [sideMat, sideMat, topMat, bottomMat, sideMat, sideMat]);
  }
  return materialsById;
}

// --- DOM Elements ---
const canvas = document.getElementById('game-canvas');
const crosshair = document.getElementById('crosshair');
const debugHud = document.getElementById('debug-hud');
const hudFps = document.getElementById('hud-fps');
const hudPos = document.getElementById('hud-pos');
const hudChunk = document.getElementById('hud-chunk');
const hudPing = document.getElementById('hud-ping');
const hudBlock = document.getElementById('hud-block');
const hotbarContainer = document.getElementById('hotbar-container');
const hotbarEl = document.getElementById('hotbar');
const chatContainer = document.getElementById('chat-container');
const chatMessages = document.getElementById('chat-messages');
const chatInputWrapper = document.getElementById('chat-input-wrapper');
const chatInput = document.getElementById('chat-input');

const connectionOverlay = document.getElementById('connection-overlay');
const inputUsername = document.getElementById('input-username');
const inputServer = document.getElementById('input-server');
const inputApi = document.getElementById('input-api');
const skinPreviewImg = document.getElementById('skin-preview-img');
const skinStatusTitle = document.getElementById('skin-status-title');
const skinStatusDesc = document.getElementById('skin-status-desc');
const connStatusMsg = document.getElementById('conn-status-msg');
const btnConnect = document.getElementById('btn-connect');

const pauseMenu = document.getElementById('pause-menu');
const btnResume = document.getElementById('btn-resume');
const btnDisconnect = document.getElementById('btn-disconnect');

// --- State ---
let appConfig = {
  proxyUrl: 'ws://localhost:8080',
  apiUrl: 'http://localhost:8080/api',
  version: '1.16.5',
  defaultUsername: 'Player',
  options: { fov: 75, mouseSensitivity: 0.002 }
};

let activeHotbarSlot = 0;
let isGameRunning = false;
let isChatOpen = false;
let isPointerLocked = false;
let pingValue = '--';
let worldSeedOffset = 0;

// --- Three.js Scene ---
const scene = new THREE.Scene();
scene.background = new THREE.Color('#78a7ff');
scene.fog = new THREE.FogExp2('#78a7ff', 0.012);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 200);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

const ambientLight = new THREE.AmbientLight(0xffffff, 0.72);
scene.add(ambientLight);

const sunLight = new THREE.DirectionalLight(0xfff5e0, 0.75);
sunLight.position.set(45, 90, 35);
scene.add(sunLight);

const blockMaterials = buildBlockMaterials();
const unitCubeGeo = new THREE.BoxGeometry(1, 1, 1);

// Selection wireframe
const outlineGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.005, 1.005, 1.005));
const outlineMat = new THREE.LineBasicMaterial({ color: 0x000000, linewidth: 2 });
const targetOutline = new THREE.LineSegments(outlineGeo, outlineMat);
targetOutline.visible = false;
scene.add(targetOutline);

// Voxel storage: key "x,y,z" -> { blockId, mesh }
const voxelMap = new Map();
const worldGroup = new THREE.Group();
scene.add(worldGroup);

function voxelKey(x, y, z) {
  return `${x},${y},${z}`;
}

function setVoxel(x, y, z, blockId) {
  const key = voxelKey(x, y, z);
  const existing = voxelMap.get(key);
  if (existing) {
    worldGroup.remove(existing.mesh);
    voxelMap.delete(key);
  }
  if (!blockId || blockId === 0) return;

  const mat = blockMaterials.get(blockId) || blockMaterials.get(3);
  const mesh = new THREE.Mesh(unitCubeGeo, mat);
  mesh.position.set(x + 0.5, y + 0.5, z + 0.5);
  mesh.userData = { vx: x, vy: y, vz: z, blockId };
  worldGroup.add(mesh);
  voxelMap.set(key, { blockId, mesh });
}

function getVoxel(x, y, z) {
  return voxelMap.get(voxelKey(x, y, z))?.blockId || 0;
}

function generateSpawnTerrain(centerX = 0, centerZ = 0, radius = 18) {
  // Clear old world
  while (worldGroup.children.length > 0) {
    worldGroup.remove(worldGroup.children[0]);
  }
  voxelMap.clear();

  for (let x = centerX - radius; x <= centerX + radius; x++) {
    for (let z = centerZ - radius; z <= centerZ + radius; z++) {
      // Smooth heightmap approximating diamond-square terrain
      const n =
        Math.sin((x + worldSeedOffset) * 0.14) * 2.2 +
        Math.cos((z - worldSeedOffset) * 0.14) * 2.2 +
        Math.sin((x + z) * 0.08) * 1.5;
      const surfaceY = Math.floor(62 + n);

      for (let y = surfaceY - 3; y <= surfaceY; y++) {
        if (y === surfaceY) {
          setVoxel(x, y, z, 1); // Grass
        } else if (y >= surfaceY - 2) {
          setVoxel(x, y, z, 2); // Dirt
        } else {
          setVoxel(x, y, z, 3); // Stone
        }
      }

      // Occasional oak tree
      if (Math.abs(x - centerX) > 3 && Math.abs(z - centerZ) > 3 && ((x * 73 + z * 151) & 127) === 7) {
        const trunkH = 4;
        for (let ty = 1; ty <= trunkH; ty++) {
          setVoxel(x, surfaceY + ty, z, 6);
        }
        for (let lx = -2; lx <= 2; lx++) {
          for (let lz = -2; lz <= 2; lz++) {
            for (let ly = trunkH - 1; ly <= trunkH + 1; ly++) {
              if (Math.abs(lx) + Math.abs(lz) + Math.abs(ly - trunkH) <= 3) {
                if (!(lx === 0 && lz === 0 && ly <= trunkH)) {
                  setVoxel(x + lx, surfaceY + ly, z + lz, 7);
                }
              }
            }
          }
        }
      }
    }
  }
}

// --- Player Physics & Controls ---
const player = {
  pos: new THREE.Vector3(0.5, 67, 0.5),
  vel: new THREE.Vector3(0, 0, 0),
  yaw: 0,
  pitch: 0,
  onGround: false,
  eyeHeight: 1.62
};

const keys = new Set();
let lastSyncTime = 0;

function renderHotbar() {
  hotbarEl.innerHTML = '';
  BLOCKS.forEach((b, idx) => {
    const slot = document.createElement('div');
    slot.className = `hotbar-slot ${idx === activeHotbarSlot ? 'active' : ''}`;
    slot.innerHTML = `
      <span class="slot-number">${idx + 1}</span>
      <div class="slot-block-preview" style="background: ${b.top}; border-bottom: 4px solid ${b.bottom};"></div>
      <span class="slot-name">${b.name}</span>
    `;
    hotbarEl.appendChild(slot);
  });
}

function selectHotbarSlot(index) {
  activeHotbarSlot = ((index % BLOCKS.length) + BLOCKS.length) % BLOCKS.length;
  renderHotbar();
  mcClient.sendHeldItem(activeHotbarSlot);
}

function appendChat(text, type = 'normal') {
  const msg = document.createElement('div');
  msg.className = `chat-msg ${type}`;
  msg.textContent = text;
  chatMessages.appendChild(msg);
  while (chatMessages.children.length > 25) {
    chatMessages.removeChild(chatMessages.firstChild);
  }
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

// --- Raycasting for Block Interaction ---
const raycaster = new THREE.Raycaster();
raycaster.far = 6.0;

function getTargetBlock() {
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  const intersects = raycaster.intersectObjects(worldGroup.children, false);
  if (intersects.length === 0) return null;
  const hit = intersects[0];
  return {
    vx: hit.object.userData.vx,
    vy: hit.object.userData.vy,
    vz: hit.object.userData.vz,
    blockId: hit.object.userData.blockId,
    normal: hit.face.normal
  };
}

function normalToMinecraftFace(normal) {
  if (normal.y < -0.5) return 0; // -Y (bottom)
  if (normal.y > 0.5) return 1;  // +Y (top)
  if (normal.z < -0.5) return 2; // -Z (north)
  if (normal.z > 0.5) return 3;  // +Z (south)
  if (normal.x < -0.5) return 4; // -X (west)
  return 5;                      // +X (east)
}

// --- Network & Asset API Integration ---
const mcClient = new MinecraftWebClient();

async function loadFrontendConfig() {
  try {
    const res = await fetch('/config.json', { cache: 'no-store' });
    if (res.ok) {
      const cfg = await res.json();
      appConfig = { ...appConfig, ...cfg };
    }
  } catch (err) {
    console.warn('Could not load /config.json, using defaults:', err.message);
  }

  const isLocal = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  const defaultProxy = isLocal
    ? appConfig.proxyUrl
    : appConfig.production?.proxyUrl || appConfig.proxyUrl;
  const defaultApi = isLocal
    ? appConfig.apiUrl
    : appConfig.production?.apiUrl || appConfig.apiUrl;

  inputServer.value = defaultProxy;
  inputApi.value = defaultApi;
  inputUsername.value = appConfig.defaultUsername || 'Player';

  if (appConfig.options?.fov) {
    camera.fov = appConfig.options.fov;
    camera.updateProjectionMatrix();
  }
}

let skinFetchTimer = null;
async function updateSkinPreview(username) {
  const apiBase = (inputApi.value || appConfig.apiUrl).replace(/\/+$/, '');
  const cleanUser = (username || 'Steve').trim();
  if (!cleanUser) return;

  skinStatusTitle.textContent = `Skin: ${cleanUser}`;
  skinStatusDesc.textContent = 'Querying TLauncher skin API...';

  try {
    const res = await fetch(`${apiBase}/skin/${encodeURIComponent(cleanUser)}`);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const skinUrl = data?.SKIN?.url;
    if (skinUrl) {
      skinPreviewImg.src = skinUrl;
      skinStatusDesc.textContent = 'Custom TLauncher skin loaded';
    } else {
      skinStatusDesc.textContent = 'No custom skin found (using Steve default)';
    }
  } catch (err) {
    skinStatusDesc.textContent = `Skin API unavailable (${err.message})`;
  }
}

inputUsername.addEventListener('input', () => {
  clearTimeout(skinFetchTimer);
  skinFetchTimer = setTimeout(() => updateSkinPreview(inputUsername.value), 450);
});

async function fetchVersionAssets(apiBase, version) {
  try {
    connStatusMsg.textContent = `Fetching Mojang asset manifest for ${version}...`;
    const res = await fetch(`${apiBase}/version/${encodeURIComponent(version)}`);
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.message || `HTTP ${res.status}`);
    }
    const meta = await res.json();
    console.log('[Assets] Mojang version metadata:', meta);
    appendChat(`Streamed Mojang asset manifest (${meta.version}, assetIndex ${meta.assetIndex?.id})`, 'system');
    return meta;
  } catch (err) {
    console.warn('[Assets] Version manifest fetch warning:', err.message);
    appendChat(`Asset CDN warning: ${err.message} (using procedural WebGL fallback)`, 'system');
    return null;
  }
}

// --- Minecraft Protocol Events ---
mcClient.on('ws_open', () => {
  connStatusMsg.textContent = 'WebSocket open — sending Minecraft 1.16.5 handshake...';
});

mcClient.on('login_success', ({ username }) => {
  connStatusMsg.textContent = `Authenticated as ${username}! Spawning world...`;
  appendChat(`Joined server as ${username}`, 'server');
});

mcClient.on('join_game', ({ entityId }) => {
  isGameRunning = true;
  connectionOverlay.style.display = 'none';
  crosshair.style.display = 'block';
  debugHud.style.display = 'block';
  hotbarContainer.style.display = 'flex';
  chatContainer.style.display = 'flex';
  btnConnect.disabled = false;

  generateSpawnTerrain(Math.floor(player.pos.x), Math.floor(player.pos.z));
  renderHotbar();
  appendChat(`Connected to flying-squid (Entity #${entityId})`, 'server');
  canvas.requestPointerLock?.();
});

mcClient.on('position', ({ x, y, z, yaw, pitch }) => {
  player.pos.set(x, y, z);
  player.vel.set(0, 0, 0);
  // Convert Minecraft degrees to Three.js radians
  player.yaw = THREE.MathUtils.degToRad(-yaw + 180);
  player.pitch = THREE.MathUtils.degToRad(-pitch);

  // Ensure terrain exists around server spawn point
  if (!getVoxel(Math.floor(x), Math.floor(y) - 2, Math.floor(z))) {
    generateSpawnTerrain(Math.floor(x), Math.floor(z));
  }
});

mcClient.on('chunk_data', ({ chunkX, chunkZ }) => {
  hudChunk.textContent = `Chunk: ${chunkX}, ${chunkZ} (streaming)`;
});

mcClient.on('block_change', ({ x, y, z, blockStateId }) => {
  if (blockStateId === 0) {
    setVoxel(x, y, z, 0);
  } else {
    setVoxel(x, y, z, (blockStateId % BLOCKS.length) + 1);
  }
});

mcClient.on('chat', (text) => {
  appendChat(text, 'normal');
});

mcClient.on('keep_alive', ({ pingMs }) => {
  pingValue = pingMs;
  hudPing.textContent = `Ping: ${pingMs} ms`;
});

mcClient.on('disconnect', (reason) => {
  appendChat(`Disconnected: ${reason}`, 'system');
  exitGameToMenu(`Disconnected: ${reason}`);
});

mcClient.on('close', ({ code, reason }) => {
  if (isGameRunning) {
    exitGameToMenu(`Connection closed (${code}${reason ? ': ' + reason : ''})`);
  } else {
    connStatusMsg.textContent = `Connection failed or closed (${code}). Check backend server.`;
    btnConnect.disabled = false;
  }
});

mcClient.on('error', () => {
  connStatusMsg.textContent = 'WebSocket connection error. Is the backend running?';
  btnConnect.disabled = false;
});

function exitGameToMenu(statusText = 'Disconnected') {
  isGameRunning = false;
  document.exitPointerLock?.();
  pauseMenu.style.display = 'none';
  crosshair.style.display = 'none';
  debugHud.style.display = 'none';
  hotbarContainer.style.display = 'none';
  chatContainer.style.display = 'none';
  connectionOverlay.style.display = 'flex';
  connStatusMsg.textContent = statusText;
  btnConnect.disabled = false;
}

btnConnect.addEventListener('click', async () => {
  const username = (inputUsername.value || 'Player').trim();
  const proxyUrl = (inputServer.value || appConfig.proxyUrl).trim();
  const apiUrl = (inputApi.value || appConfig.apiUrl).trim().replace(/\/+$/, '');

  btnConnect.disabled = true;
  connStatusMsg.textContent = 'Preparing connection...';

  await fetchVersionAssets(apiUrl, appConfig.version || '1.16.5');

  connStatusMsg.textContent = `Connecting to ${proxyUrl}...`;
  mcClient.connect(proxyUrl, username);
});

// --- Pointer Lock & Input Listeners ---
document.addEventListener('pointerlockchange', () => {
  isPointerLocked = document.pointerLockElement === canvas;
  if (isGameRunning && !isPointerLocked && !isChatOpen) {
    pauseMenu.style.display = 'flex';
  } else {
    pauseMenu.style.display = 'none';
  }
});

btnResume.addEventListener('click', () => {
  pauseMenu.style.display = 'none';
  canvas.requestPointerLock?.();
});

btnDisconnect.addEventListener('click', () => {
  mcClient.disconnect();
  exitGameToMenu('Disconnected by user');
});

document.addEventListener('mousemove', (e) => {
  if (!isGameRunning || !isPointerLocked || isChatOpen) return;
  const sens = appConfig.options?.mouseSensitivity || 0.002;
  player.yaw -= e.movementX * sens;
  player.pitch -= e.movementY * sens * (appConfig.options?.invertMouse ? -1 : 1);
  player.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, player.pitch));
});

canvas.addEventListener('mousedown', (e) => {
  if (!isGameRunning || isChatOpen) return;
  if (!isPointerLocked) {
    canvas.requestPointerLock?.();
    return;
  }

  const target = getTargetBlock();
  if (!target) return;

  if (e.button === 0) {
    // Left click: break block
    setVoxel(target.vx, target.vy, target.vz, 0);
    mcClient.sendBlockBreak(target.vx, target.vy, target.vz, normalToMinecraftFace(target.normal));
  } else if (e.button === 2) {
    // Right click: place block adjacent to normal
    const px = target.vx + Math.round(target.normal.x);
    const py = target.vy + Math.round(target.normal.y);
    const pz = target.vz + Math.round(target.normal.z);

    // Prevent placing inside player's body
    const playerBoxX = Math.floor(player.pos.x);
    const playerBoxZ = Math.floor(player.pos.z);
    const playerFootY = Math.floor(player.pos.y);
    if (px === playerBoxX && pz === playerBoxZ && (py === playerFootY || py === playerFootY + 1)) {
      return;
    }

    const chosenBlock = BLOCKS[activeHotbarSlot];
    setVoxel(px, py, pz, chosenBlock.id);
    mcClient.sendBlockPlace(target.vx, target.vy, target.vz, normalToMinecraftFace(target.normal));
  }
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('wheel', (e) => {
  if (!isGameRunning || isChatOpen) return;
  if (e.deltaY > 0) selectHotbarSlot(activeHotbarSlot + 1);
  else if (e.deltaY < 0) selectHotbarSlot(activeHotbarSlot - 1);
});

window.addEventListener('keydown', (e) => {
  if (!isGameRunning) return;

  if (isChatOpen) {
    if (e.key === 'Enter') {
      const msg = chatInput.value.trim();
      if (msg) {
        mcClient.sendChatMessage(msg);
      }
      chatInput.value = '';
      chatInputWrapper.style.display = 'none';
      isChatOpen = false;
      canvas.requestPointerLock?.();
    } else if (e.key === 'Escape') {
      chatInput.value = '';
      chatInputWrapper.style.display = 'none';
      isChatOpen = false;
      canvas.requestPointerLock?.();
    }
    return;
  }

  if (e.key === 't' || e.key === 'T' || e.key === '/') {
    e.preventDefault();
    isChatOpen = true;
    document.exitPointerLock?.();
    chatInputWrapper.style.display = 'block';
    chatInput.value = e.key === '/' ? '/' : '';
    chatInput.focus();
    return;
  }

  if (e.key >= '1' && e.key <= '9') {
    selectHotbarSlot(parseInt(e.key, 10) - 1);
  }

  keys.add(e.code);
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- Game Loop & Physics ---
let prevTime = performance.now();
let frames = 0;
let fpsTimer = 0;

function collidesAt(x, y, z) {
  const r = 0.28;
  const checkPoints = [
    [x - r, y, z - r],
    [x + r, y, z - r],
    [x - r, y, z + r],
    [x + r, y, z + r],
    [x - r, y + 1.5, z - r],
    [x + r, y + 1.5, z + r]
  ];
  for (const [cx, cy, cz] of checkPoints) {
    if (getVoxel(Math.floor(cx), Math.floor(cy), Math.floor(cz)) !== 0) {
      return true;
    }
  }
  return false;
}

function animate(now) {
  requestAnimationFrame(animate);

  const dt = Math.min(0.05, (now - prevTime) / 1000);
  prevTime = now;

  frames++;
  fpsTimer += dt;
  if (fpsTimer >= 0.5) {
    hudFps.textContent = `FPS: ${Math.round(frames / fpsTimer)}`;
    frames = 0;
    fpsTimer = 0;
  }

  if (isGameRunning) {
    // Movement direction
    const forward = new THREE.Vector3(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
    const right = new THREE.Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
    const move = new THREE.Vector3();

    if (!isChatOpen && isPointerLocked) {
      if (keys.has('KeyW')) move.add(forward);
      if (keys.has('KeyS')) move.sub(forward);
      if (keys.has('KeyD')) move.add(right);
      if (keys.has('KeyA')) move.sub(right);
    }

    if (move.lengthSq() > 0) move.normalize();
    const speed = keys.has('ShiftLeft') ? 3.2 : 5.4;

    const dx = move.x * speed * dt;
    const dz = move.z * speed * dt;

    // Gravity
    player.vel.y -= 24 * dt;
    if (!isChatOpen && isPointerLocked && keys.has('Space') && player.onGround) {
      player.vel.y = 8.2;
      player.onGround = false;
    }

    // X collision
    if (!collidesAt(player.pos.x + dx, player.pos.y, player.pos.z)) {
      player.pos.x += dx;
    }
    // Z collision
    if (!collidesAt(player.pos.x, player.pos.y, player.pos.z + dz)) {
      player.pos.z += dz;
    }
    // Y collision
    const dy = player.vel.y * dt;
    if (!collidesAt(player.pos.x, player.pos.y + dy, player.pos.z)) {
      player.pos.y += dy;
      player.onGround = false;
    } else {
      if (player.vel.y < 0) player.onGround = true;
      player.vel.y = 0;
    }

    // Safety floor respawn if fallen out of generated chunk bounds
    if (player.pos.y < 0) {
      player.pos.set(0.5, 72, 0.5);
      player.vel.set(0, 0, 0);
    }

    // Sync camera
    camera.position.set(player.pos.x, player.pos.y + player.eyeHeight, player.pos.z);
    const euler = new THREE.Euler(player.pitch, player.yaw, 0, 'YXZ');
    camera.quaternion.setFromEuler(euler);

    // Update target block wireframe
    const target = getTargetBlock();
    if (target) {
      targetOutline.visible = true;
      targetOutline.position.set(target.vx + 0.5, target.vy + 0.5, target.vz + 0.5);
      const bInfo = BLOCKS.find((b) => b.id === target.blockId);
      hudBlock.textContent = `Looking at: ${bInfo ? bInfo.name : 'Block'} (${target.vx}, ${target.vy}, ${target.vz})`;
    } else {
      targetOutline.visible = false;
      hudBlock.textContent = 'Looking at: None';
    }

    // Update HUD coordinates
    hudPos.textContent = `XYZ: ${player.pos.x.toFixed(2)} / ${player.pos.y.toFixed(2)} / ${player.pos.z.toFixed(2)}`;
    hudChunk.textContent = `Chunk: ${Math.floor(player.pos.x / 16)}, ${Math.floor(player.pos.z / 16)}`;

    // Sync position to flying-squid every 100ms
    if (now - lastSyncTime > 100 && mcClient.state === STATE.PLAY) {
      lastSyncTime = now;
      const mcYaw = THREE.MathUtils.radToDeg(-player.yaw) + 180;
      const mcPitch = THREE.MathUtils.radToDeg(-player.pitch);
      mcClient.sendPositionAndRotation(player.pos.x, player.pos.y, player.pos.z, mcYaw, mcPitch, player.onGround);
    }
  } else {
    // Gentle camera orbit on login screen
    const t = now * 0.0002;
    camera.position.set(Math.cos(t) * 20, 74, Math.sin(t) * 20);
    camera.lookAt(0, 62, 0);
  }

  renderer.render(scene, camera);
}

// --- Bootstrap ---
generateSpawnTerrain(0, 0, 14);
loadFrontendConfig().then(() => {
  updateSkinPreview(inputUsername.value);
});
requestAnimationFrame(animate);
