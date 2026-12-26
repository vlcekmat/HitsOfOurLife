// Playing without printed cards: the phone draws songs and keeps every timeline.
const GOAL = 10, SAVE = 'hity-hra';
let cards = {}, game = null, chosen = null;   // cards: id -> [name, artist, year]

const cardsReady = loadCards();
async function loadCards() {
  const r = await fetch('cards.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error('cards.json ' + r.status);
  cards = await r.json();
}
cardsReady.then(offerResume, () => {});

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const year = id => cards[id][2];
const player = () => game.players[game.turn];
// No fixed limit; only the deck itself sets one (147 players with 1,331 songs),
// because everyone can hold 9 cards at once and there must be one more to draw.
const maxPlayers = () => Math.floor((Object.keys(cards).length - 1) / (GOAL - 1));

/* Saving, so a locked phone or a reload does not lose the game */
function save() { try { localStorage.setItem(SAVE, JSON.stringify(game)); } catch {} }
function saved() {
  try {
    const g = JSON.parse(localStorage.getItem(SAVE));
    const ids = [...g.players.flatMap(p => p.line), ...g.deck, g.current];
    return ids.every(id => cards[id]) && !g.over ? g : null;
  } catch { return null; }
}
function offerResume() { $('resume').hidden = !saved(); }

/* Who is playing */
function addName(value = '') {
  const row = el('div', 'name'), i = el('input'), x = el('button', 'remove', '✕');
  i.value = value; i.maxLength = 14; i.autocomplete = 'off';
  x.onclick = () => { row.remove(); renumber(); };
  row.append(i, x);
  $('names').append(row);
  renumber();
}
function renumber() {
  const rows = [...$('names').children];
  rows.forEach((row, n) => {
    const [i, x] = row.children;
    i.placeholder = i.ariaLabel = `Hráč ${n + 1}`;
    x.ariaLabel = `Odebrat hráče ${n + 1}`;
    x.hidden = rows.length <= 2;             // a game needs two players
  });
  $('addPlayer').hidden = rows.length >= maxPlayers();
}

async function openDigital(next) {
  const unlocked = unlock();
  $('startMsg').textContent = '';
  try {
    await unlocked;
    await Promise.all([songsReady.catch(loadSongs), cardsReady.catch(loadCards)]);
    next();
  } catch {
    $('startMsg').textContent = 'Něco se nepovedlo. Zkontrolujte internet a zkuste to znovu.';
  }
}
function openSetup() {
  if (!$('names').children.length) (game ? game.players.map(p => p.name) : ['', '']).forEach(n => addName(n));
  show('setup');
}
$('goDigital').onclick = () => openDigital(openSetup);
$('resume').onclick = () => openDigital(() => {
  game = saved();
  if (!game) return offerResume();
  view = digitalView;
  game.result ? showReveal() : startTurn();
});
$('addPlayer').onclick = () => { addName(); $('names').lastChild.firstChild.focus(); };
$('setupBack').onclick = menu;
$('toMenu').onclick = menu;
function menu() { audio.pause(); state = 'start'; offerResume(); show('start'); }

$('deal').onclick = () => {
  const inputs = [...$('names').querySelectorAll('input')];
  let names = inputs.map(i => i.value.trim());
  // Blank boxes are ignored once two people are named; otherwise they become "Hráč 1" and so on.
  names = names.filter(Boolean).length >= 2 ? names.filter(Boolean) : names.map((n, i) => n || `Hráč ${i + 1}`);
  const deck = shuffle(Object.keys(cards));
  game = { players: names.map(name => ({ name, line: [deck.pop()] })), deck, turn: 0, current: null, result: null, over: false };
  draw();
  view = digitalView;
  startTurn();
};

/* A turn */
function draw() {
  if (!game.deck.length) {                    // used up: reshuffle everything that is not on a timeline
    const held = new Set(game.players.flatMap(p => p.line));
    game.deck = shuffle(Object.keys(cards).filter(id => !held.has(id) && id !== game.current));
  }
  game.current = game.deck.pop();
}

function startTurn() {
  chosen = null; save();
  $('who').textContent = `Hraje ${player().name}`;
  $('score').textContent = `${player().line.length} z ${GOAL} karet`;
  drawLine();
  arm(songs[game.current]);
}

const digitalView = {
  armed() { this.text(false, 'Položte telefon displejem dolů, nebo klepněte na Přehrát.', 'Přehrát'); $('skip').hidden = true; show('turn'); },
  playing() { this.text(true, 'Hraje…', ''); $('skip').hidden = true; },
  done() { this.text(false, 'Dohráno. Kam patří?', 'Přehrát znovu'); },
  failed(blocked) {
    this.text(false, blocked ? 'Klepněte na Přehrát.' : 'Písnička se nespustila. Zkontrolujte internet.', 'Přehrát');
    $('skip').hidden = blocked;
  },
  text(spinning, hint, button) {
    $('turn').classList.toggle('playing', spinning);
    $('turnHint').textContent = hint;
    $('turnPlay').textContent = button; $('turnPlay').hidden = !button;
  }
};
$('turnPlay').onclick = play;
$('skip').onclick = () => { draw(); startTurn(); };

function drawLine() {
  const line = player().line, box = $('line');
  box.replaceChildren();
  for (let i = 0; i <= line.length; i++) {
    const label = i === 0 ? `Před rok ${year(line[0])}`
      : i === line.length ? `Po roce ${year(line[i - 1])}`
      : `Mezi ${year(line[i - 1])} a ${year(line[i])}`;
    const b = el('button', 'slot', label);
    b.setAttribute('aria-pressed', chosen === i);
    b.onclick = () => {
      chosen = i;
      [...box.querySelectorAll('.slot')].forEach((s, k) => s.setAttribute('aria-pressed', k === i));
      $('confirmBar').hidden = false;
    };
    box.append(b);
    if (i < line.length) {
      const [name, artist, y] = cards[line[i]], c = el('div', 'tcard');
      c.append(el('b', '', y), el('span', '', `${name}, ${artist}`));
      box.append(c);
    }
  }
  $('confirmBar').hidden = chosen === null;
}

$('confirm').onclick = () => {
  const line = player().line, y = year(game.current), i = chosen;
  if (i === null) return;
  const ok = (i === 0 || year(line[i - 1]) <= y) && (i === line.length || y <= year(line[i]));   // same year: either side is right
  if (ok) line.splice(i, 0, game.current);
  game.result = ok ? 'right' : 'wrong';
  game.over = line.length >= GOAL;
  chosen = null; save(); showReveal();
};

function showReveal() {
  const [name, artist, y] = cards[game.current], ok = game.result === 'right';
  $('reveal').className = game.result;
  $('verdict').textContent = game.over ? `${player().name} vyhrává! 🎉` : ok ? 'Správně! Karta zůstává.' : 'Vedle! Karta jde pryč.';
  $('rArtist').textContent = artist; $('rYear').textContent = y; $('rName').textContent = name;
  $('standing').textContent = game.players.map(p => `${p.name}: ${p.line.length}`).join('\n');
  $('nextTurn').textContent = game.over ? 'Nová hra' : `Na řadě je ${game.players[(game.turn + 1) % game.players.length].name}`;
  show('reveal');
}
$('nextTurn').onclick = () => {
  audio.pause();
  if (game.over) { state = 'start'; return openSetup(); }
  game.turn = (game.turn + 1) % game.players.length;
  game.result = null;
  draw(); startTurn();
};
