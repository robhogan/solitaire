// Klondike rules. Every function treats its state argument as immutable.
//
// Cards are integers 0–51: suit = floor(card / 13), rank = card % 13 (ace = 0).
// Suits are ordered spades, hearts, clubs, diamonds, so odd suits are red.
// In every pile, the last element is the top card.

export const suitOf = card => Math.floor(card / 13);
export const rankOf = card => card % 13;
export const isRed = card => suitOf(card) % 2 === 1;

const last = pile => pile[pile.length - 1];

export function shuffledDeck(random = Math.random) {
  const deck = Array.from({length: 52}, (_, i) => i);
  for (let i = 51; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function deal(drawCount, deck = shuffledDeck()) {
  const stock = deck.slice();
  const tableau = [];
  for (let col = 0; col < 7; col++) {
    // `down` is the number of face-down cards at the start of `cards`.
    tableau.push({cards: stock.splice(-(col + 1)), down: col});
  }
  return {drawCount, stock, waste: [], foundations: [[], [], [], []], tableau};
}

export function clone(state) {
  return {
    drawCount: state.drawCount,
    stock: state.stock.slice(),
    waste: state.waste.slice(),
    foundations: state.foundations.map(pile => pile.slice()),
    tableau: state.tableau.map(({cards, down}) => ({cards: cards.slice(), down})),
  };
}

export function isValidState(state) {
  try {
    const all = [
      ...state.stock,
      ...state.waste,
      ...state.foundations.flat(),
      ...state.tableau.flatMap(column => column.cards),
    ];
    return (
      (state.drawCount === 1 || state.drawCount === 3) &&
      state.foundations.length === 4 &&
      state.tableau.length === 7 &&
      state.tableau.every(
        ({cards, down}) => down >= 0 && (down < cards.length || (down === 0 && cards.length === 0)),
      ) &&
      all.length === 52 &&
      new Set(all).size === 52 &&
      all.every(card => Number.isInteger(card) && card >= 0 && card < 52)
    );
  } catch {
    return false;
  }
}

/** Draws from the stock, or turns the waste over if the stock is empty. */
export function draw(state) {
  if (state.stock.length === 0 && state.waste.length === 0) {
    return null;
  }
  const next = clone(state);
  if (next.stock.length === 0) {
    next.stock = next.waste.reverse();
    next.waste = [];
  } else {
    for (let i = 0; i < next.drawCount && next.stock.length > 0; i++) {
      next.waste.push(next.stock.pop());
    }
  }
  return next;
}

/** Finds a card as {pile: 'stock' | 'waste' | 'foundation' | 'tableau', pileIndex, index}. */
export function locate(state, card) {
  for (const pile of ['stock', 'waste']) {
    const index = state[pile].indexOf(card);
    if (index !== -1) {
      return {pile, pileIndex: 0, index};
    }
  }
  for (let i = 0; i < 4; i++) {
    const index = state.foundations[i].indexOf(card);
    if (index !== -1) {
      return {pile: 'foundation', pileIndex: i, index};
    }
  }
  for (let i = 0; i < 7; i++) {
    const index = state.tableau[i].cards.indexOf(card);
    if (index !== -1) {
      return {pile: 'tableau', pileIndex: i, index};
    }
  }
  throw new Error(`Unknown card ${card}`);
}

/** The cards that move together when `card` is picked up, or [] if it can't be. */
export function pickUp(state, card) {
  const {pile, pileIndex, index} = locate(state, card);
  switch (pile) {
    case 'waste':
      return last(state.waste) === card ? [card] : [];
    case 'foundation':
      return last(state.foundations[pileIndex]) === card ? [card] : [];
    case 'tableau': {
      const {cards, down} = state.tableau[pileIndex];
      return index >= down ? cards.slice(index) : [];
    }
    default:
      return [];
  }
}

/** Moves `card`, and any cards on it, to {pile, pileIndex}. Returns null if illegal. */
export function move(state, card, to) {
  const moving = pickUp(state, card);
  const from = locate(state, card);
  if (moving.length === 0 || (from.pile === to.pile && from.pileIndex === to.pileIndex)) {
    return null;
  }
  if (to.pile === 'foundation') {
    const fits =
      moving.length === 1 &&
      to.pileIndex === suitOf(card) &&
      state.foundations[to.pileIndex].length === rankOf(card);
    if (!fits) {
      return null;
    }
  } else if (to.pile === 'tableau') {
    const target = last(state.tableau[to.pileIndex].cards);
    const fits =
      target === undefined
        ? rankOf(card) === 12
        : rankOf(target) === rankOf(card) + 1 && isRed(target) !== isRed(card);
    if (!fits) {
      return null;
    }
  } else {
    return null;
  }

  const next = clone(state);
  if (from.pile === 'waste') {
    next.waste.pop();
  } else if (from.pile === 'foundation') {
    next.foundations[from.pileIndex].pop();
  } else {
    const column = next.tableau[from.pileIndex];
    column.cards.length = from.index;
    column.down = Math.min(column.down, Math.max(0, column.cards.length - 1));
  }
  if (to.pile === 'foundation') {
    next.foundations[to.pileIndex].push(card);
  } else {
    next.tableau[to.pileIndex].cards.push(...moving);
  }
  return next;
}

/** Every legal destination for `card`, best first. */
export function destinations(state, card) {
  const result = [];
  const consider = to => {
    if (move(state, card, to)) {
      result.push(to);
    }
  };
  consider({pile: 'foundation', pileIndex: suitOf(card)});
  const from = locate(state, card);
  for (let i = 0; i < 7; i++) {
    // Moving a whole column to an empty one achieves nothing.
    const pointless =
      from.pile === 'tableau' && from.index === 0 && state.tableau[i].cards.length === 0;
    if (!pointless) {
      consider({pile: 'tableau', pileIndex: i});
    }
  }
  return result;
}

export const isWon = state => state.foundations.every(pile => pile.length === 13);

/** Whether repeatedly calling finishStep is certain to win. */
export function canFinish(state) {
  return (
    !isWon(state) &&
    state.tableau.every(column => column.down === 0) &&
    (state.drawCount === 1 || state.stock.length + state.waste.length === 0)
  );
}

export function finishStep(state) {
  const tops = [last(state.waste), ...state.tableau.map(column => last(column.cards))];
  for (const card of tops) {
    if (card !== undefined) {
      const next = move(state, card, {pile: 'foundation', pileIndex: suitOf(card)});
      if (next) {
        return next;
      }
    }
  }
  return draw(state);
}

// Whether playing the top of the waste is possible now or later in the stock.
function drawingHelps(state) {
  let current = state;
  // Enough draws to see the rest of the stock and then one full pass.
  const draws = 2 * (Math.ceil((state.stock.length + state.waste.length) / state.drawCount) + 1);
  for (let i = 0; i < draws; i++) {
    current = draw(current);
    if (!current) {
      return false;
    }
    if (current.waste.length > 0 && destinations(current, last(current.waste)).length > 0) {
      return true;
    }
  }
  return false;
}

/** Whether another empty column could be used, by a king not already at the bottom of one. */
function spaceWanted(state) {
  const isKing = card => rankOf(card) === 12;
  const waiting =
    state.stock.filter(isKing).length +
    state.waste.filter(isKing).length +
    state.tableau.reduce(
      (count, {cards, down}) => count + cards.filter((card, i) => i > 0 && i >= down && isKing(card)).length,
      0,
    );
  return waiting > state.tableau.filter(({cards}) => cards.length === 0).length;
}

/** Suggests {card, to} or {draw: true}, or null if nothing makes progress. */
export function hint(state) {
  const canUseSpace = spaceWanted(state);
  const reveals = [];
  const foundation = [];
  const freesHome = [];
  const makesSpace = [];
  state.tableau.forEach(({cards, down}, pileIndex) => {
    if (cards.length === 0) {
      return;
    }
    const top = last(cards);
    const home = {pile: 'foundation', pileIndex: suitOf(top)};
    if (move(state, top, home)) {
      (down > 0 && down === cards.length - 1 ? reveals : foundation).push({card: top, to: home});
    }
    for (let index = down; index < cards.length; index++) {
      const to = destinations(state, cards[index]).find(({pile}) => pile === 'tableau');
      if (!to) {
        continue;
      }
      if (index === down) {
        if (down > 0) {
          reveals.push({card: cards[index], to, down});
        } else if (canUseSpace) {
          // This empties the column, which only helps if a king can move into it.
          makesSpace.push({card: cards[index], to});
        }
      } else {
        const exposed = cards[index - 1];
        const after = move(state, cards[index], to);
        if (move(after, exposed, {pile: 'foundation', pileIndex: suitOf(exposed)})) {
          freesHome.push({card: cards[index], to});
        }
      }
    }
  });
  if (foundation.length > 0 && rankOf(foundation[0].card) < 2) {
    return foundation[0];
  }
  if (reveals.length > 0) {
    return reveals.reduce((best, item) => ((item.down ?? 0) > (best.down ?? 0) ? item : best));
  }
  const waste = last(state.waste);
  if (waste !== undefined) {
    const [to] = destinations(state, waste);
    if (to) {
      return {card: waste, to};
    }
  }
  if (foundation.length > 0) {
    return foundation[0];
  }
  if (freesHome.length > 0) {
    return freesHome[0];
  }
  if (makesSpace.length > 0) {
    return makesSpace[0];
  }
  return drawingHelps(state) ? {draw: true} : null;
}
