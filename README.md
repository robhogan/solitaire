# Solitaire

Klondike solitaire in the browser: https://robhogan.github.io/solitaire/

Plain HTML, CSS and JavaScript with no dependencies and no build step. GitHub Pages serves the root of `main`.

## Playing

- Drag cards, or tap one to send it to the best available place.
- Tap the stock to draw, and tap it again when empty to turn the waste over.
- Choose Draw 1 or Draw 3 when starting a new deal. The game remembers your choice.
- Tick "Only deal games that can be won" to get only deals that a solver has shown can be won.
- Keys: `D` draw, `U` undo, `H` hint, `N` new deal, `Enter` to play the focused card.

To install it on a phone, open New deal and choose Install app. On an iPhone or iPad, use Add to Home Screen in the Share menu instead. It then opens full screen and works offline.

The current game and your statistics are saved in the browser.

## Development

- `npm start` serves the game at http://localhost:8000.
- `npm test` runs the rules tests.
- `game.js` holds the rules as pure functions, and `ui.js` handles rendering and input.
- `solver.js` searches for a win, and `solver-worker.js` runs it off the main thread to find winnable deals ahead of time.
- `sw.js` caches the game for offline play. Add any new file to its `FILES` list.
