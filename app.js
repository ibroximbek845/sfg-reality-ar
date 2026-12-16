// ===== GAME STATE & CONFIG =====
const state = {
  id: 'p-' + Math.random().toString(36).slice(2, 8),
  name: 'Ghost01',
  team: 'SF', // SF or TR
  hp: 100,
  alive: true,
  isHost: false,
  isSolo: false,
  roomCode: '',
  lat: 0,
  lon: 0,
  heading: 0, // Compass degrees (0=N, 90=E)
  indoorMode: false, // Allows hit test indoors without GPS precision
  weaponIdx: 0,
  weapons: [
    { name: 'M4A1', mag: 30, maxMag: 30, reserve: 90, bodyDmg: 35, headDmg: 100, zoom: false },
    { name: 'AWP SNIPER', mag: 5, maxMag: 5, reserve: 20, bodyDmg: 80, headDmg: 100, zoom: true }
  ],
  grenades: 2,
  equippedSkin: 'Standard Soldier',
  unlockedSkins: ['Standard Soldier'],
  players: {}, // Map of peerId -> player state
  activeGrenades: [], // { id, lat, lon, explodeAt, ownerId, ownerName }
  lastPoses: []
};

const SHOP_SKINS = [
  { id: 'Standard Soldier', name: 'Standard Soldier', code: 'FREE', unlocked: true },
  { id: 'Ghost Skull Mask', name: 'Ghost Skull Mask (Promo: GHOST77)', code: 'GHOST77', unlocked: false },
  { id: 'Golden AK & VIP Mask', name: 'Golden AK & VIP Mask (Promo: VIP2025)', code: 'VIP2025', unlocked: false }
];

// Networking
let peer = null;
let hostConn = null;
let clientConns = {}; // Host tracks connected clients
let detector = null;
let audioCtx = null;

// ===== DOM ELEMENTS =====
const lobbyScreen = document.getElementById('lobby-screen');
const gameScreen = document.getElementById('game-screen');
const lobbyStatus = document.getElementById('lobby-status');
const video = document.getElementById('camera-video');
const arCanvas = document.getElementById('ar-canvas');
const arCtx = arCanvas.getContext('2d');
const radarCanvas = document.getElementById('radar-canvas');
const radarCtx = radarCanvas.getContext('2d');
const specRadarCanvas = document.getElementById('spec-radar-canvas');
const specRadarCtx = specRadarCanvas.getContext('2d');

// ===== SOUND SYNTHESIZER (NO MP3 NEEDED) =====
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
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.exponentialRampToValueAtTime(30, now + 0.12);
      gain.gain.setValueAtTime(0.35, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.12);
      osc.start(now);
      osc.stop(now + 0.12);
    } else if (type === 'headshot') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(900, now);
      osc.frequency.setValueAtTime(1300, now + 0.06);
      gain.gain.setValueAtTime(0.4, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
      osc.start(now);
      osc.stop(now + 0.2);
    } else if (type === 'explosion') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(95, now);
      osc.frequency.exponentialRampToValueAtTime(18, now + 0.6);
      gain.gain.setValueAtTime(0.6, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.6);
      osc.start(now);
      osc.stop(now + 0.6);
    } else if (type === 'reload') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(450, now);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.08);
      osc.start(now);
      osc.stop(now + 0.08);
    }
  } catch (e) {}
}

// ===== LOBBY & SHOP LOGIC =====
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
document.getElementById('close-shop-btn').onclick = () => {
  document.getElementById('shop-modal').classList.add('hidden');
};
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
    alert('Invalid promo code! Try GHOST77 or VIP2025');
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
    lobbyStatus.textContent = `Room Created! Code: ${code}`;
    startGame();
  });

  peer.on('connection', conn => {
    conn.on('data', data => handleServerMessage(conn, data));
    conn.on('close', () => {
      delete clientConns[conn.peer];
      delete state.players[conn.peer];
    });
  });

  peer.on('error', err => {
    lobbyStatus.textContent = 'Connection error: ' + err.type;
  });
};

document.getElementById('join-btn').onclick = () => {
  readLobbyInputs();
  const code = document.getElementById('room-code-input').value.trim();
  if (!code) {
    lobbyStatus.textContent = 'Please enter a Room Code!';
    return;
  }
  state.roomCode = code;
  state.isHost = false;
  state.isSolo = false;
  lobbyStatus.textContent = `Connecting to Room ${code}...`;

  peer = new Peer();
  peer.on('open', myId => {
    state.id = myId;
    hostConn = peer.connect('sfg-ar-' + code);
    hostConn.on('open', () => {
      startGame();
    });
    hostConn.on('data', data => handleClientMessage(data));
    hostConn.on('error', () => {
      lobbyStatus.textContent = 'Failed to connect to Host!';
    });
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
    // Host broadcasts to all clients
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
    if (data.targetId === state.id) {
      applyDamage(data.dmg, data.shooterName, data.isHeadshot);
    } else {
      sendNet(data);
    }
    addKillfeed(`${data.shooterName} hit ${data.targetName} (-${data.dmg})`);
  } else if (data.type === 'grenade') {
    state.activeGrenades.push(data.grenade);
    sendNet(data);
  }
}

function handleClientMessage(data) {
  if (data.type === 'world') {
    state.players = data.players;
    state.activeGrenades = data.grenades;
  } else if (data.type === 'hit') {
    if (data.targetId === state.id) {
      applyDamage(data.dmg, data.shooterName, data.isHeadshot);
    }
    addKillfeed(`${data.shooterName} hit ${data.targetName} (-${data.dmg})`);
  } else if (data.type === 'grenade') {
    state.activeGrenades.push(data.grenade);
  }
}

// ===== START GAME, CAMERA, AI & SENSORS =====
async function startGame() {
  lobbyScreen.classList.remove('active');
  gameScreen.classList.add('active');

  document.getElementById('hud-room').textContent = state.isSolo ? 'SOLO TRAINING' : `ROOM: ${state.roomCode}`;
  document.getElementById('hud-team-name').textContent = `${state.team} | ${state.name}`;
  updateHud();

  await initCamera();
  initSensors();
  initAI();
  requestAnimationFrame(gameLoop);

  // Network sync loop (10 times/sec)
  setInterval(() => {
    if (state.isSolo) return;
    const mySummary = {
      id: state.id,
      name: state.name,
      team: state.team,
      hp: state.hp,
      alive: state.alive,
      lat: state.lat,
      lon: state.lon,
      heading: state.heading,
      skin: state.equippedSkin
    };
    state.players[state.id] = mySummary;

    if (state.isHost) {
      sendNet({ type: 'world', players: state.players, grenades: state.activeGrenades });
    } else {
      sendNet({ type: 'state', player: mySummary });
    }
  }, 150);
}

async function initCamera() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false
    });
    video.srcObject = stream;
    await video.play();
  } catch (e) {
    alert('Camera access required! Allow camera in Chrome settings.');
  }
}

function initSensors() {
  // GPS
  if (navigator.geolocation) {
    navigator.geolocation.watchPosition(
      pos => {
        state.lat = pos.coords.latitude;
        state.lon = pos.coords.longitude;
        document.getElementById('gps-info').textContent = `GPS: ±${Math.round(pos.coords.accuracy)}m`;
      },
      () => {
        document.getElementById('gps-info').textContent = 'GPS: Off/Indoor';
      },
      { enableHighAccuracy: true, maximumAge: 1000 }
    );
  }

  // Compass
  const onOrient = e => {
    if (typeof e.webkitCompassHeading === 'number') {
      state.heading = e.webkitCompassHeading;
    } else if (e.alpha !== null) {
      state.heading = (360 - e.alpha) % 360;
    }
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
    aiEl.textContent = 'AI Vision: Fallback';
  }
}

// ===== GEO MATH HELPERS =====
function haversineMeters(lat1, lon1, lat2, lon2) {
  if (!lat1 || !lat2) return 9999;
  const R = 6371000;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180) * Math.cos(lat2*Math.PI/180) * Math.sin(dLon/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

function bearingDegrees(lat1, lon1, lat2, lon2) {
  const y = Math.sin((lon2 - lon1) * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180);
  const x = Math.cos(lat1 * Math.PI / 180) * Math.sin(lat2 * Math.PI / 180) -
            Math.sin(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.cos((lon2 - lon1) * Math.PI / 180);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

function projectPoint(lat, lon, headingDeg, distMeters) {
  const R = 6371000;
  const brng = headingDeg * Math.PI / 180;
  const lat1 = lat * Math.PI / 180;
  const lon1 = lon * Math.PI / 180;
  const lat2 = Math.asin(Math.sin(lat1)*Math.cos(distMeters/R) + Math.cos(lat1)*Math.sin(distMeters/R)*Math.cos(brng));
  const lon2 = lon1 + Math.atan2(Math.sin(brng)*Math.sin(distMeters/R)*Math.cos(lat1), Math.cos(distMeters/R)-Math.sin(lat1)*Math.sin(lat2));
  return { lat: lat2 * 180 / Math.PI, lon: lon2 * 180 / Math.PI };
}

function angleDiff(a, b) {
  let d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

// ===== MAIN AR & AI LOOP =====
let frameCount = 0;
async function gameLoop() {
  arCanvas.width = window.innerWidth;
  arCanvas.height = window.innerHeight;
  arCtx.clearRect(0, 0, arCanvas.width, arCanvas.height);

  // Run AI every 3rd frame for smooth 60fps UI & battery saving
  frameCount++;
  if (detector && video.readyState >= 2 && frameCount % 3 === 0) {
    try {
      state.lastPoses = await detector.estimatePoses(video);
    } catch (e) {}
  }

  // Draw AI hitboxes
  drawPoses();

  // Check active grenades
  processGrenades();

  // Draw tactical radar
  drawRadar(radarCtx, radarCanvas.width, radarCanvas.height);
  if (!document.getElementById('spectator-panel').classList.contains('hidden')) {
    drawRadar(specRadarCtx, specRadarCanvas.width, specRadarCanvas.height);
    updateTeammateList();
  }

  requestAnimationFrame(gameLoop);
}

function mapVideoToScreen(vx, vy) {
  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 480;
  const cw = arCanvas.width;
  const ch = arCanvas.height;
  const scale = Math.max(cw / vw, ch / vh);
  const offsetX = (cw - vw * scale) / 2;
  const offsetY = (ch - vh * scale) / 2;
  return { x: vx * scale + offsetX, y: vy * scale + offsetY, scale };
}

function getTargetBoxes(pose) {
  const kp = pose.keypoints;
  const nose = kp[0];
  const lSh = kp[5], rSh = kp[6];
  const lHip = kp[11], rHip = kp[12];
  if (!nose || nose.score < 0.25) return null;

  const nPos = mapVideoToScreen(nose.x, nose.y);
  let shoulderW = 80;
  if (lSh.score > 0.25 && rSh.score > 0.25) {
    const p1 = mapVideoToScreen(lSh.x, lSh.y);
    const p2 = mapVideoToScreen(rSh.x, rSh.y);
    shoulderW = Math.max(30, Math.abs(p1.x - p2.x));
  }

  const headRadius = shoulderW * 0.42;
  const headBox = { x: nPos.x - headRadius, y: nPos.y - headRadius, w: headRadius * 2, h: headRadius * 2 };

  let bodyTop = nPos.y + headRadius;
  let bodyBottom = bodyTop + shoulderW * 1.6;
  if (lHip.score > 0.2 && rHip.score > 0.2) {
    const h1 = mapVideoToScreen(lHip.x, lHip.y);
    bodyBottom = Math.max(bodyTop + 40, h1.y + 30);
  }
  const bodyBox = { x: nPos.x - shoulderW * 0.65, y: bodyTop, w: shoulderW * 1.3, h: bodyBottom - bodyTop };

  return { headBox, bodyBox };
}

function drawPoses() {
  state.lastPoses.forEach(pose => {
    const boxes = getTargetBoxes(pose);
    if (!boxes) return;
    // Subtle tactical target brackets
    arCtx.strokeStyle = 'rgba(239, 68, 68, 0.7)';
    arCtx.lineWidth = 2;
    arCtx.strokeRect(boxes.headBox.x, boxes.headBox.y, boxes.headBox.w, boxes.headBox.h);

    arCtx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    arCtx.strokeRect(boxes.bodyBox.x, boxes.bodyBox.y, boxes.bodyBox.w, boxes.bodyBox.h);
  });
}

// ===== SHOOTING & HIT DETECTION =====
document.getElementById('btn-fire').onclick = () => {
  if (!state.alive) return;
  const wpn = state.weapons[state.weaponIdx];
  if (wpn.mag <= 0) {
    playSound('reload');
    addKillfeed('Out of ammo! Press RELOAD');
    return;
  }

  wpn.mag--;
  playSound('shoot');
  if (navigator.vibrate) navigator.vibrate(40);
  const modelEl = document.getElementById('weapon-model');
  modelEl.classList.add('recoil');
  setTimeout(() => modelEl.classList.remove('recoil'), 90);
  updateHud();

  // Check if crosshair hits any AI detected human (Head vs Body)
  const cx = arCanvas.width / 2;
  const cy = arCanvas.height / 2;
  let hitType = null; // 'head' or 'body'

  for (const pose of state.lastPoses) {
    const boxes = getTargetBoxes(pose);
    if (!boxes) continue;
    const h = boxes.headBox;
    const b = boxes.bodyBox;
    if (cx >= h.x && cx <= h.x + h.w && cy >= h.y && cy <= h.y + h.h) {
      hitType = 'head';
      break;
    }
    if (cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h) {
      hitType = 'body';
      break;
    }
  }

  if (!hitType) return;

  const dmg = hitType === 'head' ? wpn.headDmg : wpn.bodyDmg;
  showHitMarker(hitType === 'head');
  if (hitType === 'head') playSound('headshot');

  if (state.isSolo) {
    addKillfeed(`BOT ${hitType === 'head' ? 'HEADSHOT!' : 'BODY HIT'} (-${dmg} HP)`);
    return;
  }

  // Find enemy in front of our compass direction (or nearest enemy if Indoor Mode is ON)
  let target = null;
  let bestScore = 9999;
  Object.values(state.players).forEach(p => {
    if (p.id === state.id || p.team === state.team || !p.alive) return;
    if (state.indoorMode) {
      target = p;
    } else {
      const dist = haversineMeters(state.lat, state.lon, p.lat, p.lon);
      const brng = bearingDegrees(state.lat, state.lon, p.lat, p.lon);
      const diff = angleDiff(state.heading, brng);
      if (diff < 40 && dist < 120 && diff < bestScore) {
        bestScore = diff;
        target = p;
      }
    }
  });

  if (target) {
    const msg = {
      type: 'hit',
      targetId: target.id,
      targetName: target.name,
      shooterName: state.name,
      dmg,
      isHeadshot: hitType === 'head'
    };
    if (state.isHost) {
      sendNet(msg);
      addKillfeed(`You ${hitType === 'head' ? 'HEADSHOT' : 'hit'} ${target.name} (-${dmg})`);
    } else {
      sendNet(msg);
    }
  }
};

function showHitMarker(isHead) {
  const hm = document.getElementById('hit-marker');
  hm.style.color = isHead ? '#facc15' : '#ef4444';
  hm.classList.remove('hidden');
  setTimeout(() => hm.classList.add('hidden'), 150);
}

// ===== GRENADES =====
document.getElementById('btn-grenade').onclick = () => {
  if (!state.alive || state.grenades <= 0) return;
  state.grenades--;
  updateHud();

  const landing = projectPoint(state.lat || 0, state.lon || 0, state.heading, 10);
  const nade = {
    id: 'n-' + Date.now(),
    lat: landing.lat,
    lon: landing.lon,
    explodeAt: Date.now() + 3000,
    ownerName: state.name
  };
  state.activeGrenades.push(nade);
  sendNet({ type: 'grenade', grenade: nade });
  addKillfeed('GRENADE THROWN! (3s)');
};

function processGrenades() {
  const now = Date.now();
  for (let i = state.activeGrenades.length - 1; i >= 0; i--) {
    const g = state.activeGrenades[i];
    if (now >= g.explodeAt) {
      state.activeGrenades.splice(i, 1);
      playSound('explosion');
      if (navigator.vibrate) navigator.vibrate([120, 40, 180]);

      const dist = state.indoorMode ? 3 : haversineMeters(state.lat, state.lon, g.lat, g.lon);
      if (dist <= 7 && state.alive) {
        const dmg = Math.max(20, Math.round(100 - dist * 12));
        applyDamage(dmg, `${g.ownerName}'s Grenade`, false);
      }
      addKillfeed(`BOOM! ${g.ownerName}'s grenade exploded!`);
    }
  }
}

// ===== DAMAGE, DEATH & SPECTATOR =====
function applyDamage(dmg, attackerName, isHead) {
  if (!state.alive) return;
  state.hp = Math.max(0, state.hp - dmg);
  updateHud();
  if (navigator.vibrate) navigator.vibrate(150);

  const flash = document.getElementById('damage-flash');
  flash.classList.remove('hidden');
  setTimeout(() => flash.classList.add('hidden'), 250);

  if (state.hp <= 0) {
    state.alive = false;
    document.getElementById('killed-by-text').textContent = `Killed by ${attackerName}${isHead ? ' (HEADSHOT)' : ''}`;
    document.getElementById('death-screen').classList.remove('hidden');
  }
}

document.getElementById('btn-respawn').onclick = () => {
  state.hp = 100;
  state.alive = true;
  state.weapons.forEach(w => { w.mag = w.maxMag; w.reserve = 90; });
  state.grenades = 2;
  document.getElementById('death-screen').classList.add('hidden');
  document.getElementById('spectator-panel').classList.add('hidden');
  updateHud();
};

document.getElementById('btn-spectate').onclick = () => {
  document.getElementById('spectator-panel').classList.remove('hidden');
};
document.getElementById('btn-close-spec').onclick = () => {
  document.getElementById('spectator-panel').classList.add('hidden');
};

function updateTeammateList() {
  const list = document.getElementById('teammate-list');
  list.innerHTML = '';
  Object.values(state.players).forEach(p => {
    if (p.team !== state.team) return;
    const div = document.createElement('div');
    div.className = 'tm-card';
    div.innerHTML = `<span>${p.name} (${p.skin})</span><span style="color:${p.alive ? '#4ade80' : '#ef4444'}">${p.alive ? p.hp + ' HP' : 'DEAD'}</span>`;
    list.appendChild(div);
  });
}

// ===== RADAR DRAWING =====
function drawRadar(ctx, w, h) {
  ctx.clearRect(0, 0, w, h);
  const cx = w / 2, cy = h / 2;
  const maxDist = 40; // 40m radius

  // Grid circles
  ctx.strokeStyle = 'rgba(34, 197, 94, 0.3)';
  ctx.lineWidth = 1;
  [0.33, 0.66, 1].forEach(r => {
    ctx.beginPath();
    ctx.arc(cx, cy, (w / 2 - 4) * r, 0, Math.PI * 2);
    ctx.stroke();
  });

  // Self facing cone
  ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, w * 0.35, -Math.PI/2 - 0.35, -Math.PI/2 + 0.35);
  ctx.closePath();
  ctx.fill();

  // Self dot
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.fill();

  // Other players relative to my compass heading
  Object.values(state.players).forEach(p => {
    if (p.id === state.id || !p.alive) return;
    const dist = Math.min(maxDist, haversineMeters(state.lat, state.lon, p.lat, p.lon));
    const brng = bearingDegrees(state.lat, state.lon, p.lat, p.lon);
    const relAngle = (brng - state.heading - 90) * Math.PI / 180;
    const r = (dist / maxDist) * (w / 2 - 8);
    const px = cx + Math.cos(relAngle) * r;
    const py = cy + Math.sin(relAngle) * r;

    ctx.fillStyle = p.team === state.team ? '#4ade80' : '#ef4444';
    ctx.beginPath();
    ctx.arc(px, py, 4, 0, Math.PI * 2);
    ctx.fill();
  });

  // Grenades on radar
  state.activeGrenades.forEach(g => {
    const dist = Math.min(maxDist, haversineMeters(state.lat, state.lon, g.lat, g.lon));
    const brng = bearingDegrees(state.lat, state.lon, g.lat, g.lon);
    const relAngle = (brng - state.heading - 90) * Math.PI / 180;
    const r = (dist / maxDist) * (w / 2 - 8);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(cx + Math.cos(relAngle) * r - 3, cy + Math.sin(relAngle) * r - 3, 6, 6);
  });
}

// ===== UTILITY BUTTONS & HUD =====
document.getElementById('btn-reload').onclick = () => {
  const wpn = state.weapons[state.weaponIdx];
  const needed = wpn.maxMag - wpn.mag;
  const take = Math.min(needed, wpn.reserve);
  wpn.mag += take;
  wpn.reserve -= take;
  playSound('reload');
  updateHud();
};

document.getElementById('btn-switch-wpn').onclick = () => {
  state.weaponIdx = (state.weaponIdx + 1) % state.weapons.length;
  const wpn = state.weapons[state.weaponIdx];
  document.getElementById('crosshair').classList.toggle('sniper-zoom', wpn.zoom);
  video.style.transform = wpn.zoom ? 'scale(1.8)' : 'scale(1)';
  updateHud();
};

document.getElementById('btn-indoor').onclick = (e) => {
  state.indoorMode = !state.indoorMode;
  e.target.textContent = `INDOOR: ${state.indoorMode ? 'ON' : 'OFF'}`;
  e.target.style.borderColor = state.indoorMode ? '#4ade80' : '#475569';
};

function updateHud() {
  const wpn = state.weapons[state.weaponIdx];
  document.getElementById('hp-bar').style.width = state.hp + '%';
  document.getElementById('hp-text').textContent = `HP: ${state.hp}`;
  document.getElementById('weapon-name').textContent = wpn.name;
  document.getElementById('ammo-text').textContent = `${wpn.mag} / ${wpn.reserve}`;
  document.getElementById('nade-count').textContent = state.grenades;
}

function addKillfeed(text) {
  const kf = document.getElementById('killfeed');
  const div = document.createElement('div');
  div.className = 'kf-msg';
  div.textContent = text;
  kf.prepend(div);
  setTimeout(() => div.remove(), 4000);
}
