const $ = id => document.getElementById(id);
const CLIP_SECONDS = 30;
const audio = new Audio();       // one element, unlocked by the first tap, reused for every song
const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });
let songs = {}, stream = null, state = 'start', faceDownSince = 0, wakeLock = null;

const songsReady = loadSongs();
async function loadSongs() {
  const r = await fetch('songs.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error('songs.json ' + r.status);
  songs = await r.json();
}
songsReady.catch(() => {});      // reported when the player taps Start

function show(id) { for (const s of ['start', 'scan', 'song']) $(s).hidden = s !== id; }

function silence() {             // 0.1 s of silence as a WAV file
  const n = 800, b = new DataView(new ArrayBuffer(44 + n));
  const str = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); b.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); b.setUint32(16, 16, true);
  b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 8000, true);
  b.setUint32(28, 8000, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true);
  str(36, 'data'); b.setUint32(40, n, true);
  for (let i = 0; i < n; i++) b.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}

async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state !== 'start') { keepAwake(); if (state === 'scan') startScan(); }
});

$('go').onclick = async () => {
  // iOS only allows these when requested directly inside a tap, so start both before any await.
  audio.src = silence();
  audio.play().catch(() => {});
  const motion = window.DeviceOrientationEvent?.requestPermission?.().catch(() => 'denied');
  $('go').disabled = true;
  $('startMsg').textContent = '';
  try {
    await motion;                // if refused, the Play button still works
    await songsReady.catch(loadSongs);
    window.addEventListener('deviceorientation', onTilt);
    keepAwake();
    await startScan();
  } catch (e) {
    state = 'start'; show('start');
    $('startMsg').textContent = e.name === 'NotAllowedError'
      ? 'Bez kamery to nepůjde. Povolte ji a načtěte stránku znovu.'
      : 'Něco se nepovedlo. Zkontrolujte internet a zkuste to znovu.';
  }
  $('go').disabled = false;
};

async function startScan() {
  if (!stream || stream.getTracks().some(t => t.readyState === 'ended')) {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
    });
    $('cam').srcObject = stream;
  }
  stream.getTracks().forEach(t => t.enabled = true);
  const already = state === 'scan';
  state = 'scan'; $('msg').textContent = ''; show('scan');
  await $('cam').play();
  if (!already) scanFrame();
}

function scanFrame() {
  if (state !== 'scan') return;
  const v = $('cam');
  if (v.readyState >= 2 && v.videoWidth) {
    const side = Math.min(v.videoWidth, v.videoHeight), size = Math.min(side, 600);
    canvas.width = canvas.height = size;
    ctx.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, size, size);
    const code = jsQR(ctx.getImageData(0, 0, size, size).data, size, size, { inversionAttempts: 'dontInvert' });
    if (code?.data) {
      if (Object.hasOwn(songs, code.data)) return arm(songs[code.data]);
      $('msg').textContent = 'Tuhle kartu neznám.';
    }
  }
  setTimeout(scanFrame, 120);
}

function arm(url) {
  stream.getTracks().forEach(t => t.enabled = false);
  audio.pause(); audio.src = url; audio.load();
  state = 'armed'; faceDownSince = 0;
  $('song').classList.remove('playing');
  $('title').textContent = 'Položte telefon displejem dolů';
  $('hint').textContent = 'Písnička se spustí sama.';
  $('play').textContent = 'Přehrát'; $('play').hidden = false;
  show('song');
}

function onTilt(e) {
  if (state !== 'armed' || e.beta === null) return;
  const rad = Math.PI / 180;
  const up = Math.cos(e.beta * rad) * Math.cos(e.gamma * rad);   // 1 = screen up, -1 = screen down
  if (up > -0.85) { faceDownSince = 0; return; }
  faceDownSince ||= Date.now();
  if (Date.now() - faceDownSince > 400) play();
}

async function play() {
  const src = audio.src;
  state = 'playing';
  $('song').classList.add('playing');
  $('title').textContent = 'Hraje…';
  $('hint').textContent = 'Kam na časové ose patří?';
  $('play').hidden = true;
  if ('mediaSession' in navigator && window.MediaMetadata)
    navigator.mediaSession.metadata = new MediaMetadata({ title: 'Hádejte!', artist: 'Hity našeho života' });
  try {
    audio.currentTime = 0;
    await audio.play();
  } catch (e) {
    if (audio.src !== src || state !== 'playing') return;        // player already moved on
    finish();
    $('title').textContent = 'Písnička se nespustila';
    $('hint').textContent = e.name === 'NotAllowedError' ? 'Klepněte na Přehrát.' : 'Zkontrolujte internet a klepněte na Přehrát.';
    $('play').textContent = 'Přehrát';
  }
}

function finish() {
  if (state !== 'playing') return;
  audio.pause(); state = 'done';
  $('song').classList.remove('playing');
  $('title').textContent = 'Tak co, kam patří?';
  $('hint').textContent = 'Otočte kartu a zkontrolujte rok.';
  $('play').textContent = 'Přehrát znovu'; $('play').hidden = false;
}
audio.addEventListener('ended', finish);
audio.addEventListener('timeupdate', () => { if (audio.currentTime >= CLIP_SECONDS) finish(); });

$('play').onclick = () => { if (audio.error) audio.load(); play(); };
$('next').onclick = () => {
  audio.pause(); state = 'idle';
  startScan().catch(() => { state = 'start'; show('start'); $('startMsg').textContent = 'Kamera se nespustila. Zkuste to znovu.'; });
};
