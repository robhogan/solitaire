import * as game from './game.js';
import {findWinnableDeck} from './solver.js';

const STORAGE_KEY = 'solitaire:v1';
const PREFS_KEY = 'solitaire:prefs';
const DECKS_KEY = 'solitaire:decks';
const SAVED_HISTORY = 100;
const MOVE_MS = 220;
const DRAG_THRESHOLD = 6;

const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const RANK_NAMES = ['Ace', ...RANKS.slice(1, 10), 'Jack', 'Queen', 'King'];
const SUIT_NAMES = ['spades', 'hearts', 'clubs', 'diamonds'];
const SUIT_PATHS = [
  'M12 2C5 8 2 11 2 14.6 2 17.3 4 19 6.3 19 8.3 19 10 18.2 11 16.6 10.9 19 10 21 8.5 22H15.5C14 21 13.1 19 13 16.6 14 18.2 15.7 19 17.7 19 20 19 22 17.3 22 14.6 22 11 19 8 12 2Z',
  'M12 21C5 15 2 11.5 2 7.8 2 4.9 4.2 3 6.8 3 9 3 11 4.2 12 6.2 13 4.2 15 3 17.2 3 19.8 3 22 4.9 22 7.8 22 11.5 19 15 12 21Z',
  'M7.4 6.6a4.6 4.6 0 1 1 9.2 0a4.6 4.6 0 1 1-9.2 0ZM2 13.8a4.6 4.6 0 1 1 9.2 0a4.6 4.6 0 1 1-9.2 0ZM12.8 13.8a4.6 4.6 0 1 1 9.2 0a4.6 4.6 0 1 1-9.2 0ZM10.2 10h3.6c-.8 5 .3 10 2.2 12h-8c1.9-2 3-7 2.2-12Z',
  'M12 1.5C14 5.5 17 9 20 12 17 15 14 18.5 12 22.5 10 18.5 7 15 4 12 7 9 10 5.5 12 1.5Z',
];
const REDEAL_PATH =
  'M12 4a8 8 0 1 1-7.4 5l2.3.9A5.5 5.5 0 1 0 12 6.5V10L6.5 5.2 12 .5Z';

const $ = id => document.getElementById(id);
const board = $('board');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const svg = (path, className = '') =>
  `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const cardName = card => `${RANK_NAMES[game.rankOf(card)]} of ${SUIT_NAMES[game.suitOf(card)]}`;

// #region State

let state;
let history = [];
let moves = 0;
let elapsed = 0;
let started = false;
// Records are kept per draw count: {time, moves}, each the best of any win.
let stats = {played: 0, won: 0, records: {1: {}, 3: {}}};
let finishing = false;
let drag = null;
// Set while waiting for a winnable deal, when there's no game to play.
let dealing = false;
let prefs = {drawCount: 1, winnable: false};
// Winnable decks found ahead of time, by draw count, so that new deals are instant.
let readyDecks = {};

const busy = () => finishing || dealing || drag != null;

function store(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be full or blocked. The game is still playable without it.
  }
}

function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

const isDeck = deck =>
  Array.isArray(deck) &&
  deck.length === 52 &&
  new Set(deck).size === 52 &&
  deck.every(card => Number.isInteger(card) && card >= 0 && card < 52);

function save() {
  if (!dealing) {
    store(STORAGE_KEY, {state, history: history.slice(-SAVED_HISTORY), moves, elapsed, started, stats});
  }
}

function load() {
  const savedPrefs = read(PREFS_KEY);
  if (savedPrefs?.drawCount === 1 || savedPrefs?.drawCount === 3) {
    prefs.drawCount = savedPrefs.drawCount;
  }
  prefs.winnable = savedPrefs?.winnable === true;
  for (const [drawCount, deck] of Object.entries(read(DECKS_KEY) ?? {})) {
    if ((drawCount === '1' || drawCount === '3') && isDeck(deck)) {
      readyDecks[drawCount] = deck;
    }
  }
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!saved) {
      return false;
    }
    const {played, won, records} = saved.stats ?? {};
    stats.played = Number.isInteger(played) ? played : 0;
    stats.won = Number.isInteger(won) ? won : 0;
    for (const drawCount of [1, 3]) {
      for (const key of ['time', 'moves']) {
        const value = records?.[drawCount]?.[key];
        if (Number.isInteger(value)) {
          stats.records[drawCount][key] = value;
        }
      }
    }
    if (!game.isValidState(saved.state) || game.isWon(saved.state)) {
      return false;
    }
    ({state, history, moves, elapsed, started} = saved);
    return true;
  } catch {
    return false;
  }
}

// #endregion
// #region Winnable deals

let worker = null;
const searches = {};
// A search can finish for both a deal and the next one, so don't keep a deck that's been dealt.
const dealtDecks = new WeakSet();

function search(drawCount) {
  if (!worker) {
    try {
      worker = new Worker(new URL('solver-worker.js', import.meta.url), {type: 'module'});
      worker.addEventListener('message', ({data}) => searches[data.drawCount]?.resolve(data.deck));
      worker.addEventListener('error', () => {
        worker = null;
        for (const pending of Object.values(searches)) {
          pending.resolve(findWinnableDeck(pending.drawCount));
        }
      });
    } catch {
      // Without workers, search on the main thread, which pauses the game briefly.
      return Promise.resolve(findWinnableDeck(drawCount));
    }
  }
  if (!searches[drawCount]) {
    let resolve;
    const promise = new Promise(r => (resolve = r));
    searches[drawCount] = {drawCount, promise, resolve};
    worker.postMessage({drawCount});
  }
  return searches[drawCount].promise.finally(() => delete searches[drawCount]);
}

/** Finds a winnable deck in the background, unless one is already waiting. */
function prepare(drawCount) {
  if (prefs.winnable && !readyDecks[drawCount] && !searches[drawCount]) {
    search(drawCount).then(deck => {
      if (!dealtDecks.has(deck)) {
        readyDecks[drawCount] ??= deck;
      }
      store(DECKS_KEY, readyDecks);
    });
  }
}

async function takeWinnableDeck(drawCount) {
  const deck = readyDecks[drawCount] ?? (await search(drawCount));
  dealtDecks.add(deck);
  if (readyDecks[drawCount] === deck) {
    delete readyDecks[drawCount];
  }
  store(DECKS_KEY, readyDecks);
  prepare(drawCount);
  return deck;
}

// #endregion
// #region Playing

let dealToken = 0;

async function newGame(drawCount) {
  const token = ++dealToken;
  prefs.drawCount = drawCount;
  store(PREFS_KEY, prefs);
  stopCelebration();
  finishing = false;
  let deck;
  if (prefs.winnable) {
    if (!readyDecks[drawCount]) {
      dealing = true;
      showMessage('Finding a winnable deal…', {persist: true});
    }
    deck = await takeWinnableDeck(drawCount);
    if (token !== dealToken) {
      return;
    }
  }
  if (dealing) {
    dealing = false;
    hideMessage();
  }
  state = game.deal(drawCount, deck);
  history = [];
  moves = 0;
  elapsed = 0;
  started = false;
  save();
  // Gather every card at the stock, then deal them out.
  board.classList.add('no-motion');
  for (const element of cards) {
    element.style.transform = `translate(${geometry.x(0)}px, ${geometry.top}px)`;
    delete element.dataset.transform;
    element.classList.remove('up');
  }
  board.getBoundingClientRect();
  board.classList.remove('no-motion');
  render();
}

function commit(next) {
  if (!next) {
    return false;
  }
  if (!started) {
    started = true;
    stats.played++;
  }
  history.push({state, moves});
  state = next;
  moves++;
  if (game.isWon(state)) {
    stats.won++;
    const record = stats.records[state.drawCount];
    const isBest = {time: !(elapsed >= record.time), moves: !(moves >= record.moves)};
    for (const [key, value] of [['time', elapsed], ['moves', moves]]) {
      if (isBest[key]) {
        record[key] = value;
      }
    }
    history = [];
    finishing = false;
    render();
    setTimeout(celebrate, reducedMotion.matches ? 0 : MOVE_MS + 150, isBest);
  } else {
    render();
  }
  save();
  return true;
}

function undo() {
  if (busy() || history.length === 0) {
    return;
  }
  ({state, moves} = history.pop());
  render();
  save();
}

function finish() {
  if (busy() || !game.canFinish(state)) {
    return;
  }
  finishing = true;
  const step = () => {
    if (finishing) {
      commit(game.finishStep(state));
      if (finishing) {
        setTimeout(step, 70);
      }
    }
  };
  step();
}

// #endregion
// #region Rendering

const slots = {};

function createSlot(key, label, content = '') {
  const isStock = key === 'stock';
  const element = document.createElement(isStock ? 'button' : 'div');
  element.className = `slot ${key}`;
  element.innerHTML = content;
  if (isStock) {
    element.setAttribute('aria-label', label);
  }
  board.append(element);
  slots[key] = element;
}

createSlot('stock', 'Draw from stock', svg(REDEAL_PATH));
SUIT_PATHS.forEach((path, i) => createSlot(`foundation${i}`, '', svg(path)));
for (let i = 0; i < 7; i++) {
  createSlot(`tableau${i}`, '');
}

const cards = Array.from({length: 52}, (_, card) => {
  const element = document.createElement('div');
  const rank = game.rankOf(card);
  const path = SUIT_PATHS[game.suitOf(card)];
  element.className = `card${game.isRed(card) ? ' red' : ''}`;
  element.dataset.card = card;
  element.innerHTML = `<div class="inner"><div class="face"><span class="rank">${RANKS[rank]}</span>${svg(path, 'pip')}${
    rank > 9 ? `<span class="court">${RANKS[rank]}</span>` : svg(path, 'center')
  }</div><div class="back"></div></div>`;
  board.append(element);
  return element;
});

let geometry;

function measure() {
  const {width, height} = board.getBoundingClientRect();
  const margin = width < 640 ? 6 : 20;
  const top = 6;
  const w = Math.floor(Math.min((width - 2 * margin) / 7.72, (height - top) / 6.6, 124));
  const step = Math.min(w * 1.22, (width - 2 * margin - w) / 6);
  const left = (width - step * 6 - w) / 2;
  geometry = {
    w,
    h: w * 1.4,
    top,
    height,
    x: column => left + column * step,
    tableauTop: top + w * 1.4 + Math.max(10, w * 0.2),
  };
  board.style.setProperty('--w', `${w}px`);
  const place = (key, column, y) => {
    slots[key].style.transform = `translate(${geometry.x(column)}px, ${y}px)`;
  };
  place('stock', 0, top);
  for (let i = 0; i < 4; i++) {
    place(`foundation${i}`, 3 + i, top);
  }
  for (let i = 0; i < 7; i++) {
    place(`tableau${i}`, i, geometry.tableauTop);
  }
}

/** Card positions as {card, x, y, up}, in stacking order within each pile. */
function layout() {
  const {w, h, x, top, tableauTop, height} = geometry;
  const result = [];
  state.stock.forEach(card => result.push({card, x: x(0), y: top, up: false}));
  const fanned = Math.min(3, state.waste.length);
  state.waste.forEach((card, i) => {
    const offset = Math.max(0, i - (state.waste.length - fanned));
    result.push({card, x: x(1) + offset * w * 0.36, y: top, up: true});
  });
  state.foundations.forEach((pile, i) =>
    pile.forEach(card => result.push({card, x: x(3 + i), y: top, up: true})),
  );
  state.tableau.forEach(({cards: column, down}, i) => {
    const upGaps = Math.max(0, column.length - down - 1);
    // Tighten the face-down cards first, so that ranks remain readable.
    const available = height - tableauTop - h - 6;
    const downGap = Math.min(
      w * 0.17,
      Math.max(w * 0.07, (available - upGaps * w * 0.42) / Math.max(1, down)),
    );
    const upGap = Math.min(w * 0.42, (available - down * downGap) / Math.max(1, upGaps));
    let y = tableauTop;
    column.forEach((card, index) => {
      result.push({card, x: x(i), y, up: index >= down});
      y += index < down ? downGap : upGap;
    });
  });
  return result;
}

const formatTime = seconds =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds) % 60).padStart(2, '0')}`;

const settleTimers = new Map();

function render({animate = true} = {}) {
  layout().forEach(({card, x, y, up}, z) => {
    const element = cards[card];
    const transform = `translate(${x}px, ${y}px)`;
    // Compare with the string last set, because the browser rounds the one it returns.
    const moved = element.dataset.transform !== transform;
    element.dataset.transform = transform;
    element.style.transform = transform;
    if (!animate) {
      clearTimeout(settleTimers.get(card));
      settleTimers.delete(card);
      element.style.zIndex = z;
    } else if (moved) {
      // Keep moving cards above the rest until they arrive.
      element.style.zIndex = 100 + z;
      clearTimeout(settleTimers.get(card));
      settleTimers.set(
        card,
        setTimeout(() => {
          settleTimers.delete(card);
          element.style.zIndex = element.dataset.z;
        }, MOVE_MS),
      );
    } else if (!settleTimers.has(card)) {
      element.style.zIndex = z;
    }
    element.dataset.z = z;
    element.classList.toggle('up', up);
    const playable = up && game.pickUp(state, card).length > 0;
    if (playable) {
      element.tabIndex = 0;
      element.setAttribute('role', 'button');
      element.setAttribute('aria-label', cardName(card));
      element.removeAttribute('aria-hidden');
    } else {
      element.removeAttribute('tabindex');
      element.removeAttribute('role');
      element.removeAttribute('aria-label');
      element.setAttribute('aria-hidden', 'true');
    }
  });
  $('mode').textContent = `Draw ${state.drawCount}`;
  $('moves').textContent = `${moves} ${moves === 1 ? 'move' : 'moves'}`;
  $('time').textContent = formatTime(elapsed);
  $('undo').disabled = history.length === 0;
  $('finish').hidden = !game.canFinish(state);
  $('hint').hidden = !$('finish').hidden;
}

let messageTimer;
const hideMessage = () => $('message').classList.remove('visible');

function showMessage(text, {persist = false} = {}) {
  $('message').textContent = text;
  $('message').classList.add('visible');
  clearTimeout(messageTimer);
  if (!persist) {
    messageTimer = setTimeout(hideMessage, 2600);
  }
}

function flash(element) {
  element.classList.remove('hinted');
  element.getBoundingClientRect();
  element.classList.add('hinted');
  setTimeout(() => element.classList.remove('hinted'), 1400);
}

function showHint() {
  if (busy() || game.isWon(state)) {
    return;
  }
  const suggestion = game.hint(state);
  if (!suggestion) {
    showMessage('No useful moves found. Undo a few steps or start a new deal.');
  } else if (suggestion.draw) {
    flash(state.stock.length > 0 ? cards[state.stock[state.stock.length - 1]] : slots.stock);
  } else {
    const {card, to} = suggestion;
    game.pickUp(state, card).forEach(moving => flash(cards[moving]));
    const target =
      to.pile === 'foundation' ? state.foundations[to.pileIndex] : state.tableau[to.pileIndex].cards;
    flash(target.length > 0 ? cards[target[target.length - 1]] : slots[to.pile + to.pileIndex]);
  }
}

// #endregion
// #region Input

const drawFromStock = () => {
  if (!busy()) {
    commit(game.draw(state));
  }
};

function autoMove(card) {
  const [to] = game.destinations(state, card);
  if (to) {
    commit(game.move(state, card, to));
  } else if (!reducedMotion.matches) {
    for (const moving of game.pickUp(state, card)) {
      cards[moving].firstElementChild.animate(
        [0, -4, 4, -2, 0].map(x => ({transform: `translateX(${x}px)`})),
        {duration: 200},
      );
    }
  }
}

function dropTarget(card, x, y) {
  const {w, h, top, tableauTop} = geometry;
  let best = null;
  let bestArea = 0;
  const consider = (to, left, pileTop, bottom) => {
    const area =
      Math.max(0, Math.min(x, left) + w - Math.max(x, left)) *
      Math.max(0, Math.min(y + h, bottom) - Math.max(y, pileTop));
    if (area > bestArea && game.move(state, card, to)) {
      best = to;
      bestArea = area;
    }
  };
  // Foundations are fixed by suit, but accept a drop on any of them.
  for (let i = 0; i < 4; i++) {
    consider({pile: 'foundation', pileIndex: game.suitOf(card)}, geometry.x(3 + i), top, top + h);
  }
  const positions = new Map(layout().map(item => [item.card, item.y]));
  state.tableau.forEach(({cards: column}, i) => {
    const lastY = column.length > 0 ? positions.get(column[column.length - 1]) : tableauTop;
    consider({pile: 'tableau', pileIndex: i}, geometry.x(i), tableauTop, lastY + h);
  });
  return best;
}

board.addEventListener('pointerdown', event => {
  if (busy() || event.button !== 0) {
    return;
  }
  // Go by position, because a card that was just drawn can still be over the stock.
  const stock = slots.stock.getBoundingClientRect();
  if (
    event.clientX >= stock.left &&
    event.clientX <= stock.right &&
    event.clientY >= stock.top &&
    event.clientY <= stock.bottom
  ) {
    drawFromStock();
    return;
  }
  const element = event.target.closest('.card');
  if (!element) {
    return;
  }
  const card = Number(element.dataset.card);
  const moving = game.pickUp(state, card);
  if (moving.length === 0) {
    return;
  }
  const positions = new Map(layout().map(item => [item.card, item]));
  drag = {
    pointerId: event.pointerId,
    card,
    startX: event.clientX,
    startY: event.clientY,
    active: false,
    origins: moving.map(id => positions.get(id)),
  };
  board.setPointerCapture(event.pointerId);
});

board.addEventListener('pointermove', event => {
  if (event.pointerId !== drag?.pointerId) {
    return;
  }
  const dx = event.clientX - drag.startX;
  const dy = event.clientY - drag.startY;
  if (!drag.active && Math.hypot(dx, dy) < DRAG_THRESHOLD) {
    return;
  }
  drag.active = true;
  drag.origins.forEach(({card, x, y}, i) => {
    const element = cards[card];
    clearTimeout(settleTimers.get(card));
    settleTimers.delete(card);
    element.classList.add('dragging');
    element.style.zIndex = 1000 + i;
    element.style.transform = `translate(${x + dx}px, ${y + dy}px)`;
    delete element.dataset.transform;
  });
});

function endDrag(event, {cancelled}) {
  if (event.pointerId !== drag?.pointerId) {
    return;
  }
  const {card, active, origins, startX, startY} = drag;
  drag = null;
  for (const origin of origins) {
    cards[origin.card].classList.remove('dragging');
  }
  if (!active) {
    if (!cancelled) {
      autoMove(card);
    }
    return;
  }
  const to = cancelled
    ? null
    : dropTarget(card, origins[0].x + event.clientX - startX, origins[0].y + event.clientY - startY);
  if (to) {
    commit(game.move(state, card, to));
  } else {
    render();
  }
}

board.addEventListener('pointerup', event => endDrag(event, {cancelled: false}));
board.addEventListener('pointercancel', event => endDrag(event, {cancelled: true}));
board.addEventListener('contextmenu', event => event.preventDefault());
slots.stock.addEventListener('click', event => {
  // Only handle clicks from the keyboard or assistive technology, which have no
  // click count. A press has already drawn on pointerdown, and if that took the last
  // card, its click lands on the empty slot and must not turn the waste over.
  if (event.detail === 0) {
    drawFromStock();
  }
});

// iOS zooms in on a double tap despite `touch-action`, so quick taps can zoom the page.
// Canceling the touch prevents that, but also its click, so leave out whatever needs one.
document.addEventListener(
  'touchend',
  event => {
    if (event.cancelable && !event.target.closest('button:enabled:not(.slot), canvas, label, input')) {
      event.preventDefault();
    }
  },
  {passive: false},
);

$('undo').addEventListener('click', undo);
$('hint').addEventListener('click', showHint);
$('finish').addEventListener('click', finish);
$('new').addEventListener('click', () => openDialog());

document.addEventListener('keydown', event => {
  if ($('dialog').open) {
    return;
  }
  const key = event.key.toLowerCase();
  if (event.metaKey || event.ctrlKey || event.altKey) {
    if (key === 'z' && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      undo();
    }
    return;
  }
  const card = event.target.closest?.('.card');
  if (card && (key === 'enter' || key === ' ')) {
    event.preventDefault();
    if (!busy()) {
      autoMove(Number(card.dataset.card));
    }
    return;
  }
  const action = {d: drawFromStock, u: undo, h: showHint, n: () => openDialog()}[key];
  if (action) {
    event.preventDefault();
    action();
  }
});

// #endregion
// #region Dialog

function recordNote({time, moves}) {
  const mode = `Draw ${state.drawCount}`;
  if (time && moves) {
    return ` Your best ${mode} time and fewest moves yet.`;
  }
  if (time) {
    return ` Your best ${mode} time yet.`;
  }
  return moves ? ` Your fewest ${mode} moves yet.` : '';
}

function openDialog({won = false, isBest = {}} = {}) {
  if ($('dialog').open || drag) {
    return;
  }
  stopCelebration();
  $('dialog-title').textContent = won ? 'You won' : 'New deal';
  $('dialog-text').textContent = won
    ? `${moves} moves in ${formatTime(elapsed)}.${recordNote(isBest)} Deal again?`
    : started && !game.isWon(state)
      ? 'This ends your current game.'
      : 'How many cards do you want to draw at a time?';
  $('stat-played').textContent = stats.played;
  $('stat-won').textContent = stats.won;
  for (const cell of $('dialog').querySelectorAll('.stats [data-draw]')) {
    const drawCount = Number(cell.dataset.draw);
    cell.classList.toggle('current', drawCount === state.drawCount);
    const value = stats.records[drawCount][cell.dataset.stat];
    if (cell.dataset.stat) {
      cell.textContent = value == null ? '–' : cell.dataset.stat === 'time' ? formatTime(value) : value;
    }
  }
  $('dialog-close').textContent = won ? 'Close' : 'Keep playing';
  $('winnable').checked = prefs.winnable;
  $('dialog').returnValue = '';
  $('dialog').showModal();
  // Offer the last choice first.
  $('dialog').querySelector(`button[value="${prefs.drawCount}"]`).focus({focusVisible: false});
  prepare(1);
  prepare(3);
}

$('winnable').addEventListener('change', () => {
  prefs.winnable = $('winnable').checked;
  store(PREFS_KEY, prefs);
  prepare(1);
  prepare(3);
});

$('dialog').addEventListener('close', () => {
  const drawCount = Number($('dialog').returnValue);
  if (drawCount === 1 || drawCount === 3) {
    newGame(drawCount);
  }
});

// #endregion
// #region Install

const installed =
  matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
// iPads identify as Macs, but Macs have no touch screen.
const isIOS =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let installPrompt = null;

// iOS has no install prompt, so explain how to do it by hand.
$('install-ios').hidden = installed || !isIOS;

addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  $('install').hidden = false;
});

addEventListener('appinstalled', () => {
  installPrompt = null;
  $('install').hidden = true;
});

$('install').addEventListener('click', () => {
  // A prompt can only be used once. The browser sends another if it's dismissed.
  installPrompt?.prompt();
  installPrompt = null;
  $('install').hidden = true;
});

navigator.serviceWorker?.register('sw.js').catch(error => {
  console.warn('Offline play is unavailable', error);
});

// #endregion
// #region Win animation

const canvas = $('confetti');
let celebration = null;

function stopCelebration() {
  if (celebration) {
    cancelAnimationFrame(celebration.frame);
    celebration = null;
  }
  canvas.hidden = true;
}

function drawCard(context, card, x, y) {
  const {w, h} = geometry;
  const rank = RANKS[game.rankOf(card)];
  const suit = new Path2D(SUIT_PATHS[game.suitOf(card)]);
  const drawSuit = (left, top, size) => {
    context.save();
    context.translate(left, top);
    context.scale(size / 24, size / 24);
    context.fill(suit);
    context.restore();
  };
  context.beginPath();
  context.roundRect(x, y, w, h, w * 0.08);
  context.fillStyle = '#fbf7ec';
  context.fill();
  context.strokeStyle = 'rgb(8 28 26 / 55%)';
  context.lineWidth = 0.75;
  context.stroke();
  context.fillStyle = game.isRed(card) ? '#bb3527' : '#1d2b33';
  context.font = `600 ${w * 0.34}px "Iowan Old Style", Palatino, Georgia, serif`;
  context.textBaseline = 'top';
  context.fillText(rank, x + w * 0.08, y + w * 0.05);
  drawSuit(x + w * 0.67, y + w * 0.07, w * 0.25);
  if (game.rankOf(card) < 10) {
    drawSuit(x + w * 0.19, y + w * 0.64, w * 0.62);
    return;
  }
  context.fillRect(x + w * 0.1, y + w * 0.42, w * 0.8, w * 0.88);
  context.fillStyle = '#fbf7ec';
  context.font = `600 ${w * 0.66}px "Iowan Old Style", Palatino, Georgia, serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(rank, x + w * 0.5, y + w * 0.89);
  context.textAlign = 'start';
}

/** Cards leave the foundations one at a time and bounce away, leaving trails. */
function celebrate(isBest) {
  if (!game.isWon(state)) {
    return;
  }
  const done = () => openDialog({won: true, isBest});
  if (reducedMotion.matches) {
    done();
    return;
  }
  canvas.hidden = false;
  const ratio = Math.min(devicePixelRatio, 2);
  const width = innerWidth;
  const height = innerHeight;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const context = canvas.getContext('2d');
  context.scale(ratio, ratio);
  const origin = board.getBoundingClientRect();
  const {w, h, top, x} = geometry;
  const queue = [];
  for (let rank = 12; rank >= 0; rank--) {
    for (let suit = 0; suit < 4; suit++) {
      queue.push({
        card: suit * 13 + rank,
        x: origin.left + x(3 + suit),
        y: origin.top + top,
        vx: (Math.random() < 0.7 ? -1 : 1) * (0.12 + Math.random() * 0.3) * Math.max(0.6, w / 90),
        vy: -Math.random() * 0.3,
      });
    }
  }
  const flying = [];
  const run = {frame: 0};
  celebration = run;
  const STEP_MS = 1000 / 60;
  let previous = performance.now();
  let pending = 0;
  let untilLaunch = 0;
  const tick = now => {
    pending += Math.min(now - previous, 50);
    previous = now;
    while (pending >= STEP_MS) {
      pending -= STEP_MS;
      untilLaunch -= STEP_MS;
      if (untilLaunch <= 0 && queue.length > 0) {
        flying.push(queue.shift());
        untilLaunch = 110;
      }
      for (let i = flying.length - 1; i >= 0; i--) {
        const item = flying[i];
        item.vy += 0.0022 * STEP_MS;
        item.x += item.vx * STEP_MS;
        item.y += item.vy * STEP_MS;
        if (item.y + h > height) {
          item.y = height - h;
          item.vy *= -0.8;
        }
        if (item.x + w < 0 || item.x > width) {
          flying.splice(i, 1);
        }
      }
      for (const item of flying) {
        drawCard(context, item.card, item.x, item.y);
      }
    }
    if (queue.length > 0 || flying.length > 0) {
      run.frame = requestAnimationFrame(tick);
    } else {
      done();
    }
  };
  run.frame = requestAnimationFrame(tick);
  canvas.onclick = done;
}

// #endregion

setInterval(() => {
  if (started && !document.hidden && !$('dialog').open && !game.isWon(state)) {
    elapsed++;
    $('time').textContent = formatTime(elapsed);
  }
}, 1000);

addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    save();
  }
});

let measuredSize = '';
new ResizeObserver(() => {
  const size = `${board.clientWidth}x${board.clientHeight}`;
  if (size === measuredSize) {
    return;
  }
  measuredSize = size;
  if (drag) {
    drag.origins.forEach(({card}) => cards[card].classList.remove('dragging'));
    drag = null;
  }
  board.classList.add('no-motion');
  measure();
  render({animate: false});
  board.getBoundingClientRect();
  board.classList.remove('no-motion');
}).observe(board);

measure();
measuredSize = `${board.clientWidth}x${board.clientHeight}`;
if (load()) {
  render({animate: false});
} else {
  // Show the deck while the first deal is found.
  state = game.deal(prefs.drawCount, Array.from({length: 52}, (_, card) => card));
  state.stock = state.tableau.flatMap(column => column.cards).concat(state.stock);
  state.tableau = state.tableau.map(() => ({cards: [], down: 0}));
  render({animate: false});
  newGame(prefs.drawCount);
}
prepare(state.drawCount);
