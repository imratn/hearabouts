# Hearabouts

Record voices, place them in a room, move them around, and hear the scene on headphones as if you were there. Made for audiobooks, audio drama and anyone telling a story with more than one voice.

It runs in the browser with no dependencies and no build step. Audio never leaves your device.

## Run it

```sh
python3 -m http.server 8000
```

Open http://localhost:8000. Opening `index.html` directly will not work, because browsers block modules loaded from `file://`. When you host it, use HTTPS: browsers allow the microphone only on HTTPS or localhost.

- `index.html` is the studio.
- `listen.html` is the single-voice page with the blind listening test.

## Test it

```sh
node --test tests/*.test.mjs
```

## Files

| File | Purpose |
| --- | --- |
| `engine.js` | The audio engine. Usable on its own |
| `project.js` | The scene document: clips, movement, recording checks, file format |
| `app.js` | The studio interface |
| `capture.js` | Microphone capture, on the audio thread |
| `zip.js` | Wraps exports for hosts that refuse `.wav` downloads |
| `listen.js` | The listening test page |
| `demo/`, `voice.mp3` | Computer-generated voices made with Kokoro (Apache 2.0) |

## Shortcuts

| Key | Action |
| --- | --- |
| Space | Play or pause |
| S | Split at the playhead |
| Delete | Delete the selected clip or movement point |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Arrow keys | Move the focused voice, listener or clip. Hold Shift for bigger steps |

## Use the engine elsewhere

```js
import { createSpace } from './engine.js';

const ctx = new AudioContext(), space = createSpace(ctx);
const room = { w: 12, d: 6, h: 3, walls: 'plaster', floor: 'wood', ceiling: 'plaster', furnish: 0.5, open: false };
space.room(room);
const voice = space.voice();
source.connect(voice.input); // any mono Web Audio node
voice.place({ room, ear: { x: 1, y: 2, z: 1.6 }, facing: 0, voice: { x: 11, y: 4, z: 1.6 } });
```

## Project files

A project is one JSON file. Positions are metres, times are seconds, and each sound is stored as 48 kHz 16-bit mono in base64. `project.js` checks and limits every field on opening, because files may come from strangers.

## Known limits

- The browser's ear filter is generic, so front and back can be confused.
- With more than 3 voices (1 on touch devices), live playback uses fewer wall bounces. Exports always use all of them.
- Rooms are boxes. Furniture is one overall amount, not objects.
- Moving a voice does not shift its pitch (no Doppler effect).
- Voices radiate equally in every direction, and height does not change over time.

## Licence

Apache 2.0. See `LICENSE`.
