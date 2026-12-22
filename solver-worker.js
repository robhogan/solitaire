import {findWinnableDeck} from './solver.js';

// Searching can take a while on a phone, so it happens here, off the main thread.
addEventListener('message', ({data: {drawCount}}) => {
  postMessage({drawCount, deck: findWinnableDeck(drawCount)});
});
