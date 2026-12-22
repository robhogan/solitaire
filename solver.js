// Finds a way to win a Klondike game, so that only winnable games are dealt. It sees
// every card, face down or not, so it answers whether a game can be won at all.

import {deal, isRed, rankOf, shuffledDeck, suitOf} from './game.js';

const KING = 12;
const LIMIT = Symbol('limit');

const fits = (card, target) => rankOf(target) === rankOf(card) + 1 && isRed(target) !== isRed(card);

/**
 * Searches for a win, visiting at most `maxNodes` positions. Returns
 * {solved: true, moves}, with moves as {card, to} or {draw: true} like `hint`, or
 * {solved: false, exhausted}, where `exhausted` means every move was tried.
 *
 * `prune: false` turns off the rules that skip moves which can't help, to check them.
 * `random` shuffles the order of moves within each kind, so that repeated searches
 * take different paths.
 */
export function solve(state, {maxNodes = 1_000_000, prune = true, random = null} = {}) {
  const cols = state.tableau.map(column => column.cards.slice());
  const down = state.tableau.map(column => column.down);
  const found = state.foundations.map(pile => pile.length);
  const drawCount = state.drawCount;
  // The stock and waste as one sequence in the order cards are drawn, which never
  // changes except when a card is played from it. `pos` cards have been drawn, so
  // the top of the waste is talon[pos - 1].
  const talon = [...state.waste, ...state.stock.slice().reverse()];
  let pos = state.waste.length;
  const seen = new Set();
  const moves = [];
  let nodes = 0;

  // #region Rules

  const isNext = card => found[suitOf(card)] === rankOf(card);

  // Whether a card can go home without ever being needed in the tableau again. Only
  // the two opposite-color cards one rank lower could go on it, and they are home.
  // They could come back down only to hold the same-color card two ranks lower, so
  // that card, of the other suit of this color, must be home too.
  const isSafe = card => {
    const rank = rankOf(card);
    if (rank <= 1) {
      return true;
    }
    const suit = suitOf(card);
    const [a, b] = isRed(card) ? [0, 2] : [1, 3];
    const sameColor = isRed(card) ? 4 - suit : 2 - suit;
    return found[a] >= rank && found[b] >= rank && found[sameColor] >= rank - 1;
  };

  // #endregion
  // #region Moves, each logged so that it can be undone

  const flip = c => {
    if (cols[c].length > 0 && down[c] === cols[c].length) {
      down[c]--;
      return true;
    }
    return false;
  };

  const place = (card, to) => {
    if (to === -1) {
      found[suitOf(card)]++;
      moves.push({card, to: {pile: 'foundation', pileIndex: suitOf(card)}});
    } else {
      cols[to].push(card);
      moves.push({card, to: {pile: 'tableau', pileIndex: to}});
    }
  };

  const unplace = to => {
    moves.pop();
    if (to === -1) {
      return;
    }
    cols[to].pop();
  };

  // `to` is a column, or -1 for the card's foundation.
  function apply(move, log) {
    const record = {...move};
    switch (move.kind) {
      case 'tableau': {
        const moved = cols[move.from].splice(move.index);
        if (move.to === -1) {
          place(moved[0], -1);
        } else {
          cols[move.to].push(...moved);
          moves.push({card: moved[0], to: {pile: 'tableau', pileIndex: move.to}});
        }
        record.count = moved.length;
        record.card = moved[0];
        record.flipped = flip(move.from);
        break;
      }
      case 'talon': {
        for (let i = 0; i < move.draws; i++) {
          moves.push({draw: true});
        }
        record.card = talon.splice(move.index, 1)[0];
        record.pos = pos;
        pos = move.index;
        place(record.card, move.to);
        break;
      }
      case 'foundation': {
        const card = move.suit * 13 + --found[move.suit];
        place(card, move.to);
        // Undone like a card placed on a column, plus the foundation's count.
        break;
      }
    }
    log.push(record);
  }

  function undo(record) {
    switch (record.kind) {
      case 'tableau':
        moves.pop();
        if (record.flipped) {
          down[record.from]++;
        }
        if (record.to === -1) {
          found[suitOf(record.card)]--;
          cols[record.from].push(record.card);
        } else {
          cols[record.from].push(...cols[record.to].splice(-record.count));
        }
        break;
      case 'talon':
        unplace(record.to);
        if (record.to === -1) {
          found[suitOf(record.card)]--;
        }
        talon.splice(record.index, 0, record.card);
        pos = record.pos;
        moves.length -= record.draws;
        break;
      case 'foundation':
        unplace(record.to);
        found[record.suit]++;
        break;
    }
  }

  /**
   * Plays every safe card home from the columns, and in Draw 1 from the top of the
   * waste. In Draw 3, taking a card from the waste changes which cards later draws
   * reach, so that stays a choice.
   */
  function playSafe(log) {
    for (let progress = true; progress; ) {
      progress = false;
      const top = talon[pos - 1];
      if (drawCount === 1 && pos > 0 && isNext(top) && isSafe(top)) {
        apply({kind: 'talon', index: pos - 1, draws: 0, to: -1}, log);
        progress = true;
      }
      for (let c = 0; c < 7; c++) {
        const card = cols[c][cols[c].length - 1];
        if (card !== undefined && isNext(card) && isSafe(card)) {
          apply({kind: 'tableau', from: c, index: cols[c].length - 1, to: -1}, log);
          progress = true;
        }
      }
    }
  }

  /** Every card that drawing could bring to the top of the waste, with the draws it takes. */
  function reachable() {
    const result = [];
    if (talon.length === 0) {
      return result;
    }
    const visited = new Set();
    for (let p = pos, draws = 0; !visited.has(p); draws++) {
      visited.add(p);
      if (p > 0) {
        result.push({index: p - 1, draws});
      }
      p = p === talon.length ? 0 : Math.min(p + drawCount, talon.length);
    }
    return result;
  }

  // #endregion
  // #region Search

  // Columns are hashed separately and summed, so that their order doesn't matter.
  function positionKey() {
    let low = 0;
    let high = 0;
    for (let c = 0; c < 7; c++) {
      let a = 0x811c9dc5 ^ down[c];
      let b = 0x01000193 + down[c];
      for (const card of cols[c]) {
        a = Math.imul(a ^ (card + 1), 0x01000193);
        b = Math.imul(b ^ (card + 7), 0x5bd1e995);
      }
      low = (low + (a ^ (a >>> 15))) | 0;
      high = (high + (b ^ (b >>> 13))) | 0;
    }
    // Drawing one at a time can reach any point in the talon, so only Draw 3 needs
    // to know where it's up to.
    let a = 0x9e3779b9 ^ (drawCount === 1 ? 0 : pos);
    for (const card of talon) {
      a = Math.imul(a ^ (card + 3), 0x01000193);
    }
    low = (low ^ a) >>> 0;
    // 53 bits fit in a number. A collision can only hide a win, never invent one.
    return (high >>> 11) * 2 ** 32 + low;
  }

  function candidates() {
    const homeMoves = [];
    const reveals = [];
    const fromTalon = [];
    const others = [];
    const fromFoundation = [];
    const empty = cols.findIndex(column => column.length === 0);

    // Only a king that isn't at the bottom of a column can use an empty one, face down or not.
    let kings = talon.filter(card => rankOf(card) === KING).length;
    for (const column of cols) {
      for (let i = 1; i < column.length; i++) {
        kings += rankOf(column[i]) === KING ? 1 : 0;
      }
    }
    const spaceWanted = !prune || kings > cols.filter(column => column.length === 0).length;

    const targets = (card, from) => {
      const result = [];
      for (let to = 0; to < 7; to++) {
        if (to === from) {
          continue;
        }
        const target = cols[to][cols[to].length - 1];
        if (target === undefined ? rankOf(card) === KING && to === empty : fits(card, target)) {
          result.push(to);
        }
      }
      return result;
    };

    for (const {index, draws} of reachable()) {
      const card = talon[index];
      if (isNext(card)) {
        homeMoves.push({kind: 'talon', index, draws, to: -1});
      }
      for (const to of targets(card, -1)) {
        fromTalon.push({kind: 'talon', index, draws, to});
      }
    }
    fromTalon.sort((a, b) => a.draws - b.draws);
    homeMoves.sort((a, b) => (a.draws ?? 0) - (b.draws ?? 0));

    for (let from = 0; from < 7; from++) {
      const column = cols[from];
      if (column.length === 0) {
        continue;
      }
      const top = column.length - 1;
      if (isNext(column[top])) {
        homeMoves.unshift({kind: 'tableau', from, index: top, to: -1});
      }
      for (let index = down[from]; index < column.length; index++) {
        const card = column[index];
        if (prune && index === 0) {
          // Moving a whole face-up column only empties it.
          if (!spaceWanted || rankOf(card) === KING) {
            continue;
          }
        }
        if (prune && index > down[from]) {
          // Splitting a run helps only if the card it uncovers can go home, or the
          // other card that fits on it isn't buried in its foundation.
          const uncovered = column[index - 1];
          const other = (suitOf(card) + 2) % 4;
          const otherCard = other * 13 + rankOf(card);
          if (!isNext(uncovered) && found[other] > rankOf(otherCard) + 1) {
            continue;
          }
        }
        for (const to of targets(card, from)) {
          (index === down[from] && down[from] > 0 ? reveals : others).push({kind: 'tableau', from, index, to});
        }
      }
    }

    for (let suit = 0; suit < 4; suit++) {
      if (found[suit] === 0) {
        continue;
      }
      const card = suit * 13 + found[suit] - 1;
      found[suit]--;
      // A card that was safe to send home is never needed back.
      const pointless = prune && isSafe(card);
      found[suit]++;
      if (!pointless) {
        for (const to of targets(card, -1)) {
          if (to !== empty || !prune) {
            fromFoundation.push({kind: 'foundation', suit, to});
          }
        }
      }
    }

    reveals.sort((a, b) => down[b.from] - down[a.from]);
    const groups = [homeMoves, reveals, fromTalon, others, fromFoundation];
    if (random) {
      for (const group of groups) {
        for (let i = group.length - 1; i > 0; i--) {
          const j = Math.floor(random() * (i + 1));
          [group[i], group[j]] = [group[j], group[i]];
        }
      }
    }
    return groups.flat();
  }

  function search() {
    if (found[0] + found[1] + found[2] + found[3] === 52) {
      return true;
    }
    if (++nodes > maxNodes) {
      throw LIMIT;
    }
    const key = positionKey();
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    for (const move of candidates()) {
      const log = [];
      apply(move, log);
      if (prune) {
        playSafe(log);
      }
      if (search()) {
        return true;
      }
      for (let i = log.length - 1; i >= 0; i--) {
        undo(log[i]);
      }
    }
    return false;
  }

  // #endregion

  try {
    if (prune) {
      playSafe([]);
    }
    return search() ? {solved: true, moves, nodes} : {solved: false, exhausted: true, nodes};
  } catch (error) {
    if (error === LIMIT) {
      return {solved: false, exhausted: false, nodes};
    }
    throw error;
  }
}

/**
 * Whether a deal can be shown to be winnable. Searches get stuck down long, hopeless
 * lines, so after one search in the usual order, shorter ones try moves in random
 * orders, which finds most of the wins the first search misses.
 */
export function isWinnable(state, {first = 2_000_000, restarts = 40, random = Math.random} = {}) {
  const ordered = solve(state, {maxNodes: first});
  if (ordered.solved || ordered.exhausted) {
    return ordered.solved;
  }
  for (let i = 0; i < restarts; i++) {
    if (solve(state, {maxNodes: 100_000, random}).solved) {
      return true;
    }
  }
  return false;
}

/** Shuffles until a deal can be shown to be winnable, and returns its deck. */
export function findWinnableDeck(drawCount, random = Math.random) {
  for (;;) {
    const deck = shuffledDeck(random);
    if (isWinnable(deal(drawCount, deck), {random})) {
      return deck;
    }
  }
}
