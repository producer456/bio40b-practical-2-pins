# BIOL 40B — Practical 2: Build Your Own Pins

A study site for the BIOL 40B lab practical 2 models (heart, thorax, lungs,
larynx, airway, head). **You** place the pins and name them, then the site
tests you on what you built: one pin lights up, you type what it is, two
minutes per slide.

Live: https://producer456.github.io/bio40b-practical-2-pins/

This is a **separate site** from:

- the labeling app — https://producer456.github.io/bio40b-lab-exam-2-labeling/
- the spelling drill — https://producer456.github.io/bio40b-spelling-drill/

Nothing here reads or writes their data. All three share the
`producer456.github.io` origin, so this app namespaces every localStorage key
under `bio40b_p2_`.

## Using it

**Build mode**

- Tap the image to drop a pin, type what it is, Enter.
- Drag a pin to nudge it; tap a pin (or its label) to rename; `×` to delete.
- **Drag a label anywhere you like** — a dotted leader line keeps it connected
  to its pin, so labels can sit clear of the structure instead of covering it.
  Drop one back on top of its pin and it reverts to tracking the pin. Moved
  labels are stored as `lx`/`ly` alongside the pin and travel through
  export/import and the repo preset.
- Pinch, scroll or use the zoom buttons for precise placement — pins keep a
  constant on-screen size at any zoom, and tags hide past 160% so they don't
  cover the model.
- Rename a slide in the sidebar if you prefer your own wording.
- Everything saves to the browser as you go.

**Label syntax**

| You type | Accepted answers |
| --- | --- |
| `Bicuspid valve / Mitral valve` | either wording |
| `Aorta (ascending)` | `aorta` or `aorta ascending` |

Answers ignore case, punctuation, extra spaces and a leading "the".

**Test mode**

- Pick slides, then Start.
- Timed (default 2:00 per slide) or untimed; when the clock runs out the
  remaining pins on that slide are marked wrong and it moves on.
- Optional shuffle, optional dimmed context pins, optional strict spelling.
- Results break down per slide, and you can retry only the ones you missed.

**Typo forgiveness.** A near miss is accepted and flagged "watch the spelling"
— but only if the answer isn't closer to some *other* structure you've pinned.
`inferior vena cava` is three edits from `superior vena cava` and is always
marked wrong, never treated as a typo. Turn on Strict spelling to require
exact answers.

## Sharing a pin set

- **Export pin set** downloads a JSON file — import it on another device or
  send it to a classmate.
- To make your pins the site default for everyone:

  ```sh
  python3 tools/key-to-preset.py ~/Downloads/bio40b-practical2-pins-YYYY-MM-DD.json
  git commit -am "Update the built-in pin set"
  ```

  Then hit **Reset everything** in the browser so your device copy stops
  shadowing the committed one. Load order is
  `localStorage` → `preset.js` → empty.

## Layout

```
index.html      markup for all four views (build / setup / run / results)
styles.css      the shared BIOL 40B look
slides.js       the 14 slides: image path, default title, hint
preset.js       GENERATED — the built-in pin set
app.js          logic + UI; the top section is DOM-free and unit-tested
tools/          key-to-preset.py
tests/          logic-test.js
images/         the lab photos, renamed to stable slugs
```

## Tests

No node on this machine, so the suite runs under gjs (SpiderMonkey). `app.js`
returns before touching the DOM when `document` is undefined, so it loads
cleanly there.

```sh
gjs tests/logic-test.js
```

Covers answer normalization, synonym and parenthetical handling, typo
tolerance, the confusable-structure guard, queue building and the clock.

To try it in a browser, serve it locally — **never** test against
`producer456.github.io`, since that origin holds real saved work for the other
two sites:

```sh
python3 -m http.server 8080   # then open http://localhost:8080/
```

## Images

The 14 photos are the author's own lab images of the practical 2 models,
copied in from `~/Downloads/Images for practical 2 40b` and renamed to stable
slugs so pin coordinates never break.
