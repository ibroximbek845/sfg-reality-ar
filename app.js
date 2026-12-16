// ===== 3D MODELS CONFIG (Upload .glb files to GitHub models/ folder or paste direct URLs here!) =====
const MODEL_PATHS = {
  m4: 'models/m4a1.glb',
  ak: 'models/ak47.glb',
  awp: 'models/awp.glb',
  medkit: 'models/medkit.glb',
  grenade: 'models/grenade.glb'
};

// ===== GAME STATE =====
const state = {
  id: 'P-' + Math.random().toString(36).slice(2, 7).toUpperCase(),
  name: 'Ghost01',
  team: 'SF',
  hp: 100,
  ep: 100,
  alive: true,
  isHost: false,
  isSolo: false,
  inMatch: false,
  roomCode: '',
  lat: 0, lon: 0, heading: 0, pitch: 0,
  indoorMode: false,
  aiming: false,
  aimingGrenade: false,
  nadeThrowDist: 12,
  isHealing: false,
  lastShotAt: 0,
  weaponIdx: 0,
  weapons: [
    { id: 'm4', name: 'M4A1', auto: true, fireRate: 110, mag: 30, maxMag: 30, reserve: 90, bodyDmg: 32, headDmg: 100, zoom: 1.25 },
    { id: 'ak', name: 'AK-47', auto: true, fireRate: 145, mag: 30, maxMag: 30, reserve: 90, bodyDmg: 42, headDmg: 100, zoom: 1.2 },
    { id: 'awp', name: 'AWP', auto: false, fireRate: 1500, mag: 5, maxMag: 5, reserve: 20, bodyDmg: 90, headDmg: 100, zoom: 2.3 }
  ],
  grenades: 2, flashes: 2, medkits: 2,
  scores: { SF: 0, TR: 0 },
  equippedSkin: 'Standard Soldier',
  unlockedSkins: ['Standard Soldier'],
  players: {},
  activeGrenades: [],
  landmarks: null,
  startTime: 0
};

const SHOP_SKINS = [
  { id: 'Standard Soldier', name: 'Standard Soldier', code: 'FREE' },
  { id: 'Ghost Skull Mask', name: 'Ghost Skull Mask (Code: GHOST77)', code: 'GHOST77' },
  { id: 'Golden Tactical VIP', name: 'Golden Weapons & VIP (Code: VIP2025)', code: 'VIP2025' }
];

let mqttClient = null, roomTopic = '';
let poseAI = null, aiBusy = false, audioCtx = null, noiseBuffer = null;
let fireInterval = null, healTimer = null, heartbeatTimer = null;

// Three.js 3D models
let threeScene, threeCamera, threeRenderer, weaponRig, medkitGroup, muzzleFlash;
let weaponMeshes = [], threeNades = [], threeExplosions = [], gunRecoil = 0;

// DOM
const lobbyScreen = document.getElementById('lobby-screen');
const roomScreen = document.getElementById('room-screen');
const gameScreen = document.getElementById('game-screen');
const lobbyStatus = document.getElementById('lobby-status');
const netBadge = document.getElementById('net-badge');
const video = document.getElementById('camera-video');
const threeCanvas = document.getElementById('three-canvas');
const arCanvas = document.getElementById('ar-canvas');
const arCtx = arCanvas.getContext('2d');
const radarCanvas = document.getElementById('radar-canvas');
const radarCtx = radarCanvas.getContext('2d');
const specRadarCanvas = document.getElementById('spec-radar-canvas');
const specRadarCtx = specRadarCanvas.getContext('2d');

setTimeout(() => {
  const sp = document.getElementById('splash-screen');
  if (sp) { sp.style.opacity = '0'; setTimeout(() => sp.remove(), 500); }
}, 1400);

// ===== INTERNET MULTIPLAYER =====
function connectInternetServer() {
  if (typeof mqtt === 'undefined') { netBadge.textContent = 'SERVER: Offline'; return; }
  mqttClient = mqtt.connect('wss://broker.emqx.io:8084/mqtt', {
    clientId: 'sfg_' + state.id + '_' + Date.now(), clean: true, reconnectPeriod: 2000
  });
  mqttClient.on('connect', () => { netBadge.textContent = 'SERVER: Online'; netBadge.style.color = '#4ade80'; });
  mqttClient.on('error', () => { netBadge.textContent = 'SERVER: Reconnecting...'; netBadge.style.color = '#fbbf24'; });
  mqttClient.on('message', (topic, payload) => {
    try { handleNetMessage(JSON.parse(payload.toString())); } catch (e) {}
  });
}
connectInternetServer();

function sendNet(msg) {
  if (state.isSolo || !mqttClient || !mqttClient.connected || !roomTopic) return;
  mqttClient.publish(roomTopic, JSON.stringify({ ...msg, senderId: state.id }));
}

// ===== AUDIO ENGINE =====
function initAudio() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const bufSize = audioCtx.sampleRate * 0.6;
    noiseBuffer = audioCtx.createBuffer(1, bufSize, audioCtx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
}

function playSound(type) {
  try {
    initAudio();
    const now = audioCtx.currentTime;
    if (type === 'm4' || type === 'ak' || type === 'awp' || type === 'explosion') {
      const noise = audioCtx.createBufferSource(); noise.buffer = noiseBuffer;
      const filter = audioCtx.createBiquadFilter(), gain = audioCtx.createGain();
      if (type === 'm4') {
        filter.type = 'bandpass'; filter.frequency.setValueAtTime(1200, now);
        gain.gain.setValueAtTime(0.65, now); gain.gain.exponentialRampToValueAtTime(0.01, now + 0.12);
        noise.connect(filter); filter.connect(gain); gain.connect(audioCtx.destination);
        noise.start(now); noise.stop(now + 0.13);
      } else if (type === 'ak') {
        filter.type = 'lowpass'; filter.frequency.setValueAtTime(1500, now);
        gain.gain.setValueAtTime(0.8, now); gain.gain.exponentialRampToValueAtTime(0.01, now + 0.16);
        noise.connect(filter); filter.connect(gain); gain.connect(audioCtx.destination);
        noise.start(now); noise.stop(now + 0.17);
      } else if (type === 'awp') {
        filter.type = 'lowpass'; filter.frequency.setValueAtTime(2000, now);
        filter.frequency.exponentialRampToValueAtTime(160, now + 0.5);
        gain.gain.setValueAtTime(1.0, now); gain.gain.exponentialRampToValueAtTime(0.01, now + 0.52);
        noise.connect(filter); filter.connect(gain); gain.connect(audioCtx.destination);
        noise.start(now); noise.stop(now + 0.54);
      } else {
        filter.type = 'lowpass'; filter.frequency.setValueAtTime(380, now);
        gain.gain.setValueAtTime(1.0, now); gain.gain.exponentialRampToValueAtTime(0.01, now + 0.65);
        noise.connect(filter); filter.connect(gain); gain.connect(audioCtx.destination);
        noise.start(now); noise.stop(now + 0.68);
      }
    } else if (type === 'kill' || type === 'headshot') {
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(type === 'headshot' ? 1200 : 780, now);
      osc.frequency.setValueAtTime(type === 'headshot' ? 1750 : 1100, now + 0.08);
      gain.gain.setValueAtTime(0.35, now); gain.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(now); osc.stop(now + 0.25);
    } else if (type === 'reload' || type === 'heal') {
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
      osc.type = 'sine'; osc.frequency.setValueAtTime(type === 'heal' ? 650 : 420, now);
      gain.gain.setValueAtTime(0.18, now); gain.gain.exponentialRampToValueAtTime(0.01, now + 0.1);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(now); osc.stop(now + 0.11);
    }
  } catch (e) {}
}

// ===== LOBBY, ROOM & JOIN SYNC FIX =====
document.querySelectorAll('.team-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.team-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.team = btn.dataset.team;
  });
});

function renderShop() {
  const list = document.getElementById('shop-items'); list.innerHTML = '';
  SHOP_SKINS.forEach(item => {
    const unlocked = state.unlockedSkins.includes(item.id);
    const div = document.createElement('div'); div.className = 'shop-item';
    div.innerHTML = `<span>${item.name}</span><button class="${unlocked ? 'btn-accent' : 'btn-secondary'}" style="width:auto;padding:5px 10px;" ${!unlocked ? 'disabled' : ''}>${state.equippedSkin === item.id ? 'EQUIPPED' : (unlocked ? 'EQUIP' : 'LOCKED')}</button>`;
    if (unlocked) div.querySelector('button').onclick = () => { state.equippedSkin = item.id; document.getElementById('equipped-label').textContent = item.id; renderShop(); };
    list.appendChild(div);
  });
}
document.getElementById('open-shop-btn').onclick = () => { renderShop(); document.getElementById('shop-modal').classList.remove('hidden'); };
document.getElementById('close-shop-btn').onclick = () => document.getElementById('shop-modal').classList.add('hidden');
document.getElementById('redeem-btn').onclick = () => {
  const code = document.getElementById('promo-input').value.trim().toUpperCase();
  const match = SHOP_SKINS.find(s => s.code === code);
  if (match) {
    if (!state.unlockedSkins.includes(match.id)) state.unlockedSkins.push(match.id);
    state.equippedSkin = match.id; document.getElementById('equipped-label').textContent = match.id;
    renderShop(); alert('Unlocked: ' + match.id);
  } else alert('Invalid code! Try GHOST77 or VIP2025');
};

function enterRoomLobby(code, isHost) {
  if (!mqttClient || !mqttClient.connected) { lobbyStatus.textContent = 'Wait 2s for SERVER: Online!'; return; }
  state.name = document.getElementById('player-name').value.trim() || 'Soldier';
  state.roomCode = code; state.isHost = isHost; state.isSolo = false; state.inMatch = false;
  roomTopic = `sfg-reality-ops/v3/room/${code}`;
  mqttClient.subscribe(roomTopic);

  lobbyScreen.classList.remove('active');
  roomScreen.classList.add('active');
  document.getElementById('display-room-code').textContent = code;
  document.getElementById('start-match-btn').classList.toggle('hidden', !isHost);
  document.getElementById('waiting-host-msg').classList.toggle('hidden', isHost);

  publishMyPresence();
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(publishMyPresence, 500);
}

function publishMyPresence() {
  const me = {
    id: state.id, name: state.name, team: state.team, hp: state.hp,
    alive: state.alive, lat: state.lat, lon: state.lon, heading: state.heading, lastSeen: Date.now()
  };
  state.players[state.id] = me;
  if (roomScreen.classList.contains('active')) renderRoomPlayers();

  // Host continuously broadcasts matchStarted & scores so late joiners NEVER get stuck!
  const payload = { type: 'presence', player: me };
  if (state.isHost) {
    payload.matchStarted = state.inMatch;
    payload.scores = state.scores;
  }
  sendNet(payload);
}

function renderRoomPlayers() {
  const sfList = document.getElementById('list-sf'), trList = document.getElementById('list-tr');
  sfList.innerHTML = ''; trList.innerHTML = '';
  const now = Date.now();
  Object.values(state.players).forEach(p => {
    if (now - (p.lastSeen || now) > 8000) return;
    const row = document.createElement('div'); row.className = 'rm-player';
    row.innerHTML = `<span>${p.name}</span><span style="color:#94a3b8;font-size:10px;">${p.id === state.id ? 'YOU' : p.id}</span>`;
    if (p.team === 'SF') sfList.appendChild(row); else trList.appendChild(row);
  });
}

document.getElementById('host-btn').onclick = () => {
  const custom = document.getElementById('create-code-input').value.trim().toUpperCase();
  enterRoomLobby(custom || String(Math.floor(1000 + Math.random() * 9000)), true);
};
document.getElementById('join-btn').onclick = () => {
  const code = document.getElementById('join-code-input').value.trim().toUpperCase();
  if (!code) { lobbyStatus.textContent = 'Enter Room Code!'; return; }
  enterRoomLobby(code, false);
};
document.getElementById('switch-team-room').onclick = () => { state.team = state.team === 'SF' ? 'TR' : 'SF'; publishMyPresence(); };
document.getElementById('leave-room-btn').onclick = () => {
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  if (mqttClient && roomTopic) mqttClient.unsubscribe(roomTopic);
  state.players = {}; state.inMatch = false;
  roomScreen.classList.remove('active'); lobbyScreen.classList.add('active');
};
document.getElementById('start-match-btn').onclick = () => {
  requestLandscapeNow();
  state.inMatch = true;
  sendNet({ type: 'start_match', scores: state.scores });
  startGame();
};
document.getElementById('solo-btn').onclick = () => {
  requestLandscapeNow();
  state.name = document.getElementById('player-name').value.trim() || 'Ghost01';
  state.isSolo = true; state.isHost = true; state.roomCode = 'SOLO';
  startGame();
};

function handleNetMessage(data) {
  if (data.senderId === state.id) return;

  if (data.type === 'presence') {
    data.player.lastSeen = Date.now();
    state.players[data.player.id] = data.player;
    if (roomScreen.classList.contains('active')) renderRoomPlayers();
    if (data.scores) { state.scores = data.scores; updateScoreboard(); }
    // Late join auto-enter!
    if (data.matchStarted && !state.inMatch && roomScreen.classList.contains('active')) {
      requestLandscapeNow();
      startGame();
    }
  } else if (data.type === 'start_match') {
    if (data.scores) state.scores = data.scores;
    if (!state.inMatch) { requestLandscapeNow(); startGame(); }
  } else if (data.type === 'hit') {
    if (data.targetId === state.id) applyDamage(data.dmg, data.shooterName, data.shooterTeam, data.isHeadshot);
    addKillfeed(`${data.shooterName} HIT ${data.targetName} (-${data.dmg})`);
  } else if (data.type === 'kill') {
    state.scores[data.killerTeam] = (state.scores[data.killerTeam] || 0) + 1;
    updateScoreboard(); playSound('kill');
    addKillfeed(`[ELIMINATED] ${data.killerName} > ${data.victimName}`);
  } else if (data.type === 'grenade') {
    state.activeGrenades.push(data.grenade);
    spawn3DGrenade(data.grenade.dist || 12);
    addKillfeed(`[FRAG] ${data.grenade.ownerName} threw a Grenade!`);
  } else if (data.type === 'flash') {
    triggerFlashbangEffect();
  }
}

// ===== START MATCH =====
function requestLandscapeNow() {
  try {
    if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
    if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape');
  } catch (e) {}
}

let gameLoopStarted = false;
async function startGame() {
  if (gameLoopStarted) return;
  gameLoopStarted = true;
  state.inMatch = true;
  state.startTime = Date.now();
  lobbyScreen.classList.remove('active');
  roomScreen.classList.remove('active');
  gameScreen.classList.add('active');

  document.getElementById('hud-room').textContent = state.isSolo ? 'SOLO' : `ROOM ${state.roomCode}`;
  document.getElementById('hud-team-name').textContent = `${state.team} | ${state.name}`;
  updateHud(); updateScoreboard(); checkOrientation();
  window.addEventListener('resize', checkOrientation);

  initThreeJS();
  await initCamera();
  initSensors();
  initAI();
  requestAnimationFrame(gameLoop);

  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => {
    const sec = Math.floor((Date.now() - state.startTime) / 1000);
    document.getElementById('match-timer').textContent = `${String(Math.floor(sec/60)).padStart(2,'0')}:${String(sec%60).padStart(2,'0')}`;
    if (!state.isSolo) publishMyPresence();
  }, 250);
}

function checkOrientation() {
  document.getElementById('rotate-warning').classList.toggle('hidden', window.innerWidth >= window.innerHeight);
}

// ===== 3D ENGINE + .GLB MODEL LOADER =====
function initThreeJS() {
  if (typeof THREE === 'undefined') return;
  threeScene = new THREE.Scene();
  threeCamera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.05, 60);
  threeRenderer = new THREE.WebGLRenderer({ canvas: threeCanvas, alpha: true, antialias: true });
  threeRenderer.setSize(window.innerWidth, window.innerHeight);
  threeRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  threeScene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 1.4));
  const frontLight = new THREE.DirectionalLight(0xfff7ed, 1.8); frontLight.position.set(-2, 3, 4);
  const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.8); rimLight.position.set(3, 1, -2);
  threeScene.add(frontLight, rimLight);

  weaponRig = new THREE.Group();
  const isGold = state.equippedSkin.includes('Golden');
  const steel = new THREE.MeshStandardMaterial({ color: isGold ? 0xf59e0b : 0x64748b, metalness: 0.8, roughness: 0.28 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.7, roughness: 0.35 });
  const tanBody = new THREE.MeshStandardMaterial({ color: isGold ? 0xd97706 : 0xc29b61, metalness: 0.25, roughness: 0.55 });
  const akWood = new THREE.MeshStandardMaterial({ color: 0xb45309, metalness: 0.15, roughness: 0.6 });
  const awpGreen = new THREE.MeshStandardMaterial({ color: 0x16a34a, metalness: 0.25, roughness: 0.45 });
  const glassMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 });

  // Built-in fallbacks (replaced automatically if .glb uploaded to models/)
  const m4 = new THREE.Group();
  m4.add(
    new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.09, 0.42), steel),
    Object.assign(new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.065, 0.32), tanBody), { position: new THREE.Vector3(0, 0.008, -0.34) }),
    Object.assign(new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.28, 12), darkMetal), { rotation: new THREE.Euler(Math.PI/2,0,0), position: new THREE.Vector3(0, 0.012, -0.58) }),
    Object.assign(new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.18, 12), darkMetal), { rotation: new THREE.Euler(Math.PI/2,0,0), position: new THREE.Vector3(0, 0.012, -0.74) }),
    Object.assign(new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.045, 0.08), darkMetal), { position: new THREE.Vector3(0, 0.07, 0.02) }),
    Object.assign(new THREE.Mesh(new THREE.SphereGeometry(0.0045, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff2222 })), { position: new THREE.Vector3(0, 0.075, 0.02) })
  );

  const ak = new THREE.Group();
  ak.add(
    new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.085, 0.42), steel),
    Object.assign(new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.068, 0.28), akWood), { position: new THREE.Vector3(0, 0.005, -0.32) }),
    Object.assign(new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.36, 12), darkMetal), { rotation: new THREE.Euler(Math.PI/2,0,0), position: new THREE.Vector3(0, 0.015, -0.58) }),
    Object.assign(new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.16, 0.075), akWood), { rotation: new THREE.Euler(0.35,0,0), position: new THREE.Vector3(0, -0.11, -0.06) })
  );
  ak.visible = false;

  const awp = new THREE.Group();
  awp.add(
    new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.095, 0.54), awpGreen),
    Object.assign(new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.65, 12), steel), { rotation: new THREE.Euler(Math.PI/2,0,0), position: new THREE.Vector3(0, 0.02, -0.55) }),
    Object.assign(new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.022, 0.34, 14), darkMetal), { rotation: new THREE.Euler(Math.PI/2,0,0), position: new THREE.Vector3(0, 0.09, -0.05) }),
    Object.assign(new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.04, 14), glassMat), { rotation: new THREE.Euler(Math.PI/2,0,0), position: new THREE.Vector3(0, 0.09, -0.22) })
  );
  awp.visible = false;

  weaponMeshes = [m4, ak, awp];
  muzzleFlash = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.3, 6), new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.95 }));
  muzzleFlash.rotation.x = -Math.PI/2; muzzleFlash.position.set(0, 0.015, -0.88); muzzleFlash.visible = false;

  weaponRig.add(m4, ak, awp, muzzleFlash);
  weaponRig.position.set(0.24, -0.22, -0.52);
  threeScene.add(weaponRig);

  medkitGroup = new THREE.Group();
  const medBox = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.15, 0.09), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 }));
  const crossMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  medkitGroup.add(medBox, new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.03, 0.095), crossMat), new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.09, 0.095), crossMat));
  medkitGroup.position.set(0, -0.06, -0.45); medkitGroup.visible = false;
  threeScene.add(medkitGroup);

  // Auto-Load Real .glb Models if placed in models/
  if (THREE.GLTFLoader) {
    const loader = new THREE.GLTFLoader();
    ['m4', 'ak', 'awp'].forEach((key, idx) => {
      loader.load(MODEL_PATHS[key], gltf => {
        const model = gltf.scene;
        model.scale.set(0.25, 0.25, 0.25);
        model.visible = (state.weaponIdx === idx);
        weaponRig.remove(weaponMeshes[idx]);
        weaponMeshes[idx] = model;
        weaponRig.add(model);
      }, undefined, () => {});
    });
    loader.load(MODEL_PATHS.medkit, gltf => {
      medkitGroup.clear();
      gltf.scene.scale.set(0.2, 0.2, 0.2);
      medkitGroup.add(gltf.scene);
    }, undefined, () => {});
  }
}

function spawn3DGrenade(distMeters) {
  if (!threeScene) return;
  const gMesh = new THREE.Mesh(new THREE.SphereGeometry(0.07, 14, 14), new THREE.MeshStandardMaterial({ color: 0x4d7c0f, metalness: 0.5 }));
  gMesh.position.set(0.15, -0.15, -0.4);
  threeScene.add(gMesh);
  threeNades.push({ mesh: gMesh, vy: 0.065 + (distMeters * 0.002), vz: -(0.12 + distMeters * 0.008), life: 75 });
}

function spawn3DExplosion() {
  if (!threeScene) return;
  const fire = new THREE.Mesh(new THREE.SphereGeometry(0.45, 16, 16), new THREE.MeshBasicMaterial({ color: 0xff5500, transparent: true, opacity: 0.9 }));
  fire.position.set(0, -0.1, -4.5);
  threeScene.add(fire);
  threeExplosions.push({ mesh: fire, life: 22 });
}

async function initCamera() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    video.srcObject = stream; await video.play();
  } catch (e) { alert('Camera blocked! Close floating windows and allow Camera.'); }
}

function initSensors() {
  if (navigator.geolocation) {
    navigator.geolocation.watchPosition(
      pos => { state.lat = pos.coords.latitude; state.lon = pos.coords.longitude; document.getElementById('gps-info').textContent = `±${Math.round(pos.coords.accuracy)}m`; },
      () => { document.getElementById('gps-info').textContent = 'Indoor'; },
      { enableHighAccuracy: true, maximumAge: 1000 }
    );
  }
  const onOrient = e => {
    if (typeof e.webkitCompassHeading === 'number') state.heading = e.webkitCompassHeading;
    else if (e.alpha !== null) state.heading = (360 - e.alpha) % 360;
    if (typeof e.beta === 'number') state.pitch = e.beta;
    const dirs = ['N','NE','E','SE','S','SW','W','NW'];
    document.getElementById('compass-text').textContent = `${dirs[Math.round(state.heading / 45) % 8]} ${Math.round(state.heading)}°`;
  };
  window.addEventListener('deviceorientationabsolute', onOrient);
  window.addEventListener('deviceorientation', onOrient);
}

function initAI() {
  const aiEl = document.getElementById('ai-status');
  try {
    if (typeof Pose === 'undefined') { aiEl.textContent = 'AI: Off'; return; }
    poseAI = new Pose({ locateFile: f => `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${f}` });
    poseAI.setOptions({ modelComplexity: 0, smoothLandmarks: true, minDetectionConfidence: 0.45, minTrackingConfidence: 0.45 });
    poseAI.onResults(res => { state.landmarks = res.poseLandmarks || null; aiBusy = false; aiEl.textContent = 'AI Vision: ACTIVE'; });
    aiEl.textContent = 'AI: Ready';
  } catch (e) { aiEl.textContent = 'AI: Off'; }
}

// ===== GEO MATH =====
function haversineMeters(lat1, lon1, lat2, lon2) {
  if (!lat1 || !lat2) return 9999;
  const R = 6371000, dLat = (lat2-lat1)*Math.PI/180, dLon = (lon2-lon1)*Math.PI/180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLon/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}
function bearingDegrees(lat1, lon1, lat2, lon2) {
  const y = Math.sin((lon2-lon1)*Math.PI/180)*Math.cos(lat2*Math.PI/180);
  const x = Math.cos(lat1*Math.PI/180)*Math.sin(lat2*Math.PI/180) - Math.sin(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.cos((lon2-lon1)*Math.PI/180);
  return (Math.atan2(y, x)*180/Math.PI + 360) % 360;
}
function projectPoint(lat, lon, headingDeg, distMeters) {
  const R = 6371000, brng = headingDeg*Math.PI/180, lat1 = lat*Math.PI/180, lon1 = lon*Math.PI/180;
  const lat2 = Math.asin(Math.sin(lat1)*Math.cos(distMeters/R) + Math.cos(lat1)*Math.sin(distMeters/R)*Math.cos(brng));
  const lon2 = lon1 + Math.atan2(Math.sin(brng)*Math.sin(distMeters/R)*Math.cos(lat1), Math.cos(distMeters/R)-Math.sin(lat1)*Math.sin(lat2));
  return { lat: lat2*180/Math.PI, lon: lon2*180/Math.PI };
}
function angleDiff(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }

// ===== MAIN LOOP =====
let frameCount = 0;
async function gameLoop() {
  arCanvas.width = window.innerWidth; arCanvas.height = window.innerHeight;
  arCtx.clearRect(0, 0, arCanvas.width, arCanvas.height);

  if (threeRenderer && threeCamera && weaponRig) {
    if (threeCanvas.width !== window.innerWidth || threeCanvas.height !== window.innerHeight) {
      threeCamera.aspect = window.innerWidth / window.innerHeight; threeCamera.updateProjectionMatrix();
      threeRenderer.setSize(window.innerWidth, window.innerHeight);
    }
    const isAwpScope = state.aiming && state.weaponIdx === 2;
    weaponRig.visible = !state.isHealing && !isAwpScope;
    medkitGroup.visible = state.isHealing;
    if (state.isHealing) medkitGroup.rotation.y += 0.03;

    const targetX = state.aiming ? 0 : 0.24, targetY = state.aiming ? -0.095 : -0.22, targetZ = state.aiming ? -0.35 : -0.52;
    weaponRig.position.x += (targetX - weaponRig.position.x) * 0.25;
    weaponRig.position.y += (targetY + Math.sin(Date.now()*0.003)*0.0035 - weaponRig.position.y) * 0.25;
    weaponRig.position.z += (targetZ + gunRecoil - weaponRig.position.z) * 0.28;
    weaponRig.rotation.x = gunRecoil * 0.9; gunRecoil *= 0.76;

    for (let i = threeNades.length - 1; i >= 0; i--) {
      const n = threeNades[i]; n.mesh.position.y += n.vy; n.mesh.position.z += n.vz; n.vy -= 0.004; n.life--;
      if (n.life <= 0) { threeScene.remove(n.mesh); threeNades.splice(i, 1); }
    }
    for (let i = threeExplosions.length - 1; i >= 0; i--) {
      const ex = threeExplosions[i]; ex.mesh.scale.multiplyScalar(1.12); ex.mesh.material.opacity *= 0.86; ex.life--;
      if (ex.life <= 0) { threeScene.remove(ex.mesh); threeExplosions.splice(i, 1); }
    }
    threeRenderer.render(threeScene, threeCamera);
  }

  frameCount++;
  if (poseAI && !aiBusy && video.readyState >= 2 && frameCount % 2 === 0) {
    aiBusy = true; poseAI.send({ image: video }).catch(() => { aiBusy = false; });
  }

  drawHitboxes();
  if (state.aimingGrenade) drawFreeFireGrenadeArc();
  processGrenades();
  drawRadar(radarCtx, radarCanvas.width, radarCanvas.height);
  if (!document.getElementById('spectator-panel').classList.contains('hidden')) {
    drawRadar(specRadarCtx, specRadarCanvas.width, specRadarCanvas.height); updateTeammateList();
  }
  requestAnimationFrame(gameLoop);
}

function drawFreeFireGrenadeArc() {
  const tilt = Math.max(-25, Math.min(35, state.pitch || 0));
  state.nadeThrowDist = Math.round(14 + tilt * 0.25);
  const w = arCanvas.width, h = arCanvas.height;
  const startX = w * 0.72, startY = h * 0.85;
  const endX = w * 0.5, endY = h * (0.68 - (state.nadeThrowDist - 6) * 0.012);
  const ctrlX = w * 0.62, ctrlY = endY - h * 0.24;

  arCtx.save();
  arCtx.strokeStyle = 'rgba(239, 68, 68, 0.92)'; arCtx.lineWidth = 4; arCtx.setLineDash([10, 8]);
  arCtx.beginPath(); arCtx.moveTo(startX, startY); arCtx.quadraticCurveTo(ctrlX, ctrlY, endX, endY); arCtx.stroke();
  arCtx.setLineDash([]);

  arCtx.strokeStyle = '#ef4444'; arCtx.fillStyle = 'rgba(239, 68, 68, 0.28)'; arCtx.lineWidth = 3;
  arCtx.beginPath(); arCtx.ellipse(endX, endY, 44, 18, 0, 0, Math.PI * 2); arCtx.fill(); arCtx.stroke();

  arCtx.fillStyle = '#fef08a'; arCtx.font = 'bold 12px Arial'; arCtx.textAlign = 'center';
  arCtx.fillText(`TARGET: ${state.nadeThrowDist}m (RELEASE)`, endX, endY - 24);
  arCtx.restore();
}

function normToScreen(nx, ny) {
  const vw = video.videoWidth || 1280, vh = video.videoHeight || 720, cw = arCanvas.width, ch = arCanvas.height;
  const scale = Math.max(cw / vw, ch / vh);
  return { x: (nx * vw)*scale + (cw - vw*scale)/2, y: (ny * vh)*scale + (ch - vh*scale)/2 };
}

function getActiveBoxes() {
  const lm = state.landmarks;
  if (!lm || !lm[0] || lm[0].visibility < 0.4) return null;
  const nose = normToScreen(lm[0].x, lm[0].y), lSh = lm[11], rSh = lm[12], lHip = lm[23], rHip = lm[24];
  let shW = 80;
  if (lSh.visibility > 0.35 && rSh.visibility > 0.35) shW = Math.max(35, Math.abs(normToScreen(lSh.x, lSh.y).x - normToScreen(rSh.x, rSh.y).x));
  const headR = shW * 0.42;
  const headBox = { x: nose.x - headR, y: nose.y - headR, w: headR * 2, h: headR * 2 };
  const bodyTop = nose.y + headR;
  let bodyBottom = bodyTop + shW * 1.6;
  if (lHip.visibility > 0.3 && rHip.visibility > 0.3) bodyBottom = Math.max(bodyTop + 40, normToScreen(lHip.x, lHip.y).y + 25);
  return { headBox, bodyBox: { x: nose.x - shW * 0.65, y: bodyTop, w: shW * 1.3, h: bodyBottom - bodyTop } };
}

function drawHitboxes() {
  const boxes = getActiveBoxes();
  if (!boxes) return;
  arCtx.strokeStyle = 'rgba(239, 68, 68, 0.7)'; arCtx.lineWidth = 1.5;
  arCtx.strokeRect(boxes.headBox.x, boxes.headBox.y, boxes.headBox.w, boxes.headBox.h);
  arCtx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
  arCtx.strokeRect(boxes.bodyBox.x, boxes.bodyBox.y, boxes.bodyBox.w, boxes.bodyBox.h);
}

function spawnDamagePop(dmg, isHead) {
  const el = document.createElement('div');
  el.className = 'dmg-pop' + (isHead ? ' head' : '');
  el.textContent = isHead ? `${dmg} HEAD` : `${dmg}`;
  el.style.left = (window.innerWidth / 2 + (Math.random() * 44 - 22)) + 'px';
  el.style.top = (window.innerHeight / 2 - 28) + 'px';
  document.getElementById('dmg-numbers').appendChild(el);
  setTimeout(() => el.remove(), 750);
}

// ===== SHOOTING =====
function fireOneShot() {
  if (!state.alive || state.isHealing) return;
  const wpn = state.weapons[state.weaponIdx], now = Date.now();
  if (now - state.lastShotAt < wpn.fireRate) return;
  if (wpn.mag <= 0) { playSound('reload'); addKillfeed('EMPTY - PRESS RELOAD'); stopAutoFire(); return; }

  state.lastShotAt = now; wpn.mag--;
  playSound(wpn.id);
  if (navigator.vibrate) navigator.vibrate(wpn.id === 'awp' ? 95 : 30);
  gunRecoil = wpn.id === 'awp' ? 0.16 : 0.065;
  if (muzzleFlash) { muzzleFlash.visible = true; muzzleFlash.rotation.z = Math.random()*Math.PI; setTimeout(() => { if (muzzleFlash) muzzleFlash.visible = false; }, 55); }
  updateHud();

  const cx = arCanvas.width / 2, cy = arCanvas.height / 2, boxes = getActiveBoxes();
  if (!boxes) return;

  let hitType = null;
  if (cx >= boxes.headBox.x && cx <= boxes.headBox.x + boxes.headBox.w && cy >= boxes.headBox.y && cy <= boxes.headBox.y + boxes.headBox.h) hitType = 'head';
  else if (cx >= boxes.bodyBox.x && cx <= boxes.bodyBox.x + boxes.bodyBox.w && cy >= boxes.bodyBox.y && cy <= boxes.bodyBox.y + boxes.bodyBox.h) hitType = 'body';
  if (!hitType) return;

  const dmg = hitType === 'head' ? wpn.headDmg : wpn.bodyDmg;
  const hm = document.getElementById('hit-marker');
  hm.style.borderColor = hitType === 'head' ? '#ef4444' : '#ffffff';
  hm.classList.remove('hidden'); setTimeout(() => hm.classList.add('hidden'), 130);
  spawnDamagePop(dmg, hitType === 'head');
  if (hitType === 'head') playSound('headshot');

  if (state.isSolo) return;

  let target = null, bestScore = 9999;
  Object.values(state.players).forEach(p => {
    if (p.id === state.id || p.team === state.team || !p.alive) return;
    if (state.indoorMode) target = p;
    else {
      const dist = haversineMeters(state.lat, state.lon, p.lat, p.lon);
      const diff = angleDiff(state.heading, bearingDegrees(state.lat, state.lon, p.lat, p.lon));
      if (diff < 40 && dist < 120 && diff < bestScore) { bestScore = diff; target = p; }
    }
  });

  if (target) {
    sendNet({ type: 'hit', targetId: target.id, targetName: target.name, shooterId: state.id, shooterName: state.name, shooterTeam: state.team, dmg, isHeadshot: hitType === 'head' });
    addKillfeed(`${state.name} HIT ${target.name} (-${dmg})`);
  }
}

const fireBtn = document.getElementById('btn-fire');
function stopAutoFire() { if (fireInterval) { clearInterval(fireInterval); fireInterval = null; } }
fireBtn.addEventListener('pointerdown', e => {
  e.preventDefault(); fireOneShot();
  const wpn = state.weapons[state.weaponIdx];
  if (wpn.auto) { stopAutoFire(); fireInterval = setInterval(fireOneShot, wpn.fireRate); }
});
['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => fireBtn.addEventListener(ev, stopAutoFire));

document.querySelectorAll('.wpn-slot').forEach(btn => {
  btn.onclick = () => {
    stopAutoFire(); state.weaponIdx = Number(btn.dataset.idx);
    document.querySelectorAll('.wpn-slot').forEach(b => b.classList.remove('active')); btn.classList.add('active');
    weaponMeshes.forEach((m, i) => { m.visible = (i === state.weaponIdx); });
    updateAimZoom(); updateHud();
  };
});

function updateAimZoom() {
  const wpn = state.weapons[state.weaponIdx];
  document.getElementById('crosshair').classList.toggle('aiming', state.aiming);
  document.getElementById('sniper-scope-overlay').classList.toggle('hidden', !(state.aiming && wpn.id === 'awp'));
  video.style.transform = `scale(${state.aiming ? wpn.zoom : 1})`;
}
document.getElementById('btn-aim').onclick = (e) => { state.aiming = !state.aiming; e.target.classList.toggle('active', state.aiming); updateAimZoom(); };

// ===== GRENADE =====
const nadeBtn = document.getElementById('btn-grenade');
nadeBtn.addEventListener('pointerdown', e => {
  e.preventDefault();
  if (!state.alive || state.isHealing || state.grenades <= 0) return;
  state.aimingGrenade = true; nadeBtn.classList.add('active');
});
function releaseGrenade() {
  if (!state.aimingGrenade) return;
  state.aimingGrenade = false; nadeBtn.classList.remove('active');
  if (!state.alive || state.grenades <= 0) return;
  state.grenades--; updateHud(); spawn3DGrenade(state.nadeThrowDist);
  const landing = projectPoint(state.lat || 0, state.lon || 0, state.heading, state.nadeThrowDist);
  const nade = { id: 'n-' + Date.now(), lat: landing.lat, lon: landing.lon, dist: state.nadeThrowDist, explodeAt: Date.now() + 2500, ownerId: state.id, ownerName: state.name, ownerTeam: state.team };
  state.activeGrenades.push(nade); sendNet({ type: 'grenade', grenade: nade });
  addKillfeed(`[FRAG] Thrown ${state.nadeThrowDist}m`);
}
['pointerup', 'pointercancel'].forEach(ev => nadeBtn.addEventListener(ev, releaseGrenade));

document.getElementById('btn-flash').onclick = () => {
  if (!state.alive || state.isHealing || state.flashes <= 0) return;
  state.flashes--; updateHud(); spawn3DGrenade(10); sendNet({ type: 'flash' });
  addKillfeed('[FLASHBANG] Thrown!');
};
function triggerFlashbangEffect() {
  const fx = document.getElementById('flashbang-fx');
  fx.style.opacity = '1'; fx.classList.remove('hidden');
  setTimeout(() => { fx.style.opacity = '0'; setTimeout(() => fx.classList.add('hidden'), 2200); }, 400);
}
function processGrenades() {
  const now = Date.now();
  for (let i = state.activeGrenades.length - 1; i >= 0; i--) {
    const g = state.activeGrenades[i];
    if (now >= g.explodeAt) {
      state.activeGrenades.splice(i, 1); playSound('explosion'); spawn3DExplosion();
      if (navigator.vibrate) navigator.vibrate([120, 40, 180]);
      if (!state.isSolo && g.ownerId !== state.id) {
        const dist = state.indoorMode ? 3 : haversineMeters(state.lat, state.lon, g.lat, g.lon);
        if (dist <= 7 && state.alive) applyDamage(Math.max(25, Math.round(100 - dist * 12)), `${g.ownerName}'s Grenade`, g.ownerTeam, false);
      }
      addKillfeed(`[BLAST] ${g.ownerName}'s Grenade`);
    }
  }
}

// ===== MEDKIT =====
document.getElementById('btn-medkit').onclick = () => {
  if (!state.alive || state.isHealing || state.medkits <= 0 || state.hp >= 100) return;
  state.isHealing = true; stopAutoFire();
  fireBtn.classList.add('locked'); document.getElementById('fire-label').textContent = 'HEAL';
  const overlay = document.getElementById('heal-overlay'), bar = document.getElementById('heal-bar'), secEl = document.getElementById('heal-sec');
  overlay.classList.remove('hidden');
  const start = Date.now(), dur = 3500;
  healTimer = setInterval(() => {
    const elapsed = Date.now() - start;
    bar.style.width = Math.min(100, (elapsed / dur) * 100) + '%';
    secEl.textContent = Math.max(0, (dur - elapsed) / 1000).toFixed(1) + 's';
    if (elapsed >= dur) {
      clearInterval(healTimer); state.isHealing = false; state.medkits--; state.hp = Math.min(100, state.hp + 60);
      playSound('heal'); overlay.classList.add('hidden');
      fireBtn.classList.remove('locked'); document.getElementById('fire-label').textContent = 'FIRE';
      updateHud(); addKillfeed('[MEDKIT] +60 HP');
    }
  }, 50);
};

// ===== UTILITIES & DEATH =====
document.getElementById('btn-reload').onclick = () => {
  const wpn = state.weapons[state.weaponIdx], take = Math.min(wpn.maxMag - wpn.mag, wpn.reserve);
  wpn.mag += take; wpn.reserve -= take; playSound('reload'); updateHud();
};
document.getElementById('btn-indoor').onclick = (e) => {
  state.indoorMode = !state.indoorMode;
  e.target.textContent = `INDOOR: ${state.indoorMode ? 'ON' : 'OFF'}`;
  e.target.style.borderColor = state.indoorMode ? '#4ade80' : 'rgba(255,255,255,0.45)';
};

function applyDamage(dmg, attackerName, attackerTeam, isHead) {
  if (!state.alive) return;
  state.hp = Math.max(0, state.hp - dmg); updateHud();
  if (navigator.vibrate) navigator.vibrate(150);
  const flash = document.getElementById('damage-flash');
  flash.classList.remove('hidden'); setTimeout(() => flash.classList.add('hidden'), 260);
  if (state.hp <= 0) {
    state.alive = false; stopAutoFire(); if (healTimer) clearInterval(healTimer); state.isHealing = false;
    document.getElementById('heal-overlay').classList.add('hidden');
    document.getElementById('killed-by-text').textContent = `Eliminated by ${attackerName}${isHead ? ' (HEADSHOT)' : ''}`;
    document.getElementById('death-screen').classList.remove('hidden');
    const killTeam = attackerTeam || (state.team === 'SF' ? 'TR' : 'SF');
    state.scores[killTeam] = (state.scores[killTeam] || 0) + 1;
    updateScoreboard(); playSound('kill');
    sendNet({ type: 'kill', killerName: attackerName, killerTeam: killTeam, victimName: state.name });
  }
}

document.getElementById('btn-respawn').onclick = () => {
  state.hp = 100; state.alive = true; state.grenades = 2; state.flashes = 2; state.medkits = 2;
  state.weapons.forEach(w => { w.mag = w.maxMag; w.reserve = 90; });
  document.getElementById('death-screen').classList.add('hidden');
  document.getElementById('spectator-panel').classList.add('hidden');
  updateHud();
};
document.getElementById('btn-spectate').onclick = () => document.getElementById('spectator-panel').classList.remove('hidden');
document.getElementById('btn-close-spec').onclick = () => document.getElementById('spectator-panel').classList.add('hidden');

function updateTeammateList() {
  const list = document.getElementById('teammate-list'); list.innerHTML = '';
  Object.values(state.players).forEach(p => {
    if (p.team !== state.team) return;
    const div = document.createElement('div'); div.className = 'tm-card';
    div.innerHTML = `<span>${p.name}</span><span style="color:${p.alive ? '#4ade80' : '#ef4444'}">${p.alive ? p.hp + ' HP' : 'DEAD'}</span>`;
    list.appendChild(div);
  });
}

function drawRadar(ctx, w, h) {
  ctx.clearRect(0, 0, w, h); const cx = w/2, cy = h/2, maxDist = 40;
  ctx.strokeStyle = 'rgba(34, 197, 94, 0.35)'; ctx.lineWidth = 1;
  [0.33, 0.66, 0.95].forEach(r => { ctx.beginPath(); ctx.arc(cx, cy, (w/2)*r, 0, Math.PI*2); ctx.stroke(); });
  ctx.fillStyle = 'rgba(56, 189, 248, 0.25)'; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, w*0.35, -Math.PI/2-0.35, -Math.PI/2+0.35); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#38bdf8'; ctx.beginPath(); ctx.arc(cx, cy, 3.5, 0, Math.PI*2); ctx.fill();

  Object.values(state.players).forEach(p => {
    if (p.id === state.id || !p.alive) return;
    const dist = Math.min(maxDist, haversineMeters(state.lat, state.lon, p.lat, p.lon));
    const relAngle = (bearingDegrees(state.lat, state.lon, p.lat, p.lon) - state.heading - 90) * Math.PI / 180;
    const r = (dist / maxDist) * (w / 2 - 6);
    ctx.fillStyle = p.team === state.team ? '#4ade80' : '#ef4444';
    ctx.beginPath(); ctx.arc(cx + Math.cos(relAngle)*r, cy + Math.sin(relAngle)*r, 3.5, 0, Math.PI*2); ctx.fill();
  });
}

function updateScoreboard() {
  document.getElementById('score-sf').textContent = state.scores.SF || 0;
  document.getElementById('score-tr').textContent = state.scores.TR || 0;
}

function updateHud() {
  const wpn = state.weapons[state.weaponIdx];
  const hpBar = document.getElementById('hp-bar');
  hpBar.style.width = state.hp + '%';
  hpBar.style.background = state.hp <= 30 ? '#ef4444' : '#f8fafc';
  document.getElementById('hp-text').textContent = `HP ${state.hp} / 100`;
  document.getElementById('ep-bar').style.width = state.ep + '%';
  document.getElementById('weapon-name').textContent = wpn.name;
  document.getElementById('ammo-text').textContent = `${wpn.mag} / ${wpn.reserve}`;
  document.getElementById('nade-count').textContent = state.grenades;
  document.getElementById('flash-count').textContent = state.flashes;
  document.getElementById('med-count').textContent = state.medkits;
}

function addKillfeed(text) {
  const kf = document.getElementById('killfeed');
  const div = document.createElement('div'); div.className = 'kf-msg'; div.textContent = text;
  kf.prepend(div); setTimeout(() => div.remove(), 3500);
}
