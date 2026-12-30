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

## Record from a script

Choose **Script** and paste a play, a dialogue or a page of a story. Each character becomes a voice, and each line appears in large text to be read aloud. Takes go onto the timeline in script order, even when recorded out of order.

These layouts are understood:

```text
ADA: You're early. (looks up)        name, colon, speech
ADA. You're early.                   capitals, full stop, speech

ADA.                                 name on its own line,
You're early.                        as Project Gutenberg prints plays

[Ben walks to the piano.]            directions become notes
```

## Scenes, and who is in the room

A story has one cast and any number of scenes. Each scene has its own room, listener and timeline. Playback goes on from one scene to the next.

- A pasted script starts a new scene at each act, scene or chapter heading. "The same scene" keeps the room; otherwise the description gives a first guess at one.
- People come and go. Directions such as `[Enter Nora]` or `[The Porter goes out.]` set when, and without one a person is there from their first line to their last. The shaded band on the timeline shows this, and its ends can be dragged.
- Whoever is not in the room waits in the Offstage list. Someone who speaks is always heard and shown.
- Scenes can be split, joined, renamed and deleted, and can copy another scene's room.
- Export one scene, the whole story, or one file per scene.

## Recordings you already have

Paste the script, choose **Add recordings**, and give it a folder, files or a zip. Each recording is matched to its line using whatever clues exist:

| Clue | Example |
| --- | --- |
| Words in the name | `021__Hide_the_tree_carefully.mp3` |
| The character in the name | `turn_004_helmer.mp3` |
| A folder for each character | `Nora/001.mp3`, `Helmer/001.mp3` |
| A CSV or JSON manifest | a column with the file name, and others for the speaker, words or role |
| The order, and how long each one lasts | `001.mp3`, `002.mp3` |

You see every match before anything is added, can play each one, and can change it. Correcting one fits the others around it. Several recordings of one line are joined. Spoken names, titles and directions are left out when they are not needed.

With no script, the names or folders say who speaks, which suits podcasts and interviews too. To use one recording for one line, open the line and choose **Use a file**.

## Stage directions as movement

Directions in brackets appear in the **Moves** tab with the moment they happen. For "moves closer to Ben" the person is offered a walk to Ben. For "goes to the stove" you show where the stove is once, and it is remembered for that scene. Anything unclear asks you to click a spot. Directions that bring people in or send them out are already handled.

When pasting a script you can choose to have a narrator read the directions aloud instead. The Moves tab still lists them.

## See the room

The room fills the window, and the controls float over it. Close the settings with the sliders button, and drag the top edge of the timeline to resize it, to give the room more space. The Plan, 3D and My seat switch changes how you see the scene. All three show the same thing, and you can edit in any of them.

- **Plan** looks straight down.
- **3D** shows the room as a model. Drag empty space to turn it, hold Shift or use the right button to slide it, scroll or pinch to zoom, double-click to reset. Drag people across the floor, and drag the ↕ beside a name to raise or lower them, for a balcony or a stage. Thin lines show the sound's first bounce off each surface.
- **My seat** is what you see from where you listen. Drag to turn your head.

The 3D view needs WebGL2, and draws the same room that you hear.

## Captions and movement points

Lines from the script show in a strip above the timeline. Speech is on top and stage directions below, each at the moment it happens. Long ones turn a page at a time. The captions button beside the view switch hides them.

Every path has points, on the map and as diamonds on the timeline. Drag one to move it. Hold Ctrl (Cmd on a Mac) and click to select several, or Shift for all between, then drag any of them to move them together: across the floor on the map, or in time on the timeline.

Stage directions are read from your own script. Nothing about any play is built in, and a place can be anything: "walks to the reactor" works as well as "goes to the stove". Reading directions works for English.

## Rooms, stages and seats

In **Scene**, pick a shape or press **Edit the layout** to drag the corners yourself. Echoes come off the walls you draw, people stay inside them, and a voice round a corner sounds duller and comes from the corner.

Add a stage and rows of seats, then tap any seat to listen from it. People on the stage or on a raised row stand at that height. **Colour seats by how clear the voice is** shows where words are easy to follow and where echo blurs them (speech clarity, C50).

### Several rooms

**Add a wall with a door** divides a space into rooms, up to eight. Each has its own name, materials and echo. Drag the wall, turn it, or slide its door on the plan.

A voice in the next room comes out of the doorway: quieter, duller, and with that room's echo behind it. Close the door and only a muffled trace gets through. A door can also move during the scene: pick its room in **Scene** and press **Shut it** or **Open it** at the playhead. You hear it swing, from where it is, and the voices behind it fade or come clear. Its points sit on their own timeline row. People walk through doors, not walls, and "goes to the kitchen" in a script sends them to the room with that name.

## Script layouts

Text without a name goes to a narrator, unless you turn that off. Check that you have the right to record a text before you publish it.

## Test it

```sh
node --test tests/*.test.mjs
```

## Files

| File | Purpose |
| --- | --- |
| `engine.js` | The audio engine. Usable on its own, with `rooms.js` |
| `project.js` | The story: cast, scenes, clips, movement, script reader, recording checks, file format |
| `rooms.js` | Room shapes, stages and seats |
| `app.js` | The studio interface |
| `view3d.js` | The 3D and seat views, drawn with WebGL2 and no libraries |
| `capture.js` | Microphone capture, on the audio thread |
| `match.js` | Works out which recording belongs to which line |
| `files.js` | Reads folders, drops and zips |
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
| Space, arrow keys in a script | Record or stop, next or previous line |
| Arrow keys in 3D | Turn the room. `+` and `-` zoom |
| Arrow keys in My seat | Turn your head, step forwards and back |
| Page Up, Page Down | Raise or lower the focused person |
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
- When more than 3 people speak at once (1 on touch devices), live playback uses fewer wall bounces for the extra voices. Exports always use all of them.
- Matching does not listen to the words in a recording. Files with unhelpful names in a mixed-up order need sorting by hand.
- Reading directions is guesswork. Check who comes and goes before you rely on it.
- Only the open scene and its neighbours are held in memory. Saving a project still gathers every recording into one file, which gets heavy beyond an hour or so.
- A person cannot walk from one room to another within a scene.
- Walls are straight and upright, and ceilings are flat. All rooms in a scene share one ceiling height. While a door moves, what comes through it changes, but the length of each room's own echo stays the same. Furniture is one overall amount, not objects.
- Echoes treat the floor as flat: raised rows and stages change where people are, not how sound bounces.
- Seat clarity is an estimate that has not been checked against measured rooms. Do not use it to decide how to build or treat a real one.
- Moving a voice does not shift its pitch (no Doppler effect).
- Voices radiate equally in every direction. A person's height changes only with the floor under them.

## Licence

Apache 2.0. See `LICENSE`.
