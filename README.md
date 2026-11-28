# Hexsight

Train yourself to read hex at a glance: the way a Tetris player sees a piece,
not the way you work out a sum.

**Play it:** https://brosilio.github.io/hexsight/

Plain HTML, CSS and JavaScript. No build step, no dependencies, no network
requests. Styled after a tank's multi-function display: phosphor-green panels,
soft keys along the bottom, a status line.

## Drills

| Drill  | Prompt  | You answer |
|--------|---------|------------|
| NIBBLE | `0`–`F`   | its decimal value, 0–15 |
| ANCHOR | `X0`      | the 16 landmarks: 0, 16, 32 … 240 |
| BYTE   | `00`–`FF` | its decimal value, 0–255 |
| ASCII  | `20`–`7E` | the character (type it) |
| UTF-8  | `00`–`FF` | the byte's role: `0` continuation, `1`–`4` sequence length, `.` invalid |

## How it teaches

A byte is `HI × 16 + LO`. Learn the 16 low digits and the 16 anchors, then
drill the 256 combinations until "B0 + 7" stops being a sum and becomes 183.

- **Spaced repetition.** Every item sits in a box from 0 to 5. A fast correct
  answer moves it up, a slow one leaves it, a miss drops it to 0 and brings it
  back two items later. New items join only once you have just a few shaky
  ones.
- **No guessing.** A correct answer advances the moment it's complete; the
  first digit that can't be part of the answer is a miss.
- **Misses teach.** The status line shows the breakdown
  (`B7 = B0 + 7 = 176 + 7 = 183`, `4D -> LETTER #13 (A=41) -> M`,
  `E2 = 1110xxxx -> LEADS 3 BYTES`).

## Seeing it

Every value is shown several ways at once, so recognition comes from more than
the digits:

- **Shape:** the byte's 8 bits, with their place values (128 … 1) above, each
  nibble under its hex digit.
- **Color:** each nibble takes a Tetris color, ordered as a rainbow so hue reads
  as magnitude (`0-1` grey, `2-3` red, `4-5` orange, `6-7` yellow, `8-9` green,
  `A-B` cyan, `C-D` blue, `E-F` purple). The 0–F strip across the top
  highlights the digits on screen.
- **Gauge:** 16 colored sectors, one per high digit; the needle shows the exact
  value after you answer.
- **Sound:** keys play their phone (DTMF) tones, hits are pitched by value, and
  a miss replays the correct keys.
- **NEXT queue:** the next three items, like Tetris's piece preview.

SHAPE, COLOR, NUMPAD and SOUND can each be switched off to test yourself
without that cue.

## Numpad

The decimal and UTF-8 drills double as a numpad trainer. The on-screen keypad
copies a real one, lights each key as you type, and after a miss replays the
correct keys in order. Physical keypads work with NumLock on or off.

## Running it locally

Open `index.html` in a browser, or serve the folder:

```sh
python3 -m http.server
```

Progress is saved in your browser's local storage, per drill.

## License

[0BSD](LICENSE): do whatever you like with it.
