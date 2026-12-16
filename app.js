// ===== GAME STATE & CONFIG =====
const state = {
  id: 'p-' + Math.random().toString(36).slice(2, 8),
  name: 'Ghost01',
  team: 'SF',
  hp: 100,
  alive: true,
  isHost: false,
  isSolo: false,
  roomCode: '',
  lat: 0,
  lon: 0,
  heading: 0,
  indoorMode: false,
  aiming: false,
  weaponIdx: 0,
  weapons: [
    { name: 'M4A1', mag: 30, maxMag: 30, reserve: 90, bodyDmg: 35, headDmg: 100, zoom: 1.25 },
    { name: 'AWP SNIPER', mag: 5, maxMag: 5, reserve: 20, bodyDmg: 85, headDmg: 100, zoom: 2.0 }
  ],
  grenades: 2,
  flashes: 2,
  equippedSkin: 'Standard Soldier',
  unlockedSkins: ['Standard Soldier'],
  players: {},
  activeGrenades: [],
  lastPoses: [],
  startTime: 0
};

const SHOP_SKINS = [
  { id: 'Standard Soldier', name: 'Standard Soldier', code: 'FREE' },
  { id: 'Ghost Skull Mask', name: 'Ghost Skull Mask (Code: GHOST77)', code: 'GHOST77' },
  { id: 'Golden AK & VIP Mask', name: 'Golden Tactical & VIP (Code: VIP2025)', code: 'VIP2025' }
];

let peer = null, hostConn = null, clientConns = {};
let detector = null, audioCtx = null;

// Three.js 3D Weapon & Explosions
let threeScene, threeCamera, threeRenderer, gunGroup, muzzleFlash, threeNades = [];
let gunRecoil = 0;

// DOM
const lobbyScreen = document.getElementById('lobby-screen');
const gameScreen = document.getElementById('game-screen');
const lobbyStatus = document.getElementById('lobby-status');
const video = document.getElementById('camera-video');
const threeCanvas = document.getElementById('three-canvas');
const arCanvas = document.getElementById('ar-canvas');
const arCtx = arCanvas.getContext('2d');
const radarCanvas = document.getElementById('radar-canvas');
const radarCtx = radarCanvas.getContext('2d');
const specRadarCanvas = document.getElementById('spec-radar-canvas');
const specRadarCtx = specRadarCanvas.getContext('2d');

// Splash fade
setTimeout(() => {
  const sp = document.getElementById('splash-screen');
  if (sp) { sp.style.opacity = '0'; setTimeout(() => sp.remove(), 500); }
}, 1600);

// ===== SOUND SYNTHESIZER =====
function playSound(type) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    if (type === 'shoot') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(28, now + 0.11);
      gain.gain.setValueAtTime(0.35, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.11);
      osc.start(now); osc.stop(now + 0.11);
    } else if (type === 'headshot') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(950, now);
      osc.frequency.setValueAtTime(1400, now + 0.05);
      gain.gain.setValueAtTime(0.45, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.22);
      osc.start(now); osc.stop(now + 0.22);
    } else if (type === 'explosion') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(90, now);
      osc.frequency.exponentialRampToValueAtTime(16, now + 0.65);
      gain.gain.setValueAtTime(0.6, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.65);
      osc.start(now); osc.stop(now + 0.65);
    } else if (type === 'reload') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(480, now);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.08);
      osc.start(now); osc.stop(now + 0.08);
    }
  } catch (e) {}
}

// ===== LOBBY & SHOP =====
document.querySelectorAll('.team-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.team-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.team = btn.dataset.team;
  });
});

function renderShop() {
  const list = document.getElementById('shop-items');
  list.innerHTML = '';
  SHOP_SKINS.forEach(item => {
    const unlocked = state.unlockedSkins.includes(item.id);
    const div = document.createElement('div');
    div.className = 'shop-item';
    div.innerHTML = `
      <span>${item.name}</span>
      <button class="${unlocked ? 'btn-accent' : 'btn-secondary'}" style="width:auto;padding:5px 10px;" ${!unlocked ? 'disabled' : ''}>
        ${state.equippedSkin === item.id ? 'EQUIPPED' : (unlocked ? 'EQUIP' : 'LOCKED')}
      </button>
    `;
    if (unlocked) {
      div.querySelector('button').onclick = () => {
        state.equippedSkin = item.id;
        document.getElementById('equipped-label').textContent = item.id;
        renderShop();
      };
    }
    list.appendChild(div);
  });
}

document.getElementById('open-shop-btn').onclick = () => {
  renderShop();
  document.getElementById('shop-modal').classList.remove('hidden');
};
document.getElementById('close-shop-btn').onclick = () => document.getElementById('shop-modal').classList.add('hidden');
document.getElementById('redeem-btn').onclick = () => {
  const code = document.getElementById('promo-input').value.trim().toUpperCase();
  const match = SHOP_SKINS.find(s => s.code === code);
  if (match) {
    if (!state.unlockedSkins.includes(match.id)) state.unlockedSkins.push(match.id);
    state.equippedSkin = match.id;
    document.getElementById('equipped-label').textContent = match.id;
    renderShop();
    alert('Unlocked: ' + match.id);
  } else {
    alert('Invalid code! Try GHOST77 or VIP2025');
  }
};

// ===== MULTIPLAYER (HOST PHONE = SERVER) =====
function readLobbyInputs() {
  state.name = document.getElementById('player-name').value.trim() || 'Soldier';
}

document.getElementById('host-btn').onclick = () => {
  readLobbyInputs();
  const code = String(Math.floor(1000 + Math.random() * 9000));
  state.roomCode = code;
  state.isHost = true;
  state.isSolo = false;
  lobbyStatus.textContent = 'Starting Phone Server...';

  peer = new Peer('sfg-ar-' + code);
  peer.on('open', () => {
    lobbyStatus.textContent = `Room: ${code}`;
    startGame();
  });
  peer.on('connection', conn => {
    conn.on('data', data => handleServerMessage(conn, data));
    conn.on('close', () => { delete clientConns[conn.peer]; delete state.players[conn.peer]; });
  });
  peer.on('error', err => { lobbyStatus.textContent = 'Error: ' + err.type; });
};

document.getElementById('join-btn').onclick = () => {
  readLobbyInputs();
  const code = document.getElementById('room-code-input').value.trim();
  if (!code) { lobbyStatus.textContent = 'Enter Room Code!'; return; }
  state.roomCode = code;
  state.isHost = false;
  state.isSolo = false;
  lobbyStatus.textContent = `Joining ${code}...`;

  peer = new Peer();
  peer.on('open', myId => {
    state.id = myId;
    hostConn = peer.connect('sfg-ar-' + code);
    hostConn.on('open', () => startGame());
    hostConn.on('data', data => handleClientMessage(data));
    hostConn.on('error', () => { lobbyStatus.textContent = 'Cannot reach Host!'; });
  });
};

document.getElementById('solo-btn').onclick = () => {
  readLobbyInputs();
  state.isSolo = true;
  state.isHost = true;
  state.roomCode = 'SOLO';
  startGame();
};

function sendNet(msg) {
  if (state.isSolo) return;
  if (state.isHost) {
    Object.values(clientConns).forEach(c => { if (c.open) c.send(msg); });
  } else if (hostConn && hostConn.open) {
    hostConn.send(msg);
  }
}

function handleServerMessage(conn, data) {
  if (data.type === 'state') {
    clientConns[conn.peer] = conn;
    state.players[data.player.id] = data.player;
  } else if (data.type === 'hit') {
    if (data.targetId === state.id) applyDamage(data.dmg, data.shooterName, data.isHeadshot);
    else sendNet(data);
    addKillfeed(`${data.shooterName} 🔫 ${data.targetName}`);
  } else if (data.type === 'grenade') {
    state.activeGrenades.push(data.grenade);
    spawn3DGrenade();
    sendNet(data);
  } else if (data.type === 'flash') {
    if (data.ownerId !== state.id) triggerFlashbangEffect();
    sendNet(data);
  }
}

function handleClientMessage(data) {
  if (data.type === 'world') {
    state.players = data.players;
    state.activeGrenades = data.grenades;
  } else if (data.type === 'hit') {
    if (data.targetId === state.id) applyDamage(data.dmg, data.shooterName, data.isHeadshot);
    addKillfeed(`${data.shooterName} 🔫 ${data.targetName}`);
  } else if (data.type === 'grenade') {
    state.activeGrenades.push(data.grenade);
    spawn3DGrenade();
  } else if (data.type === 'flash') {
    if (data.ownerId !== state.id) triggerFlashbangEffect();
  }
}

// ===== START GAME & LANDSCAPE FULLSCREEN =====
async function startGame() {
  try {
    if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
    if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape');
  } catch (e) {}

  lobbyScreen.classList.remove('active');
  gameScreen.classList.add('active');
  state.startTime = Date.now();

  document.getElementById('hud-room').textContent = state.isSolo ? 'SOLO TRAINING' : `ROOM: ${state.roomCode}`;
  document.getElementById('hud-team-name').textContent = `${state.team} | ${state.name}`;
  updateHud();
  checkOrientation();
  window.addEventListener('resize', checkOrientation);

  initThreeJS();
  await initCamera();
  initSensors();
  initAI();
  requestAnimationFrame(gameLoop);

  setInterval(() => {
    // Match Timer
    const sec = Math.floor((Date.now() - state.startTime) / 1000);
    const h = String(Math.floor(sec / 3600)).padStart(2, '0');
    const m = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    document.getElementById('match-timer').textContent = `${h}:${m}:${s}`;

    if (state.isSolo) return;
    const mySummary = {
      id: state.id, name: state.name, team: state.team, hp: state.hp,
      alive: state.alive, lat: state.lat, lon: state.lon, heading: state.heading, skin: state.equippedSkin
    };
    state.players[state.id] = mySummary;
    if (state.isHost) sendNet({ type: 'world', players: state.players, grenades: state.activeGrenades });
    else sendNet({ type: 'state', player: mySummary });
  }, 200);
}

function checkOrientation() {
  const warn = document.getElementById('rotate-warning');
  if (window.innerHeight > window.innerWidth) warn.classList.remove('hidden');
  else warn.classList.add('hidden');
}

// ===== THREE.JS 3D TACTICAL RIFLE & GRENADES =====
function initThreeJS() {
  if (typeof THREE === 'undefined') return;
  threeScene = new THREE.Scene();
  threeCamera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.05, 50);
  threeRenderer = new THREE.WebGLRenderer({ canvas: threeCanvas, alpha: true, antialias: true });
  threeRenderer.setSize(window.innerWidth, window.innerHeight);
  threeRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  const amb = new THREE.AmbientLight(0xffffff, 0.85);
  const dir = new THREE.DirectionalLight(0xfff4e0, 1.3);
  dir.position.set(2, 4, 3);
  threeScene.add(amb, dir);

  // Build 3D Rifle Model (M4A1 / Tactical)
  gunGroup = new THREE.Group();
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x1e242b, metalness: 0.75, roughness: 0.35 });
  const gunAccent = new THREE.MeshStandardMaterial({
    color: state.equippedSkin.includes('Golden') ? 0xd97706 : 0x333c47,
    metalness: 0.8, roughness: 0.25
  });

  // Main receiver
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.11, 0.48), gunAccent);
  // Handguard + Rail
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.07, 0.34), darkMetal);
  rail.position.set(0, 0.01, -0.38);
  // Barrel
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.35, 12), darkMetal);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.01, -0.62);
  // Magazine
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.18, 0.08), darkMetal);
  mag.position.set(0, -0.12, -0.05);
  mag.rotation.x = 0.2;
  // Holographic Sight Frame
  const sightBase = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.045, 0.10), darkMetal);
  sightBase.position.set(0, 0.075, 0.02);
  const redDot = new THREE.Mesh(new THREE.SphereGeometry(0.004, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff2222 }));
  redDot.position.set(0, 0.082, 0.02);

  // Muzzle Flash Cone
  const flashMat = new THREE.MeshBasicMaterial({ color: 0xffaa00, transparent: true, opacity: 0.9 });
  muzzleFlash = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.24, 6), flashMat);
  muzzleFlash.rotation.x = -Math.PI / 2;
  muzzleFlash.position.set(0, 0.01, -0.88);
  muzzleFlash.visible = false;

  gunGroup.add(body, rail, barrel, mag, sightBase, redDot, muzzleFlash);
  gunGroup.position.set(0.24, -0.22, -0.52);
  threeScene.add(gunGroup);
}

function spawn3DGrenade() {
  if (!threeScene) return;
  const gMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.06, 12, 12),
    new THREE.MeshStandardMaterial({ color: 0x3f6212, metalness: 0.4, roughness: 0.5 })
  );
  gMesh.position.set(0, -0.1, -0.5);
  threeScene.add(gMesh);
  threeNades.push({ mesh: gMesh, vx: 0, vy: 0.055, vz: -0.14, life: 90 });
}

async function initCamera() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    });
    video.srcObject = stream;
    await video.play();
  } catch (e) {
    alert('Camera blocked! Close any floating windows/bubbles over Chrome and reload.');
  }
}

function initSensors() {
  if (navigator.geolocation) {
    navigator.geolocation.watchPosition(
      pos => {
        state.lat = pos.coords.latitude;
        state.lon = pos.coords.longitude;
        document.getElementById('gps-info').textContent = `±${Math.round(pos.coords.accuracy)}m`;
      },
      () => { document.getElementById('gps-info').textContent = 'Indoor'; },
      { enableHighAccuracy: true, maximumAge: 1000 }
    );
  }
  const onOrient = e => {
    if (typeof e.webkitCompassHeading === 'number') state.heading = e.webkitCompassHeading;
    else if (e.alpha !== null) state.heading = (360 - e.alpha) % 360;
  };
  window.addEventListener('deviceorientationabsolute', onOrient);
  window.addEventListener('deviceorientation', onOrient);
}

async function initAI() {
  const aiEl = document.getElementById('ai-status');
  try {
    await tf.ready();
    detector = await poseDetection.createDetector(
      poseDetection.SupportedModels.MoveNet,
      { modelType: poseDetection.movenet.modelType.MULTIPOSE_LIGHTNING }
    );
    aiEl.textContent = 'AI Vision: ACTIVE';
  } catch (e) {
    aiEl.textContent = 'AI Vision: Off';
  }
}

// ===== GEO MATH =====
function haversineMeters(lat1, lon1, lat2, lon2) {
  if (!lat1 || !lat2) return 9999;
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLon/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}
function bearingDegrees(lat1, lon1, lat2, lon2) {
  const y = Math.sin((lon2 - lon1)*Math.PI/180) * Math.cos(lat2*Math.PI/180);
  const x = Math.cos(lat1*Math.PI/180)*Math.sin(lat2*Math.PI/180) -
            Math.sin(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.cos((lon2 - lon1)*Math.PI/180);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
function projectPoint(lat, lon, headingDeg, distMeters) {
  const R = 6371000, brng = headingDeg*Math.PI/180, lat1 = lat*Math.PI/180, lon1 = lon*Math.PI/180;
  const lat2 = Math.asin(Math.sin(lat1)*Math.cos(distMeters/R) + Math.cos(lat1)*Math.sin(distMeters/R)*Math.cos(brng));
  const lon2 = lon1 + Math.atan2(Math.sin(brng)*Math.sin(distMeters/R)*Math.cos(lat1), Math.cos(distMeters/R)-Math.sin(lat1)*Math.sin(lat2));
  return { lat: lat2*180/Math.PI, lon: lon2*180/Math.PI };
}
function angleDiff(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

// ===== MAIN GAME LOOP =====
let frameCount = 0;
async function gameLoop() {
  arCanvas.width = window.innerWidth;
  arCanvas.height = window.innerHeight;
  arCtx.clearRect(0, 0, arCanvas.width, arCanvas.height);

  // Resize & animate 3D gun
  if (threeRenderer && threeCamera && gunGroup) {
    if (threeCanvas.width !== window.innerWidth || threeCanvas.height !== window.innerHeight) {
      threeCamera.aspect = window.innerWidth / window.innerHeight;
      threeCamera.updateProjectionMatrix();
      threeRenderer.setSize(window.innerWidth, window.innerHeight);
    }
    const targetX = state.aiming ? 0 : 0.24;
    const targetY = state.aiming ? -0.105 : -0.22;
    const targetZ = state.aiming ? -0.35 : -0.52;
    const sway = Math.sin(Date.now() * 0.003) * 0.004;

    gunGroup.position.x += (targetX - gunGroup.position.x) * 0.22;
    gunGroup.position.y += (targetY + sway - gunGroup.position.y) * 0.22;
    gunGroup.position.z += (targetZ + gunRecoil - gunGroup.position.z) * 0.25;
    gunGroup.rotation.x = gunRecoil * 0.8;
    gunRecoil *= 0.78;

    // Animate thrown 3D grenades
    for (let i = threeNades.length - 1; i >= 0; i--) {
      const n = threeNades[i];
      n.mesh.position.y += n.vy;
      n.mesh.position.z += n.vz;
      n.vy -= 0.0035;
      n.mesh.rotation.x += 0.15;
      n.life--;
      if (n.life <= 0) { threeScene.remove(n.mesh); threeNades.splice(i, 1); }
    }
    threeRenderer.render(threeScene, threeCamera);
  }

  frameCount++;
  if (detector && video.readyState >= 2 && frameCount % 3 === 0) {
    try { state.lastPoses = await detector.estimatePoses(video); } catch (e) {}
  }

  drawPoses();
  processGrenades();
  drawRadar(radarCtx, radarCanvas.width, radarCanvas.height);
  if (!document.getElementById('spectator-panel').classList.contains('hidden')) {
    drawRadar(specRadarCtx, specRadarCanvas.width, specRadarCanvas.height);
    updateTeammateList();
  }

  requestAnimationFrame(gameLoop);
}

function mapVideoToScreen(vx, vy) {
  const vw = video.videoWidth || 1280, vh = video.videoHeight || 720;
  const cw = arCanvas.width, ch = arCanvas.height;
  const scale = Math.max(cw / vw, ch / vh);
  return { x: vx * scale + (cw - vw * scale) / 2, y: vy * scale + (ch - vh * scale) / 2 };
}

function getTargetBoxes(pose) {
  const kp = pose.keypoints;
  const nose = kp[0], lSh = kp[5], rSh = kp[6], lHip = kp[11], rHip = kp[12];
  if (!nose || nose.score < 0.25) return null;
  const nPos = mapVideoToScreen(nose.x, nose.y);
  let shoulderW = 80;
  if (lSh.score > 0.25 && rSh.score > 0.25) {
    shoulderW = Math.max(30, Math.abs(mapVideoToScreen(lSh.x, lSh.y).x - mapVideoToScreen(rSh.x, rSh.y).x));
  }
  const headR = shoulderW * 0.42;
  const headBox = { x: nPos.x - headR, y: nPos.y - headR, w: headR * 2, h: headR * 2 };
  const bodyTop = nPos.y + headR;
  let bodyBottom = bodyTop + shoulderW * 1.6;
  if (lHip.score > 0.2 && rHip.score > 0.2) bodyBottom = Math.max(bodyTop + 40, mapVideoToScreen(lHip.x, lHip.y).y + 30);
  const bodyBox = { x: nPos.x - shoulderW * 0.65, y: bodyTop, w: shoulderW * 1.3, h: bodyBottom - bodyTop };
  return { headBox, bodyBox };
}

function drawPoses() {
  state.lastPoses.forEach(pose => {
    const boxes = getTargetBoxes(pose);
    if (!boxes) return;
    arCtx.strokeStyle = 'rgba(239, 68, 68, 0.65)';
    arCtx.lineWidth = 1.5;
    arCtx.strokeRect(boxes.headBox.x, boxes.headBox.y, boxes.headBox.w, boxes.headBox.h);
    arCtx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    arCtx.strokeRect(boxes.bodyBox.x, boxes.bodyBox.y, boxes.bodyBox.w, boxes.bodyBox.h);
  });
}

function spawnDamagePop(dmg, isHead) {
  const el = document.createElement('div');
  el.className = 'dmg-pop' + (isHead ? ' head' : '');
  el.textContent = isHead ? `${dmg} HEADSHOT` : dmg;
  el.style.left = (window.innerWidth / 2 + (Math.random() * 40 - 20)) + 'px';
  el.style.top = (window.innerHeight / 2 - 30) + 'px';
  document.getElementById('dmg-numbers').appendChild(el);
  setTimeout(() => el.remove(), 800);
}

// ===== SHOOTING =====
document.getElementById('btn-fire').onclick = () => {
  if (!state.alive) return;
  const wpn = state.weapons[state.weaponIdx];
  if (wpn.mag <= 0) {
    playSound('reload');
    addKillfeed('Empty! Press RELOAD');
    return;
  }
  wpn.mag--;
  playSound('shoot');
  if (navigator.vibrate) navigator.vibrate(35);
  gunRecoil = 0.08;
  if (muzzleFlash) {
    muzzleFlash.visible = true;
    muzzleFlash.rotation.z = Math.random() * Math.PI;
    setTimeout(() => { if (muzzleFlash) muzzleFlash.visible = false; }, 55);
  }
  updateHud();

  const cx = arCanvas.width / 2, cy = arCanvas.height / 2;
  let hitType = null;
  for (const pose of state.lastPoses) {
    const boxes = getTargetBoxes(pose);
    if (!boxes) continue;
    const h = boxes.headBox, b = boxes.bodyBox;
    if (cx >= h.x && cx <= h.x + h.w && cy >= h.y && cy <= h.y + h.h) { hitType = 'head'; break; }
    if (cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h) { hitType = 'body'; break; }
  }
  if (!hitType) return;

  const dmg = hitType === 'head' ? wpn.headDmg : wpn.bodyDmg;
  const hm = document.getElementById('hit-marker');
  hm.style.color = hitType === 'head' ? '#facc15' : '#ef4444';
  hm.classList.remove('hidden');
  setTimeout(() => hm.classList.add('hidden'), 140);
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
    const msg = { type: 'hit', targetId: target.id, targetName: target.name, shooterName: state.name, dmg, isHeadshot: hitType === 'head' };
    sendNet(msg);
    if (state.isHost) addKillfeed(`${state.name} 🔫 ${target.name} (-${dmg})`);
  }
};

// ===== GRENADE & FLASHBANG =====
document.getElementById('btn-grenade').onclick = () => {
  if (!state.alive || state.grenades <= 0) return;
  state.grenades--;
  updateHud();
  spawn3DGrenade();
  const landing = projectPoint(state.lat || 0, state.lon || 0, state.heading, 10);
  const nade = { id: 'n-' + Date.now(), lat: landing.lat, lon: landing.lon, explodeAt: Date.now() + 2500, ownerName: state.name };
  state.activeGrenades.push(nade);
  sendNet({ type: 'grenade', grenade: nade });
  addKillfeed('FRAG GRENADE OUT!');
};

document.getElementById('btn-flash').onclick = () => {
  if (!state.alive || state.flashes <= 0) return;
  state.flashes--;
  updateHud();
  spawn3DGrenade();
  sendNet({ type: 'flash', ownerId: state.id });
  addKillfeed('FLASHBANG THROWN!');
};

function triggerFlashbangEffect() {
  const fx = document.getElementById('flashbang-fx');
  fx.style.opacity = '1';
  fx.classList.remove('hidden');
  setTimeout(() => {
    fx.style.opacity = '0';
    setTimeout(() => fx.classList.add('hidden'), 2200);
  }, 400);
}

function processGrenades() {
  const now = Date.now();
  for (let i = state.activeGrenades.length - 1; i >= 0; i--) {
    const g = state.activeGrenades[i];
    if (now >= g.explodeAt) {
      state.activeGrenades.splice(i, 1);
      playSound('explosion');
      if (navigator.vibrate) navigator.vibrate([120, 40, 180]);
      const dist = state.indoorMode ? 3 : haversineMeters(state.lat, state.lon, g.lat, g.lon);
      if (dist <= 7 && state.alive) applyDamage(Math.max(20, Math.round(100 - dist * 12)), `${g.ownerName}'s Grenade`, false);
      addKillfeed(`💥 ${g.ownerName}'s Grenade!`);
    }
  }
}

// ===== AIM, SWAP, RELOAD, DEATH & SPECTATOR =====
document.getElementById('btn-aim').onclick = (e) => {
  state.aiming = !state.aiming;
  e.target.classList.toggle('active', state.aiming);
  document.getElementById('crosshair').classList.toggle('aiming', state.aiming);
  const zoom = state.aiming ? state.weapons[state.weaponIdx].zoom : 1;
  video.style.transform = `scale(${zoom})`;
};

document.getElementById('btn-switch-wpn').onclick = () => {
  state.weaponIdx = (state.weaponIdx + 1) % state.weapons.length;
  const wpn = state.weapons[state.weaponIdx];
  document.getElementById('crosshair').classList.toggle('sniper-zoom', wpn.name.includes('AWP'));
  if (state.aiming) video.style.transform = `scale(${wpn.zoom})`;
  updateHud();
};

document.getElementById('btn-reload').onclick = () => {
  const wpn = state.weapons[state.weaponIdx];
  const take = Math.min(wpn.maxMag - wpn.mag, wpn.reserve);
  wpn.mag += take; wpn.reserve -= take;
  playSound('reload');
  updateHud();
};

document.getElementById('btn-indoor').onclick = (e) => {
  state.indoorMode = !state.indoorMode;
  e.target.textContent = `INDOOR: ${state.indoorMode ? 'ON' : 'OFF'}`;
  e.target.style.borderColor = state.indoorMode ? '#4ade80' : 'rgba(255,255,255,0.45)';
};

function applyDamage(dmg, attackerName, isHead) {
  if (!state.alive) return;
  state.hp = Math.max(0, state.hp - dmg);
  updateHud();
  if (navigator.vibrate) navigator.vibrate(150);
  const flash = document.getElementById('damage-flash');
  flash.classList.remove('hidden');
  setTimeout(() => flash.classList.add('hidden'), 260);
  if (state.hp <= 0) {
    state.alive = false;
    document.getElementById('killed-by-text').textContent = `Killed by ${attackerName}${isHead ? ' (HEADSHOT)' : ''}`;
    document.getElementById('death-screen').classList.remove('hidden');
  }
}

document.getElementById('btn-respawn').onclick = () => {
  state.hp = 100; state.alive = true; state.grenades = 2; state.flashes = 2;
  state.weapons.forEach(w => { w.mag = w.maxMag; w.reserve = 90; });
  document.getElementById('death-screen').classList.add('hidden');
  document.getElementById('spectator-panel').classList.add('hidden');
  updateHud();
};

document.getElementById('btn-spectate').onclick = () => document.getElementById('spectator-panel').classList.remove('hidden');
document.getElementById('btn-close-spec').onclick = () => document.getElementById('spectator-panel').classList.add('hidden');

function updateTeammateList() {
  const list = document.getElementById('teammate-list');
  list.innerHTML = '';
  Object.values(state.players).forEach(p => {
    if (p.team !== state.team) return;
    const div = document.createElement('div');
    div.className = 'tm-card';
    div.innerHTML = `<span>${p.name}</span><span style="color:${p.alive ? '#4ade80' : '#ef4444'}">${p.alive ? p.hp + ' HP' : 'DEAD'}</span>`;
    list.appendChild(div);
  });
}

function drawRadar(ctx, w, h) {
  ctx.clearRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2, maxDist = 40;
  ctx.strokeStyle = 'rgba(34, 197, 94, 0.35)';
  ctx.lineWidth = 1;
  [0.33, 0.66, 0.95].forEach(r => { ctx.beginPath(); ctx.arc(cx, cy, (w / 2) * r, 0, Math.PI * 2); ctx.stroke(); });

  ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, w * 0.35, -Math.PI/2 - 0.35, -Math.PI/2 + 0.35); ctx.closePath(); ctx.fill();

  ctx.fillStyle = '#38bdf8';
  ctx.beginPath(); ctx.arc(cx, cy, 3.5, 0, Math.PI * 2); ctx.fill();

  Object.values(state.players).forEach(p => {
    if (p.id === state.id || !p.alive) return;
    const dist = Math.min(maxDist, haversineMeters(state.lat, state.lon, p.lat, p.lon));
    const relAngle = (bearingDegrees(state.lat, state.lon, p.lat, p.lon) - state.heading - 90) * Math.PI / 180;
    const r = (dist / maxDist) * (w / 2 - 6);
    ctx.fillStyle = p.team === state.team ? '#4ade80' : '#ef4444';
    ctx.beginPath(); ctx.arc(cx + Math.cos(relAngle)*r, cy + Math.sin(relAngle)*r, 3.5, 0, Math.PI*2); ctx.fill();
  });
}

function updateHud() {
  const wpn = state.weapons[state.weaponIdx];
  document.getElementById('hp-bar').style.width = state.hp + '%';
  document.getElementById('hp-text').textContent = `HP ${state.hp}`;
  document.getElementById('weapon-name').textContent = wpn.name;
  document.getElementById('ammo-text').textContent = `${wpn.mag} / ${wpn.reserve}`;
  document.getElementById('nade-count').textContent = state.grenades;
  document.getElementById('flash-count').textContent = state.flashes;
}

function addKillfeed(text) {
  const kf = document.getElementById('killfeed');
  const div = document.createElement('div');
  div.className = 'kf-msg';
  div.textContent = text;
  kf.prepend(div);
  setTimeout(() => div.remove(), 3500);
        }
