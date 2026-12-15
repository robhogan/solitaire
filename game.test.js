import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as game from './game.js';

function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const [SPADES, HEARTS, CLUBS, DIAMONDS] = [0, 13, 26, 39];
const ACE = 0;
const QUEEN = 11;
const KING = 12;

function stateWith({drawCount = 1, stock = [], waste = [], foundations, columns = []}) {
  return {
    drawCount,
    stock,
    waste,
    foundations: foundations ?? [[], [], [], []],
    tableau: Array.from({length: 7}, (_, i) => columns[i] ?? {cards: [], down: 0}),
  };
}

test('deals 28 cards to the tableau with only the top cards face up', () => {
  const state = game.deal(3, game.shuffledDeck(seeded(1)));
  assert.ok(game.isValidState(state));
  assert.equal(state.stock.length, 24);
  assert.deepEqual(state.tableau.map(c => c.cards.length), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(state.tableau.map(c => c.down), [0, 1, 2, 3, 4, 5, 6]);
});

test('drawing through the stock and turning it over restores its order', () => {
  const start = game.deal(3, game.shuffledDeck(seeded(2)));
  let state = start;
  for (let i = 0; i < 8; i++) {
    state = game.draw(state);
  }
  assert.equal(state.stock.length, 0);
  assert.deepEqual(game.draw(state), start);
});

test('tableau builds down in alternating colors', () => {
  const state = stateWith({
    waste: [HEARTS + QUEEN],
    columns: [
      {cards: [SPADES + KING], down: 0},
      {cards: [DIAMONDS + KING], down: 0},
    ],
  });
  assert.ok(game.move(state, HEARTS + QUEEN, {pile: 'tableau', pileIndex: 0}));
  assert.equal(game.move(state, HEARTS + QUEEN, {pile: 'tableau', pileIndex: 1}), null);
  assert.equal(game.move(state, HEARTS + QUEEN, {pile: 'tableau', pileIndex: 2}), null);
  assert.equal(game.move(state, HEARTS + QUEEN, {pile: 'foundation', pileIndex: 1}), null);
});

test('moving a run takes the cards on it and turns over the card beneath', () => {
  const state = stateWith({
    columns: [{cards: [CLUBS + 4, SPADES + KING, HEARTS + QUEEN], down: 1}],
  });
  const next = game.move(state, SPADES + KING, {pile: 'tableau', pileIndex: 3});
  assert.deepEqual(next.tableau[3].cards, [SPADES + KING, HEARTS + QUEEN]);
  assert.deepEqual(next.tableau[0], {cards: [CLUBS + 4], down: 0});
  assert.deepEqual(state.tableau[0].down, 1);
});

test('foundations build up from the ace in suit', () => {
  const state = stateWith({waste: [SPADES + 1, SPADES + ACE]});
  const next = game.move(state, SPADES + ACE, {pile: 'foundation', pileIndex: 0});
  assert.ok(game.move(next, SPADES + 1, {pile: 'foundation', pileIndex: 0}));
  assert.equal(game.move(state, SPADES + ACE, {pile: 'foundation', pileIndex: 2}), null);
});

test('face-down and covered waste cards cannot be picked up', () => {
  const state = stateWith({
    waste: [1, 2],
    columns: [{cards: [3, 4], down: 1}],
  });
  assert.deepEqual(game.pickUp(state, 1), []);
  assert.deepEqual(game.pickUp(state, 3), []);
  assert.deepEqual(game.pickUp(state, 4), [4]);
});

test('hint reports when nothing is left to do', () => {
  assert.equal(game.hint(stateWith({columns: [{cards: [5], down: 0}]})), null);
});

for (const drawCount of [1, 3]) {
  test(`following hints in draw ${drawCount} keeps the state valid and wins some deals`, () => {
    let wins = 0;
    for (let seed = 0; seed < 200; seed++) {
      let state = game.deal(drawCount, game.shuffledDeck(seeded(seed)));
      for (let i = 0; i < 500 && !game.isWon(state); i++) {
        if (game.canFinish(state)) {
          let steps = 0;
          while (!game.isWon(state)) {
            state = game.finishStep(state);
            assert.ok(++steps < 2000, 'finishing must terminate');
          }
          break;
        }
        const suggestion = game.hint(state);
        if (!suggestion) {
          break;
        }
        state = suggestion.draw
          ? game.draw(state)
          : game.move(state, suggestion.card, suggestion.to);
        assert.ok(state && game.isValidState(state));
      }
      wins += game.isWon(state) ? 1 : 0;
    }
    assert.ok(wins > 5, `won ${wins}`);
  });
}
