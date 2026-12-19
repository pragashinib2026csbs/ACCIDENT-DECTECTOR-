/* ==========================================================================
   AEGIS-3 TACTICAL EMERGENCY DISPATCH & TELEMETRY ENGINE
   SDG-3 Prototype Application | Team The Innovators
   ========================================================================== */

// --- GLOBAL APPLICATION STATE ---
const STATE = {
  audioEnabled: true,
  isEmergencyActive: true,
  countdownSecs: 300,
  countdownInterval: null,
  goldenHourRemainingSecs: 54 * 60 + 12,
  goldenHourInterval: null,
  currentG: 1.02,
  currentRoll: 64,
  currentPitch: 12,
  currentYaw: 182,
  map: null,
  ambulanceMarker: null,
  crashMarker: null,
  ambulancePolyline: null,
  deadZonePolygon: null,
  ambulanceProgressIndex: 0,
  gHistoryX: new Array(60).fill(1.0),
  gHistoryY: new Array(60).fill(0.05),
  incidentCoords: [12.7845, 77.8321],
  hospitalCoords: [12.7410, 77.8205]
};

// --- AUDIO SYNTHESIZER (WEB AUDIO API) ---
let audioCtx = null;
function getAudioContext() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
  return audioCtx;
}

function playTone(freq, type = 'sine', duration = 0.15, gainVal = 0.1) {
  if (!STATE.audioEnabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gainNode = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gainNode.gain.setValueAtTime(gainVal, ctx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.connect(gainNode);
    gainNode.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch (e) {
    console.warn('Audio tone error', e);
  }
}

function playWarningBeep() {
  playTone(880, 'square', 0.12, 0.15);
  setTimeout(() => playTone(1200, 'square', 0.12, 0.15), 130);
}

function playSafeCancelChime() {
  playTone(523.25, 'sine', 0.2, 0.15); // C5
  setTimeout(() => playTone(659.25, 'sine', 0.25, 0.15), 180); // E5
  setTimeout(() => playTone(783.99, 'sine', 0.35, 0.15), 360); // G5
}

function playSirenAlert() {
  if (!STATE.audioEnabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gainNode = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(600, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(950, ctx.currentTime + 0.3);
    osc.frequency.linearRampToValueAtTime(600, ctx.currentTime + 0.6);
    gainNode.gain.setValueAtTime(0.12, ctx.currentTime);
    gainNode.gain.linearRampToValueAtTime(0.01, ctx.currentTime + 0.65);
    osc.connect(gainNode);
    gainNode.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.65);
  } catch (e) {}
}

// --- INITIALIZE APPLICATION UPON DOM READY ---
document.addEventListener('DOMContentLoaded', () => {
  initMap();
  initGForceGraph();
  initNightCamSimulation();
  startGoldenHourClock();
  setupEventListeners();

  // Highlight initial active incident
  updateAttitudeVisualizer(STATE.currentRoll, STATE.currentPitch);

  // Directly handle incoming crash warning from accident_alert_demo.html
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('crash') === '1') {
    setTimeout(() => {
      triggerCrashScenario();
    }, 300);
  }
});

// ================= LEAFLET TACTICAL MAP =================
function initMap() {
  // Center around isolated stretch of NH 44
  STATE.map = L.map('tacticalMap', {
    zoomControl: false,
    attributionControl: false
  }).setView(STATE.incidentCoords, 14);

  // CartoDB Dark Matter tiles (Dark Tactical Command Center style)
  L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
    maxZoom: 19,
    subdomains: 'abcd'
  }).addTo(STATE.map);

  // Re-position zoom controls to bottom-right
  L.control.zoom({ position: 'bottomright' }).addTo(STATE.map);

  // 1. Crash Site Pulsing Beacon Marker
  const beaconIcon = L.divIcon({
    className: 'beacon-pulse-icon',
    html: `
      <div class="beacon-pulse">
        <div class="wave"></div>
        <div class="core"></div>
      </div>
    `,
    iconSize: [24, 24],
    iconAnchor: [12, 12]
  });

  STATE.crashMarker = L.marker(STATE.incidentCoords, { icon: beaconIcon })
    .addTo(STATE.map)
    .bindPopup(`
      <div style="font-family:Inter,sans-serif; color:#111; font-size:12px; line-height:1.4;">
        <strong style="color:#d32f2f;">🚨 CRASH IMPACT CONFIRMED</strong><br/>
        <strong>Vehicle:</strong> KA-05-EV-4192 (Yamaha R15)<br/>
        <strong>Decel:</strong> 19.2G | <strong>Tilt:</strong> 68°<br/>
        <strong>Telemetry:</strong> SIM800L SMS Direct-Link<br/>
        <small style="color:#555;">Lat: 12.7845°N, Lng: 77.8321°E</small>
      </div>
    `)
    .openPopup();

  // 2. Hospital / Trauma Center Marker
  const hospitalIcon = L.divIcon({
    className: 'hosp-marker',
    html: `<div style="background:#00d2ff; color:#000; border-radius:50%; width:26px; height:26px; display:flex; align-items:center; justify-content:center; font-weight:800; font-size:14px; border:2px solid #fff; box-shadow:0 0 10px #00d2ff;">🏥</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13]
  });

  L.marker(STATE.hospitalCoords, { icon: hospitalIcon })
    .addTo(STATE.map)
    .bindPopup(`
      <div style="font-family:Inter,sans-serif; color:#111; font-size:12px;">
        <strong>Hosur Government Trauma Hospital</strong><br/>
        <span style="color:#2e7d32;">● Emergency Triage Unit Standby</span><br/>
        <small>Distance: 6.8 km via NH 44</small>
      </div>
    `);

  // 3. Ambulance Moving Marker
  const ambIcon = L.divIcon({
    className: 'amb-marker',
    html: `<div style="background:#ff9f0a; color:#000; border-radius:6px; padding:3px 6px; font-weight:700; font-size:11px; border:1px solid #fff; box-shadow:0 0 12px #ff9f0a; display:flex; align-items:center; gap:4px;">🚑 AMB-04</div>`,
    iconSize: [75, 24],
    iconAnchor: [37, 12]
  });

  STATE.ambulanceMarker = L.marker([12.7520, 77.8240], { icon: ambIcon })
    .addTo(STATE.map)
    .bindPopup(`
      <div style="font-family:Inter,sans-serif; color:#111; font-size:12px;">
        <strong>108 Advanced Life Support Unit 04</strong><br/>
        Status: En Route to Crash Site<br/>
        Speed: 74 km/h | ETA: ~6 mins
      </div>
    `);

  // 4. Ambulance Route Polyline
  const routePoints = [
    STATE.hospitalCoords,
    [12.7520, 77.8240],
    [12.7630, 77.8280],
    [12.7740, 77.8305],
    STATE.incidentCoords
  ];

  STATE.ambulancePolyline = L.polyline(routePoints, {
    color: '#ff9f0a',
    weight: 4,
    opacity: 0.85,
    dashArray: '8, 8'
  }).addTo(STATE.map);

  // 5. Weak 4G Cellular Dead-Zone Polygon (Illustrating SMS Resilience)
  const deadZoneCoords = [
    [12.7750, 77.8200],
    [12.7950, 77.8220],
    [12.7990, 77.8450],
    [12.7730, 77.8420]
  ];

  STATE.deadZonePolygon = L.polygon(deadZoneCoords, {
    color: '#ff3b30',
    weight: 1,
    fillColor: '#ff3b30',
    fillOpacity: 0.12,
    dashArray: '4, 4'
  }).addTo(STATE.map).bindTooltip("📡 Weak 4G Zone: SMS-Only Emergency Fallback", { permanent: false, direction: "center" });

  // Update HUD coordinates on mousemove
  STATE.map.on('mousemove', (e) => {
    const lat = e.latlng.lat.toFixed(4);
    const lng = e.latlng.lng.toFixed(4);
    const el = document.getElementById('cursorCoordinates');
    if (el) el.textContent = `${lat}° N, ${lng}° E`;
  });

  // Start continuous simulated ambulance movement
  startAmbulanceMovement(routePoints);
}

function startAmbulanceMovement(points) {
  let step = 0;
  setInterval(() => {
    if (!STATE.ambulanceMarker) return;
    step = (step + 1) % 40;
    // Interpolate between point 1 and incident
    const t = step / 40;
    const lat = 12.7520 + (STATE.incidentCoords[0] - 12.7520) * t;
    const lng = 77.8240 + (STATE.incidentCoords[1] - 77.8240) * t;
    STATE.ambulanceMarker.setLatLng([lat, lng]);
  }, 1200);
}

function resetMapView() {
  if (STATE.map) {
    STATE.map.flyTo(STATE.incidentCoords, 14, { duration: 1.2 });
  }
}

// ================= G-FORCE REAL-TIME OSCILLOSCOPE CANVAS =================
function initGForceGraph() {
  const canvas = document.getElementById('gForceCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  function render() {
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Grid lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    for (let y = 20; y < h; y += 25) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Threshold indicator line at 4.0G
    const threshY = h - (4.0 / 22) * h;
    ctx.strokeStyle = '#eab308';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, threshY);
    ctx.lineTo(w, threshY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Shift history with subtle random road noise
    const noise = (Math.random() - 0.5) * 0.12;
    STATE.gHistoryX.push(STATE.currentG + noise);
    STATE.gHistoryX.shift();

    // Decay current G back toward 1.0G normal gravity over time
    if (STATE.currentG > 1.05) {
      STATE.currentG += (1.0 - STATE.currentG) * 0.05;
    }

    // Draw X-Axis Waveform (Impact decel)
    ctx.strokeStyle = '#ff3b30';
    ctx.lineWidth = 2;
    ctx.beginPath();
    const step = w / (STATE.gHistoryX.length - 1);
    for (let i = 0; i < STATE.gHistoryX.length; i++) {
      const val = STATE.gHistoryX[i];
      const y = h - (val / 22) * h;
      if (i === 0) ctx.moveTo(0, y);
      else ctx.lineTo(i * step, y);
    }
    ctx.stroke();

    // Update digital readout in header
    const gValEl = document.getElementById('currentGVal');
    if (gValEl) {
      gValEl.textContent = `${STATE.currentG.toFixed(2)} G`;
    }

    requestAnimationFrame(render);
  }

  requestAnimationFrame(render);
}

// ================= ATTITUDE & GYROSCOPE ORIENTATION =================
function updateAttitudeVisualizer(roll, pitch) {
  const sil = document.getElementById('vehicleSilhouette');
  if (sil) {
    sil.style.transform = `rotate(${roll}deg) translateY(${pitch * 0.3}px)`;
  }
  const rEl = document.getElementById('valRoll');
  const pEl = document.getElementById('valPitch');
  const aEl = document.getElementById('currentAngleVal');
  if (rEl) rEl.textContent = `${Math.round(roll)}°`;
  if (pEl) pEl.textContent = `${Math.round(pitch)}°`;
  if (aEl) aEl.textContent = `${Math.round(roll)}° ROLL`;
}

// ================= HIGHWAY NIGHT VISION POLE CAM SIMULATION =================
function initNightCamSimulation() {
  const canvas = document.getElementById('nightCamCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let frame = 0;

  function drawCam() {
    frame++;
    const w = canvas.width;
    const h = canvas.height;

    // Dark infrared green/monochrome background
    ctx.fillStyle = '#06130d';
    ctx.fillRect(0, 0, w, h);

    // Highway horizon and road perspective
    ctx.strokeStyle = '#0e3a24';
    ctx.lineWidth = 2;
    ctx.beginPath();
    // Road vanishing point
    ctx.moveTo(w / 2, 60);
    ctx.lineTo(w * 0.15, h);
    ctx.moveTo(w / 2, 60);
    ctx.lineTo(w * 0.85, h);
    ctx.stroke();

    // Road dash lines
    ctx.strokeStyle = '#175c39';
    ctx.setLineDash([8, 12]);
    ctx.beginPath();
    ctx.moveTo(w / 2, 60);
    ctx.lineTo(w / 2, h);
    ctx.stroke();
    ctx.setLineDash([]);

    // Downed vehicle silhouette on shoulder
    ctx.fillStyle = '#1c774a';
    ctx.save();
    ctx.translate(w * 0.65, h * 0.72);
    ctx.rotate((58 * Math.PI) / 180);
    ctx.fillRect(-22, -10, 44, 20);
    ctx.fillStyle = '#0b2e1c';
    ctx.beginPath();
    ctx.arc(-14, 12, 6, 0, Math.PI * 2);
    ctx.arc(14, 12, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Hazard blinking light from device
    if (Math.sin(frame * 0.15) > 0) {
      ctx.fillStyle = 'rgba(255, 60, 40, 0.85)';
      ctx.beginPath();
      ctx.arc(w * 0.67, h * 0.70, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Dynamic scanline effect
    ctx.fillStyle = 'rgba(0, 255, 100, 0.04)';
    const scanY = (frame * 1.5) % h;
    ctx.fillRect(0, scanY, w, 2);

    // Noise grain
    for (let i = 0; i < 40; i++) {
      const rx = Math.random() * w;
      const ry = Math.random() * h;
      ctx.fillStyle = 'rgba(100, 255, 160, 0.06)';
      ctx.fillRect(rx, ry, 1, 1);
    }

    requestAnimationFrame(drawCam);
  }

  requestAnimationFrame(drawCam);
}

// ================= GOLDEN HOUR COUNTDOWN TIMER =================
function startGoldenHourClock() {
  const timerEl = document.getElementById('goldenHourTimer');
  if (!timerEl) return;

  STATE.goldenHourInterval = setInterval(() => {
    if (STATE.goldenHourRemainingSecs > 0) {
      STATE.goldenHourRemainingSecs--;
      const mins = Math.floor(STATE.goldenHourRemainingSecs / 60);
      const secs = STATE.goldenHourRemainingSecs % 60;
      timerEl.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')} remaining`;
    }
  }, 1000);
}

// ================= 5-MINUTE CONFIRMATION & FALSE ALARM LOGIC =================
function formatCountdown(secs) {
  const mins = Math.floor(secs / 60);
  const remSecs = secs % 60;
  return `${String(mins).padStart(2, '0')}:${String(remSecs).padStart(2, '0')}`;
}

function triggerCrashScenario() {
  // 1. Spike the telemetry sensors
  STATE.currentG = 19.2;
  STATE.currentRoll = 68;
  STATE.currentPitch = 14;
  updateAttitudeVisualizer(STATE.currentRoll, STATE.currentPitch);

  // 2. Open confirmation window
  const hud = document.getElementById('confirmationWindow');
  if (hud) hud.classList.add('visible');

  // 3. Reset countdown (5 minutes = 300 seconds)
  STATE.countdownSecs = 300;
  const numEl = document.getElementById('countdownSeconds');
  const progEl = document.getElementById('countdownProgress');

  if (numEl) numEl.textContent = formatCountdown(STATE.countdownSecs);
  if (progEl) progEl.style.width = '100%';

  // 4. Play initial warning sound
  playWarningBeep();

  // Clear existing if any
  if (STATE.countdownInterval) clearInterval(STATE.countdownInterval);

  STATE.countdownInterval = setInterval(() => {
    STATE.countdownSecs--;
    if (numEl) numEl.textContent = formatCountdown(STATE.countdownSecs);

    if (progEl) {
      const pct = (STATE.countdownSecs / 300) * 100;
      progEl.style.width = `${pct}%`;
    }

    playWarningBeep();

    if (STATE.countdownSecs <= 0) {
      clearInterval(STATE.countdownInterval);
      dispatchConfirmedCrash();
    }
  }, 1000);

  // Focus map on incident
  resetMapView();

  // Update status pill
  const pill = document.getElementById('eventLogPill');
  if (pill) pill.textContent = '⚠️ MPU6050: 19.2G Impact Registered! Awaiting 5m driver abort...';
}

function userCancelCrash() {
  if (STATE.countdownInterval) clearInterval(STATE.countdownInterval);
  const hud = document.getElementById('confirmationWindow');
  if (hud) hud.classList.remove('visible');

  playSafeCancelChime();

  // Restore telemetry
  STATE.currentG = 1.0;
  STATE.currentRoll = 0;
  STATE.currentPitch = 0;
  updateAttitudeVisualizer(0, 0);

  // Add cancellation log to chat stream
  appendChatMessage(
    'ESP32 CANCEL INPUT DETECTED',
    'Driver pressed cancel button on dashboard. Impact flagged as false alarm. Emergency SMS aborted.',
    'system'
  );

  const pill = document.getElementById('eventLogPill');
  if (pill) pill.textContent = '🟢 Cancelled by driver: False alarm prevented! No resources wasted.';
}

function accelerateDispatch() {
  if (STATE.countdownInterval) clearInterval(STATE.countdownInterval);
  dispatchConfirmedCrash();
}

function dispatchConfirmedCrash() {
  const hud = document.getElementById('confirmationWindow');
  if (hud) hud.classList.remove('visible');

  playSirenAlert();

  // Append RapidSOS event messages
  appendChatMessage(
    'AUTOMATED SMS DISPATCH ENGINE',
    'No abort received within 5 minutes. High severity rollover confirmed. SIM800L fired emergency SMS payload to 108 Emergency Control & Family Contacts.',
    'emergency'
  );

  appendChatMessage(
    '108 HIGHWAY EMERGENCY POLICE',
    'Ambulance Unit AMB-04 flagged priority green corridor along NH 44 Mile 142. Trajectory locked.',
    'responder'
  );

  const pill = document.getElementById('eventLogPill');
  if (pill) pill.textContent = '🚨 Crash Confirmed! SIM800L dispatched SMS to Hospital & Police.';

  // Show SMS packet viewer for verification
  setTimeout(() => {
    openSMSViewer();
  }, 800);
}

// ================= HACKATHON DEMO EVENT SIMULATOR =================
function simulateEvent(type) {
  const pill = document.getElementById('eventLogPill');

  if (type === 'pothole') {
    STATE.currentG = 2.2;
    STATE.currentRoll = 4;
    STATE.currentPitch = 2;
    updateAttitudeVisualizer(4, 2);
    playTone(300, 'sine', 0.1, 0.08);
    if (pill) pill.textContent = '🛡️ DSP Filter: Pothole vibration (2.2G, <30ms) detected & ignored. Safe.';
    appendChatMessage('EDGE DSP FILTER', 'Road bump/pothole signature detected (2.2G). Below critical threshold. Filtered out.', 'system');
  } else if (type === 'braking') {
    STATE.currentG = 3.4;
    STATE.currentRoll = 2;
    STATE.currentPitch = -8;
    updateAttitudeVisualizer(2, -8);
    playTone(400, 'triangle', 0.15, 0.1);
    if (pill) pill.textContent = '🛡️ DSP Filter: Hard braking (3.4G, linear pitch). False alarm prevented.';
    appendChatMessage('EDGE DSP FILTER', 'Hard braking profile detected (3.4G). Normal vehicle orientation maintained. Filtered out.', 'system');
  } else if (type === 'rollover') {
    triggerCrashScenario();
  }
}

// ================= RAPIDSOS MODAL & CHAT ENGINE =================
function openDispatchModal(e) {
  if (e) e.stopPropagation();
  const modal = document.getElementById('rapidsosModal');
  if (modal) {
    modal.style.display = 'flex';
  }
}

function closeModal() {
  const modal = document.getElementById('rapidsosModal');
  if (modal) modal.style.display = 'none';
}

function minimizeModal() {
  const modal = document.getElementById('rapidsosModal');
  if (modal) {
    modal.style.height = modal.style.height === '45px' ? 'auto' : '45px';
  }
}

function appendChatMessage(sender, text, type = 'system') {
  const container = document.getElementById('chatMessageLog');
  if (!container) return;

  const now = new Date();
  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const bubble = document.createElement('div');
  bubble.className = `chat-bubble ${type}`;
  bubble.innerHTML = `
    <span class="bubble-sender">${sender}</span>
    <span class="bubble-text">${text}</span>
    <span class="bubble-time">${timeStr}</span>
  `;

  container.appendChild(bubble);
  container.scrollTop = container.scrollHeight;
}

function handleChatSubmit(e) {
  if (e.key === 'Enter') {
    sendCustomDispatcherMsg();
  }
}

function sendCustomDispatcherMsg() {
  const input = document.getElementById('dispatcherMsgInput');
  if (!input || !input.value.trim()) return;

  appendChatMessage('CENTRAL DISPATCHER', input.value.trim(), 'responder');
  input.value = '';

  // Simulate responder acknowledgement
  setTimeout(() => {
    appendChatMessage('AMB-04 PARAMEDIC', 'Copy that Dispatch, approaching scene in 4 minutes. Preparing spinal board and trauma kit.', 'responder');
    playTone(900, 'sine', 0.1, 0.05);
  }, 1200);
}

// ================= SMS MODAL VIEWER =================
function openSMSViewer() {
  const modal = document.getElementById('smsModal');
  if (modal) modal.classList.add('open');
}

function closeSMSViewer() {
  const modal = document.getElementById('smsModal');
  if (modal) modal.classList.remove('open');
}

function copySMS() {
  const text = `[SOS CRASH ALERT]\nVehicle: KA-05-EV-4192\nTime: 02:41:19 AM IST\nG-Force: 19.2G | Tilt: 68 deg\nGPS: 12.7845 N, 77.8321 E\nMaps: https://maps.google.com/?q=12.7845,77.8321\nStatus: Rider unresponsive (5m cancel window expired).`;
  navigator.clipboard.writeText(text).then(() => {
    alert('Emergency SMS payload copied to clipboard!');
  });
}

function triggerSimulatedSMS(e) {
  if (e) e.stopPropagation();
  openSMSViewer();
}

// ================= BOTTOM DRAWER ACCORDION =================
function toggleBottomDrawer() {
  const drawer = document.getElementById('bottomDrawer');
  if (drawer) {
    drawer.classList.toggle('expanded');
  }
}

function toggleBOM() {
  const bom = document.getElementById('bomTable');
  if (bom) bom.classList.toggle('open');
}

function focusIncident() {
  resetMapView();
  openDispatchModal();
}

function viewTelemetry(vehId) {
  alert(`Telemetry stream for vehicle ${vehId} loaded: Sensors operating within normal highway safety thresholds.`);
}

// ================= EVENT LISTENERS SETUP =================
function setupEventListeners() {
  // Audio toggle
  const audioBtn = document.getElementById('audioToggleBtn');
  if (audioBtn) {
    audioBtn.addEventListener('click', () => {
      STATE.audioEnabled = !STATE.audioEnabled;
      audioBtn.classList.toggle('active', STATE.audioEnabled);
      const textSpan = audioBtn.querySelector('span');
      if (textSpan) {
        textSpan.textContent = STATE.audioEnabled ? 'ALARM ON' : 'ALARM MUTED';
      }
      if (STATE.audioEnabled) playTone(880, 'sine', 0.1, 0.1);
    });
  }

  // Manual simulate crash button in top bar
  const simBtn = document.getElementById('manualSimulateCrashBtn');
  if (simBtn) {
    simBtn.addEventListener('click', () => {
      triggerCrashScenario();
    });
  }

  // Map layer toggle: coverage heatmap
  const heatBtn = document.getElementById('toggleHeatmapBtn');
  if (heatBtn) {
    heatBtn.addEventListener('click', () => {
      heatBtn.classList.toggle('active');
      if (STATE.deadZonePolygon) {
        if (heatBtn.classList.contains('active')) {
          STATE.deadZonePolygon.addTo(STATE.map);
        } else {
          STATE.map.removeLayer(STATE.deadZonePolygon);
        }
      }
    });
  }

  // Map layer toggle: ambulance route
  const ambRouteBtn = document.getElementById('toggleAmbulanceRouteBtn');
  if (ambRouteBtn) {
    ambRouteBtn.addEventListener('click', () => {
      ambRouteBtn.classList.toggle('active');
      if (STATE.ambulancePolyline) {
        if (ambRouteBtn.classList.contains('active')) {
          STATE.ambulancePolyline.addTo(STATE.map);
        } else {
          STATE.map.removeLayer(STATE.ambulancePolyline);
        }
      }
    });
  }

  // Filter tabs in left sidebar
  document.querySelectorAll('.filter-tabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.filter-tabs .tab-btn').forEach((b) => b.classList.remove('active'));
      this.classList.add('active');
      const filter = this.getAttribute('data-filter');
      const card = document.getElementById('activeIncidentCard');
      if (card) {
        card.style.display = (filter === 'resolved') ? 'none' : 'flex';
      }
    });
  });
}
