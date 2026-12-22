// Finds a way to win a Klondike game, so that only winnable games are dealt. It sees
// every card, face down or not, so it answers whether a game can be won at all.

import {deal, isRed, rankOf, shuffledDeck, suitOf} from './game.js';

const KING = 12;
const LIMIT = Symbol('limit');

const fits = (card, target) => rankOf(target) === rankOf(card) + 1 && isRed(target) !== isRed(card);

/**
 * Searches for a win, visiting at most `maxNodes` positions. Returns
 * {solved: true, moves}, with moves as {card, to} or {draw: true} like `hint`, or
 * {solved: false} if no win was found within the limit.
 */
export function solve(state, {maxNodes = 100_000} = {}) {
  const cols = state.tableau.map(column => column.cards.slice());
  const down = state.tableau.map(column => column.down);
  const found = state.foundations.map(pile => pile.length);
  const stock = state.stock.slice();
  const waste = state.waste.slice();
  const drawCount = state.drawCount;
  const seen = new Set();
  const moves = [];
  let nodes = 0;

  // #region Moves, each logged so that it can be undone

  const isNext = card => found[suitOf(card)] === rankOf(card);

  // Nothing could ever need to be placed on a card whose two possible holders, the
  // opposite-color cards one rank lower, are already home, so playing it is safe.
  const isSafe = card => {
    const rank = rankOf(card);
    const [a, b] = isRed(card) ? [0, 2] : [1, 3];
    return rank <= 1 || (found[a] >= rank && found[b] >= rank);
  };

  const flip = c => {
    if (cols[c].length > 0 && down[c] === cols[c].length) {
      down[c]--;
      return true;
    }
    return false;
  };

  const home = card => ({card, to: {pile: 'foundation', pileIndex: suitOf(card)}});
  const onto = (card, c) => ({card, to: {pile: 'tableau', pileIndex: c}});

  function apply(move, log) {
    const record = {...move};
    switch (move.kind) {
      case 'tableau': {
        const moved = cols[move.from].splice(move.index);
        cols[move.to].push(...moved);
        record.count = moved.length;
        record.flipped = flip(move.from);
        moves.push(onto(moved[0], move.to));
        break;
      }
      case 'tableauHome': {
        const card = cols[move.from].pop();
        found[suitOf(card)]++;
        record.card = card;
        record.flipped = flip(move.from);
        moves.push(home(card));
        break;
      }
      case 'waste': {
        const card = waste.pop();
        cols[move.to].push(card);
        moves.push(onto(card, move.to));
        break;
      }
      case 'wasteHome': {
        const card = waste.pop();
        found[suitOf(card)]++;
        record.card = card;
        moves.push(home(card));
        break;
      }
      case 'foundation': {
        const card = move.suit * 13 + --found[move.suit];
        cols[move.to].push(card);
        moves.push(onto(card, move.to));
        break;
      }
      case 'draw': {
        if (stock.length === 0) {
          stock.push(...waste.reverse());
          waste.length = 0;
          record.count = -1;
        } else {
          record.count = Math.min(drawCount, stock.length);
          for (let i = 0; i < record.count; i++) {
            waste.push(stock.pop());
          }
        }
        moves.push({draw: true});
        break;
      }
    }
    log.push(record);
  }

  function undo(record) {
    moves.pop();
    switch (record.kind) {
      case 'tableau':
        if (record.flipped) {
          down[record.from]++;
        }
        cols[record.from].push(...cols[record.to].splice(-record.count));
        break;
      case 'tableauHome':
        if (record.flipped) {
          down[record.from]++;
        }
        cols[record.from].push(record.card);
        found[suitOf(record.card)]--;
        break;
      case 'waste':
        waste.push(cols[record.to].pop());
        break;
      case 'wasteHome':
        waste.push(record.card);
        found[suitOf(record.card)]--;
        break;
      case 'foundation':
        cols[record.to].pop();
        found[record.suit]++;
        break;
      case 'draw':
        if (record.count === -1) {
          waste.push(...stock.reverse());
          stock.length = 0;
        } else {
          for (let i = 0; i < record.count; i++) {
            stock.push(waste.pop());
          }
        }
        break;
    }
  }

  /** Plays every safe card home, logging the moves. */
  function playSafe(log) {
    for (let progress = true; progress; ) {
      progress = false;
      const top = waste[waste.length - 1];
      if (top !== undefined && isNext(top) && isSafe(top)) {
        apply({kind: 'wasteHome'}, log);
        progress = true;
      }
      for (let c = 0; c < 7; c++) {
        const card = cols[c][cols[c].length - 1];
        if (card !== undefined && isNext(card) && isSafe(card)) {
          apply({kind: 'tableauHome', from: c}, log);
          progress = true;
        }
      }
    }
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
    let a = 0x9e3779b9 ^ waste.length;
    for (const card of stock) {
      a = Math.imul(a ^ (card + 3), 0x01000193);
    }
    for (const card of waste) {
      a = Math.imul(a ^ (card + 5), 0x01000193);
    }
    low = (low ^ a) >>> 0;
    // 53 bits fit in a number. A collision can only hide a win, never invent one.
    return (high >>> 11) * 2 ** 32 + low;
  }

  function candidates() {
    const homeMoves = [];
    const reveals = [];
    const fromWaste = [];
    const others = [];
    const fromFoundation = [];
    const empty = cols.findIndex(column => column.length === 0);
    const wasteTop = waste[waste.length - 1];

    // Another empty column only helps if a king not already at the bottom of one can use it.
    const isKing = card => rankOf(card) === KING;
    let kingsWaiting = stock.filter(isKing).length + waste.filter(isKing).length;
    for (let c = 0; c < 7; c++) {
      for (let i = Math.max(1, down[c]); i < cols[c].length; i++) {
        kingsWaiting += isKing(cols[c][i]) ? 1 : 0;
      }
    }
    const spaceWanted = kingsWaiting > cols.filter(column => column.length === 0).length;

    // Whether anything could be placed on `card` from the waste or another column.
    const wanted = (card, exceptColumn) => {
      if (wasteTop !== undefined && fits(wasteTop, card)) {
        return true;
      }
      for (let c = 0; c < 7; c++) {
        if (c !== exceptColumn) {
          for (let i = down[c]; i < cols[c].length; i++) {
            if (fits(cols[c][i], card)) {
              return true;
            }
          }
        }
      }
      return false;
    };

    if (wasteTop !== undefined) {
      if (isNext(wasteTop)) {
        homeMoves.push({kind: 'wasteHome'});
      }
      for (let to = 0; to < 7; to++) {
        const target = cols[to][cols[to].length - 1];
        if (target === undefined ? rankOf(wasteTop) === KING && to === empty : fits(wasteTop, target)) {
          fromWaste.push({kind: 'waste', to});
        }
      }
    }

    for (let from = 0; from < 7; from++) {
      const column = cols[from];
      if (column.length === 0) {
        continue;
      }
      if (isNext(column[column.length - 1])) {
        homeMoves.push({kind: 'tableauHome', from});
      }
      for (let index = down[from]; index < column.length; index++) {
        const card = column[index];
        let useful;
        if (index > down[from]) {
          // Splitting a run only helps if the card it uncovers can then be used.
          const uncovered = column[index - 1];
          useful = isNext(uncovered) || wanted(uncovered, from);
        } else {
          // Emptying a column only helps if a king can then move into it.
          useful = down[from] > 0 || spaceWanted;
        }
        if (!useful) {
          continue;
        }
        for (let to = 0; to < 7; to++) {
          if (to === from) {
            continue;
          }
          const target = cols[to][cols[to].length - 1];
          const legal =
            target === undefined ? rankOf(card) === KING && index > 0 && to === empty : fits(card, target);
          if (legal) {
            const move = {kind: 'tableau', from, index, to};
            (index === down[from] && down[from] > 0 ? reveals : others).push(move);
          }
        }
      }
    }

    for (let suit = 0; suit < 4; suit++) {
      if (found[suit] === 0) {
        continue;
      }
      const card = suit * 13 + found[suit] - 1;
      if (!wanted(card, -1)) {
        continue;
      }
      for (let to = 0; to < 7; to++) {
        const target = cols[to][cols[to].length - 1];
        if (target !== undefined && fits(card, target)) {
          fromFoundation.push({kind: 'foundation', suit, to});
        }
      }
    }

    reveals.sort((a, b) => down[b.from] - down[a.from]);
    const draw = stock.length + waste.length > 0 ? [{kind: 'draw'}] : [];
    return [...homeMoves, ...reveals, ...fromWaste, ...others, ...draw, ...fromFoundation];
  }

  function search() {
    if (found.every(count => count === 13)) {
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
      playSafe(log);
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
    playSafe([]);
    return search() ? {solved: true, moves, nodes} : {solved: false, nodes};
  } catch (error) {
    if (error === LIMIT) {
      return {solved: false, nodes};
    }
    throw error;
  }
}

/** Positions to search before giving up on a deal. More finds more of the hard wins. */
export const WINNABLE_MAX_NODES = 300_000;

/** Shuffles until a deal can be shown to be winnable, and returns its deck. */
export function findWinnableDeck(drawCount, random = Math.random) {
  for (;;) {
    const deck = shuffledDeck(random);
    if (solve(deal(drawCount, deck), {maxNodes: WINNABLE_MAX_NODES}).solved) {
      return deck;
    }
  }
}
