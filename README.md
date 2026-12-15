# Solitaire

Klondike solitaire in the browser: https://robhogan.github.io/solitaire/

Plain HTML, CSS and JavaScript with no dependencies and no build step. GitHub Pages serves the root of `main`.

## Playing

- Drag cards, or tap one to send it to the best available place.
- Tap the stock to draw, and tap it again when empty to turn the waste over.
- Choose Draw 1 or Draw 3 when starting a new deal.
- Keys: `D` draw, `U` undo, `H` hint, `N` new deal, `Enter` to play the focused card.

The current game and your statistics are saved in the browser.

## Development

- `npm start` serves the game at http://localhost:8000.
- `npm test` runs the rules tests.
- `game.js` holds the rules as pure functions, and `ui.js` handles rendering and input.
