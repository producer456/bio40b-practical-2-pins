/* BIOL 40B — Practical 2: Build Your Own Pins
 *
 * You place the pins and name them yourself; the test then shows one pin at a
 * time and asks what it is, 2 minutes per slide.
 *
 * Layout of this file:
 *   1. Pure logic (answer grading, queue building) — no DOM, unit-tested
 *   2. Storage
 *   3. Build mode UI
 *   4. Test mode UI
 *   5. Boot
 */

(function (global) {
'use strict';

/* ══════════════════════════════════════════════════════════════════
   1. PURE LOGIC
   ══════════════════════════════════════════════════════════════════ */

/* Fold an answer down to the part that actually matters: lowercase, no
   accents, no punctuation, no leading article, single spaces. */
const COMBINING_MARKS = new RegExp('[\\u0300-\\u036f]', 'g');

function normalizeAnswer(s) {
    if (s === null || s === undefined) return '';
    return String(s)
        .normalize('NFD').replace(COMBINING_MARKS, '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^(the|a|an)\s+/, '');
}

/* A label may offer several acceptable wordings:
     "Bicuspid valve / Mitral valve"   -> either wording
     "Aorta (ascending)"               -> with or without the bracketed part
   Returns the set of normalized forms that count as correct. */
function expandVariants(label) {
    const out = new Set();
    String(label || '').split(/[\/;]/).forEach(function (alt) {
        const withParens = alt.replace(/[()\[\]]/g, ' ');
        const withoutParens = alt.replace(/[([][^)\]]*[)\]]/g, ' ');
        [withParens, withoutParens].forEach(function (form) {
            const n = normalizeAnswer(form);
            if (n) out.add(n);
        });
    });
    return out;
}

function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let prev = new Array(b.length + 1);
    let cur = new Array(b.length + 1);
    for (let j = 0; j <= b.length; j++) prev[j] = j;
    for (let i = 1; i <= a.length; i++) {
        cur[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
            cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        }
        const swap = prev; prev = cur; cur = swap;
    }
    return prev[b.length];
}

/* How many characters of slop to forgive. Deliberately tight: "superior vena
   cava" and "inferior vena cava" are only 3 edits apart, and a practical that
   accepts one for the other is worse than useless. */
function typoTolerance(len) {
    return Math.min(3, Math.max(1, Math.floor(len / 10)));
}

function bestDistance(given, variants) {
    let best = Infinity;
    variants.forEach(function (v) {
        const d = levenshtein(given, v);
        if (d < best) best = d;
    });
    return best;
}

/* Grade one answer.
     label       the pin's label, as typed in Build mode
     others      every OTHER label in the whole pin set (confusion guard)
     strict      exact match only
   -> { verdict: 'right' | 'close' | 'wrong', normalized }
   'close' means accepted, but the spelling was off. */
function gradeAnswer(given, label, others, strict) {
    const g = normalizeAnswer(given);
    const variants = expandVariants(label);
    if (!g) return { verdict: 'wrong', normalized: g };
    if (variants.has(g)) return { verdict: 'right', normalized: g };
    if (strict) return { verdict: 'wrong', normalized: g };

    const mine = bestDistance(g, variants);
    if (!isFinite(mine)) return { verdict: 'wrong', normalized: g };

    /* Find the closest label that is NOT this one. If the student's answer is
       at least as close to some other structure, it isn't a typo — it's the
       wrong structure. */
    let rivalBest = Infinity;
    (others || []).forEach(function (other) {
        const ov = expandVariants(other);
        // Skip anything that is really the same structure — the pin's own
        // label, a duplicate of it on another slide, or an accepted synonym.
        let sameThing = false;
        ov.forEach(function (v) { if (variants.has(v)) sameThing = true; });
        if (sameThing) return;
        if (ov.has(g)) { rivalBest = 0; return; }
        const d = bestDistance(g, ov);
        if (d < rivalBest) rivalBest = d;
    });

    let shortest = Infinity;
    variants.forEach(function (v) { if (v.length < shortest) shortest = v.length; });
    const tol = typoTolerance(shortest);

    if (mine <= tol && mine < rivalBest) return { verdict: 'close', normalized: g };
    return { verdict: 'wrong', normalized: g };
}

function shuffleInPlace(arr, rand) {
    const r = rand || Math.random;
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
}

/* Build the run queue: an array of slide blocks, each holding its pin ids in
   ask-order. Blocks stay whole so the per-slide clock means something.
     pinsBySlide  { slideId: [pin, ...] }
     order        slide ids to include, in display order
     opts         { shuffle }
     only         optional Set of "slideId::pinId" to restrict to (retry) */
function buildQueue(pinsBySlide, order, opts, only) {
    const blocks = [];
    order.forEach(function (slideId) {
        const list = (pinsBySlide[slideId] || []).filter(function (p) {
            if (!String(p.label || '').trim()) return false;
            if (only && !only.has(slideId + '::' + p.id)) return false;
            return true;
        });
        if (list.length) blocks.push({ slideId: slideId, pinIds: list.map(function (p) { return p.id; }) });
    });
    if (opts && opts.shuffle) {
        shuffleInPlace(blocks, opts.rand);
        blocks.forEach(function (b) { shuffleInPlace(b.pinIds, opts.rand); });
    }
    return blocks;
}

function countQuestions(blocks) {
    return blocks.reduce(function (n, b) { return n + b.pinIds.length; }, 0);
}

/* Where a leader line should meet a label box: walk from the label's centre
   toward the pin and stop at the box edge, so the dotted line touches the
   label rather than disappearing under it.
     cx, cy   label centre
     hw, hh   label half-width / half-height
     px, py   the pin
   Returns null when the pin sits inside the label — then no line is wanted. */
function rectEdgePoint(cx, cy, hw, hh, px, py) {
    const dx = px - cx, dy = py - cy;
    if (!dx && !dy) return null;
    const tx = dx ? Math.abs(hw / dx) : Infinity;
    const ty = dy ? Math.abs(hh / dy) : Infinity;
    const t = Math.min(tx, ty);
    if (!isFinite(t) || t >= 1) return null;
    return { x: cx + dx * t, y: cy + dy * t };
}

function clamp01(v) { return Math.min(1, Math.max(0, v)); }

function formatClock(sec) {
    const s = Math.max(0, Math.ceil(sec));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

const LOGIC = {
    normalizeAnswer: normalizeAnswer,
    expandVariants: expandVariants,
    levenshtein: levenshtein,
    typoTolerance: typoTolerance,
    gradeAnswer: gradeAnswer,
    buildQueue: buildQueue,
    countQuestions: countQuestions,
    rectEdgePoint: rectEdgePoint,
    clamp01: clamp01,
    formatClock: formatClock,
    shuffleInPlace: shuffleInPlace
};

global.P2_LOGIC = LOGIC;

/* Loaded for unit tests (gjs, no DOM) — stop here. */
if (typeof document === 'undefined') return;

/* ══════════════════════════════════════════════════════════════════
   2. STORAGE
   ══════════════════════════════════════════════════════════════════ */

/* Namespaced hard: this site shares the producer456.github.io origin (and so
   localStorage) with the labeling app and the spelling drill. Nothing here may
   read or write their keys. */
const NS = 'bio40b_p2_';
const K_PINS = NS + 'pins';
const K_TITLES = NS + 'titles';
const K_SETTINGS = NS + 'settings';

let pinsBySlide = {};
let titleOverrides = {};
let settings = {
    timed: true,
    seconds: 120,
    shuffle: true,
    showOthers: false,
    strict: false,
    slides: null      // null = "every slide that has pins"
};

let nextPinSeq = 1;

function readJSON(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        const val = JSON.parse(raw);
        return (val && typeof val === 'object') ? val : fallback;
    } catch (e) {
        return fallback;
    }
}

function writeJSON(key, val) {
    try {
        localStorage.setItem(key, JSON.stringify(val));
        return true;
    } catch (e) {
        toast('Could not save — browser storage is full or blocked', 'error');
        return false;
    }
}

function sanitizePins(raw) {
    const clean = {};
    if (!raw || typeof raw !== 'object') return clean;
    SLIDE_ORDER.forEach(function (slideId) {
        const list = raw[slideId];
        if (!Array.isArray(list)) return;
        const kept = [];
        list.forEach(function (p) {
            if (!p || typeof p !== 'object') return;
            const x = Number(p.x), y = Number(p.y);
            if (!isFinite(x) || !isFinite(y)) return;
            const pin = {
                id: String(p.id || ('p' + (nextPinSeq++))),
                x: Math.min(1, Math.max(0, x)),
                y: Math.min(1, Math.max(0, y)),
                label: String(p.label || '')
            };
            // lx/ly are only present once the label has been dragged off its
            // default spot; absent means "park it just above the pin".
            const lx = Number(p.lx), ly = Number(p.ly);
            if (isFinite(lx) && isFinite(ly)) {
                pin.lx = Math.min(1, Math.max(0, lx));
                pin.ly = Math.min(1, Math.max(0, ly));
            }
            kept.push(pin);
        });
        if (kept.length) clean[slideId] = kept;
    });
    return clean;
}

function loadState() {
    const stored = localStorage.getItem(K_PINS);
    pinsBySlide = sanitizePins(stored ? readJSON(K_PINS, {}) : PRESET_PINS);
    titleOverrides = stored
        ? readJSON(K_TITLES, {})
        : Object.assign({}, PRESET_TITLES);
    settings = Object.assign(settings, readJSON(K_SETTINGS, {}));

    // Keep the id counter clear of anything already stored.
    Object.keys(pinsBySlide).forEach(function (s) {
        pinsBySlide[s].forEach(function (p) {
            const n = parseInt(String(p.id).replace(/\D/g, ''), 10);
            if (isFinite(n) && n >= nextPinSeq) nextPinSeq = n + 1;
        });
    });
}

function savePins() { writeJSON(K_PINS, pinsBySlide); writeJSON(K_TITLES, titleOverrides); }
function saveSettings() { writeJSON(K_SETTINGS, settings); }

function slideTitle(slideId) {
    return titleOverrides[slideId] || (SLIDE_DATA[slideId] && SLIDE_DATA[slideId].title) || slideId;
}

function slidePins(slideId) {
    if (!pinsBySlide[slideId]) pinsBySlide[slideId] = [];
    return pinsBySlide[slideId];
}

function namedPinCount(slideId) {
    return (pinsBySlide[slideId] || []).filter(function (p) { return String(p.label || '').trim(); }).length;
}

function allLabels() {
    const out = [];
    Object.keys(pinsBySlide).forEach(function (s) {
        pinsBySlide[s].forEach(function (p) {
            const l = String(p.label || '').trim();
            if (l) out.push(l);
        });
    });
    return out;
}

/* ══════════════════════════════════════════════════════════════════
   3. BUILD MODE
   ══════════════════════════════════════════════════════════════════ */

const $ = function (id) { return document.getElementById(id); };

let currentSlide = SLIDE_ORDER[0];
let selectedPinId = null;
let scale = 1, panX = 0, panY = 0;

const MIN_SCALE = 1, MAX_SCALE = 6;

function toast(msg, kind) {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.className = 'toast'; }, 2600);
}

function showView(name) {
    ['view-build', 'view-setup', 'view-run', 'view-results'].forEach(function (id) {
        $(id).hidden = (id !== 'view-' + name);
    });
    $('btn-mode-build').classList.toggle('active', name === 'build');
    $('btn-mode-test').classList.toggle('active', name !== 'build');
    window.scrollTo(0, 0);
}

/* ---- tabs ---- */

function renderTabs() {
    const nav = $('slide-tabs');
    nav.textContent = '';
    SLIDE_ORDER.forEach(function (slideId) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tab' + (slideId === currentSlide ? ' active' : '');
        const name = document.createElement('span');
        name.textContent = slideTitle(slideId);
        const badge = document.createElement('span');
        const n = (pinsBySlide[slideId] || []).length;
        badge.className = 'badge' + (n ? '' : ' zero');
        badge.textContent = String(n);
        btn.appendChild(name);
        btn.appendChild(badge);
        btn.addEventListener('click', function () { selectSlide(slideId); });
        nav.appendChild(btn);
    });
    const active = nav.querySelector('.tab.active');
    if (active && active.scrollIntoView) {
        active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
}

function selectSlide(slideId) {
    closeEditor();
    currentSlide = slideId;
    selectedPinId = null;
    resetZoom();
    const data = SLIDE_DATA[slideId];
    $('main-image').src = data.src;
    $('main-image').alt = slideTitle(slideId);
    $('slide-title-input').value = slideTitle(slideId);
    $('slide-hint').textContent = data.hint || '';
    renderTabs();
    renderPins();
}

/* ---- zoom & pan ---- */

function applyTransform() {
    const container = $('image-container');
    const vp = $('image-viewport');
    const w = container.offsetWidth, h = container.offsetHeight;
    const maxX = 0, maxY = 0;
    const minX = Math.min(0, vp.clientWidth - w * scale);
    const minY = Math.min(0, vp.clientHeight - h * scale);
    panX = Math.min(maxX, Math.max(minX, panX));
    panY = Math.min(maxY, Math.max(minY, panY));
    container.style.transform = 'translate(' + panX + 'px,' + panY + 'px) scale(' + scale + ')';
    $('markers-layer').style.setProperty('--inv', String(1 / scale));
    $('zoom-level').textContent = Math.round(scale * 100) + '%';
    vp.classList.toggle('zoomed', scale > 1.001);
    renderPins();
}

function resetZoom() { scale = 1; panX = 0; panY = 0; fitImageBox(); applyTransform(); }

/* Most of these are portrait phone photos. Left to fill the column width they
   run off the bottom of the screen, which in Test mode would put the pin and
   the answer box on different scrolls. Size the image box to whichever of
   width or height runs out first, and centre it. */
function fitImageBox() { sizeBox($('main-image'), $('image-viewport'), 48); }

function fitRunImageBox() { sizeBox($('run-image'), $('run-viewport'), 260); }

const VIEWPORT_BORDER = 4;   // 2px each side, and the box is border-box

function sizeBox(img, viewport, reserve) {
    if (!img.naturalWidth || !img.naturalHeight) return;
    const slot = viewport.parentElement;
    const aspect = img.naturalWidth / img.naturalHeight;
    const availW = slot.clientWidth || slot.getBoundingClientRect().width;
    const top = viewport.getBoundingClientRect().top;
    const availH = Math.max(260, window.innerHeight - top - reserve);
    const w = Math.max(200, Math.min(availW - VIEWPORT_BORDER, availH * aspect));
    viewport.style.width = (w + VIEWPORT_BORDER) + 'px';
}

function zoomAt(factor, clientX, clientY) {
    const vp = $('image-viewport');
    const rect = vp.getBoundingClientRect();
    const px = (clientX === undefined) ? rect.width / 2 : clientX - rect.left;
    const py = (clientY === undefined) ? rect.height / 2 : clientY - rect.top;
    const before = scale;
    scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor));
    if (scale === before) return;
    const cx = (px - panX) / before;
    const cy = (py - panY) / before;
    panX = px - cx * scale;
    panY = py - cy * scale;
    if (scale <= MIN_SCALE + 0.001) { scale = MIN_SCALE; panX = 0; panY = 0; }
    closeEditor();
    applyTransform();
}

/* Client coords -> 0..1 position on the image. Reading the container's own
   rect means zoom, pan and layout are already baked in. */
function clientToNorm(clientX, clientY) {
    const rect = $('image-container').getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = (clientX - rect.left) / rect.width;
    const y = (clientY - rect.top) / rect.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x: x, y: y };
}

/* Client coords -> px within the image box's own (unzoomed) coordinate space,
   which is what label positions and leader lines are expressed in. */
function clientToContainerPx(clientX, clientY) {
    const container = $('image-container');
    const rect = container.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
        x: (clientX - rect.left) / rect.width * container.offsetWidth,
        y: (clientY - rect.top) / rect.height * container.offsetHeight
    };
}

/* Dropped a label back roughly where it started? Forget the manual position
   so it goes back to tracking its pin. */
function settleLabel(pinId) {
    const pin = findPin(currentSlide, pinId);
    const here = labelPos[pinId], home = autoLabelPos[pinId];
    if (!pin || !here || !home) return;
    const dx = here.x - home.x, dy = here.y - home.y;
    if (Math.sqrt(dx * dx + dy * dy) <= 10) {
        delete pin.lx;
        delete pin.ly;
    }
}

/* ---- pin rendering ---- */

/* Offsets that must stay a constant size on screen have to be divided by the
   zoom, because they live inside the scaled container. */
function pxAtScale(px) { return (px / scale).toFixed(2) + 'px'; }

const SVG_NS = 'http://www.w3.org/2000/svg';

/* Where each label ended up this render, in container px. Used to anchor the
   inline editor and to decide whether a dropped label has come home. */
let labelPos = {};
let autoLabelPos = {};

let draggingPinId = null;
let draggingTagId = null;

function renderPins() {
    const layer = $('markers-layer');
    const lines = $('lines-layer');
    layer.textContent = '';
    while (lines.firstChild) lines.removeChild(lines.firstChild);

    const container = $('image-container');
    const W = container.offsetWidth, H = container.offsetHeight;
    const list = slidePins(currentSlide);
    const showTags = scale <= 1.6;
    const inv = 1 / scale;
    const gap = 14 * inv;          // breathing room between pin and label
    labelPos = {};
    autoLabelPos = {};

    list.forEach(function (pin) {
        const dot = document.createElement('div');
        dot.className = 'pin' +
            (pin.id === selectedPinId ? ' selected' : '') +
            (pin.id === draggingPinId ? ' dragging' : '');
        dot.style.left = (pin.x * 100) + '%';
        dot.style.top = (pin.y * 100) + '%';
        dot.dataset.pinId = pin.id;
        dot.title = pin.label || 'Unnamed pin';
        layer.appendChild(dot);

        if (pin.id === selectedPinId) {
            const del = document.createElement('div');
            del.className = 'pin-del';
            del.textContent = '×';
            del.title = 'Delete this pin';
            del.dataset.pinId = pin.id;
            del.style.left = 'calc(' + (pin.x * 100) + '% + ' + pxAtScale(18) + ')';
            del.style.top = 'calc(' + (pin.y * 100) + '% + ' + pxAtScale(18) + ')';
            // No click listener on purpose: closing the label editor re-renders
            // this layer, so a click listener here can be destroyed between
            // pointerdown and click and never fire. The pointer gesture below
            // carries the id instead.
            layer.appendChild(del);
        }

        if (!showTags || !W || !H) return;

        const named = String(pin.label || '').trim();
        const tag = document.createElement('div');
        tag.className = 'pin-tag' +
            (named ? '' : ' unnamed') +
            (pin.lx === undefined ? '' : ' placed') +
            (pin.id === draggingTagId ? ' dragging' : '');
        tag.textContent = named || 'name me';
        tag.dataset.pinId = pin.id;
        layer.appendChild(tag);

        // Measure first — the label's size decides where it can sit.
        const hw = tag.offsetWidth * inv / 2;
        const hh = tag.offsetHeight * inv / 2;
        const px = pin.x * W, py = pin.y * H;

        const auto = {
            x: Math.min(W - hw, Math.max(hw, px)),
            y: Math.min(H - hh, Math.max(hh, py - gap - hh))
        };
        autoLabelPos[pin.id] = auto;

        const centre = (pin.lx === undefined)
            ? auto
            : {
                x: Math.min(W - hw, Math.max(hw, pin.lx * W)),
                y: Math.min(H - hh, Math.max(hh, pin.ly * H))
            };
        labelPos[pin.id] = centre;

        tag.style.left = centre.x + 'px';
        tag.style.top = centre.y + 'px';

        const edge = rectEdgePoint(centre.x, centre.y, hw, hh, px, py);
        if (edge) {
            const ln = document.createElementNS(SVG_NS, 'line');
            ln.setAttribute('class', 'leader' + (named ? '' : ' unnamed'));
            ln.setAttribute('x1', edge.x);
            ln.setAttribute('y1', edge.y);
            ln.setAttribute('x2', px);
            ln.setAttribute('y2', py);
            lines.appendChild(ln);
        }
    });

    renderPinList();
}

function renderPinList() {
    const box = $('pin-list');
    const list = slidePins(currentSlide);
    box.textContent = '';
    $('pin-count').textContent = String(list.length);
    $('pin-empty').hidden = list.length > 0;

    list.forEach(function (pin, i) {
        const row = document.createElement('div');
        row.className = 'pin-row' + (pin.id === selectedPinId ? ' selected' : '');

        const num = document.createElement('span');
        num.className = 'num';
        num.textContent = String(i + 1);

        const name = document.createElement('span');
        const named = String(pin.label || '').trim();
        name.className = 'name' + (named ? '' : ' unnamed');
        name.textContent = named || 'unnamed — tap to name';

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'row-del';
        del.textContent = '×';
        del.title = 'Delete';
        del.addEventListener('click', function (e) {
            e.stopPropagation();
            deletePin(pin.id);
        });

        row.appendChild(num);
        row.appendChild(name);
        row.appendChild(del);
        row.addEventListener('click', function () {
            selectedPinId = pin.id;
            renderPins();
            openEditor(pin.id);
        });
        box.appendChild(row);
    });
}

function findPin(slideId, pinId) {
    return (pinsBySlide[slideId] || []).filter(function (p) { return p.id === pinId; })[0] || null;
}

function addPin(x, y) {
    const pin = { id: 'p' + (nextPinSeq++), x: x, y: y, label: '' };
    slidePins(currentSlide).push(pin);
    selectedPinId = pin.id;
    savePins();
    renderTabs();
    renderPins();
    openEditor(pin.id);
}

function deletePin(pinId) {
    const list = slidePins(currentSlide);
    const idx = list.findIndex(function (p) { return p.id === pinId; });
    if (idx < 0) return;
    const name = list[idx].label || 'pin';
    list.splice(idx, 1);
    if (selectedPinId === pinId) selectedPinId = null;
    closeEditor();
    savePins();
    renderTabs();
    renderPins();
    toast('Deleted ' + name);
}

/* ---- inline label editor ----
   A real <input> parked over the pin. No prompt()/confirm() anywhere: modal
   browser dialogs freeze the page and are miserable on a tablet. */

let editorEl = null;

function closeEditor(commit) {
    if (!editorEl) return;
    const el = editorEl;
    const pinId = el.dataset.pinId;
    editorEl = null;
    if (commit) {
        const pin = findPin(currentSlide, pinId);
        if (pin) {
            pin.label = el.value.trim();
            savePins();
        }
    }
    if (el.parentNode) el.parentNode.removeChild(el);
    renderPins();
}

function openEditor(pinId) {
    closeEditor(true);
    const pin = findPin(currentSlide, pinId);
    if (!pin) return;
    selectedPinId = pinId;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'pin-editor';
    input.value = pin.label || '';
    input.placeholder = 'what is it?';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.dataset.pinId = pinId;
    // Anchor the editor on the label, wherever the label has been dragged to.
    const anchor = labelPos[pinId];
    if (anchor) {
        input.style.left = anchor.x + 'px';
        input.style.top = anchor.y + 'px';
        input.style.transform = 'translate(-50%, -50%) scale(' + (1 / scale) + ')';
    } else {
        input.style.left = (pin.x * 100) + '%';
        input.style.top = 'calc(' + (pin.y * 100) + '% - ' + pxAtScale(20) + ')';
        input.style.transform = 'translate(-50%, -100%) scale(' + (1 / scale) + ')';
    }

    input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); closeEditor(true); }
        else if (e.key === 'Escape') { e.preventDefault(); closeEditor(false); }
    });
    input.addEventListener('blur', function () { closeEditor(true); });
    input.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    input.addEventListener('click', function (e) { e.stopPropagation(); });

    $('markers-layer').appendChild(input);
    editorEl = input;
    input.focus();
    input.select();
}

/* ---- pointer handling: tap to place, drag a pin, drag to pan ---- */

let gesture = null;

function onViewportPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    if (editorEl && e.target === editorEl) return;
    // The zoom buttons sit inside the viewport; without this, tapping one also
    // drops a pin on the image underneath it.
    if (e.target.closest && e.target.closest('.zoom-controls')) { gesture = null; return; }

    const vp = $('image-viewport');
    const cls = e.target.classList;
    const pinEl = (cls && cls.contains('pin')) ? e.target : null;
    const tagEl = (cls && cls.contains('pin-tag')) ? e.target : null;
    const delEl = (cls && cls.contains('pin-del')) ? e.target : null;

    // Read the ids before anything re-renders; datasets survive detachment.
    const delId = delEl ? delEl.dataset.pinId : null;
    const pinId = pinEl ? pinEl.dataset.pinId : null;
    const tagId = tagEl ? tagEl.dataset.pinId : null;

    // Deleting discards whatever is half-typed; everything else keeps it.
    if (editorEl) closeEditor(!delId);

    gesture = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        moved: false,
        pinId: pinId,
        tagId: tagId,
        delId: delId,
        grabDX: 0,
        grabDY: 0
    };

    if (pinEl) {
        draggingPinId = gesture.pinId;
        selectedPinId = gesture.pinId;
    }

    if (tagEl) {
        // Remember where in the label the grab happened, so it doesn't jump
        // its own centre under the finger on the first move.
        const centre = labelPos[gesture.tagId];
        const p = clientToContainerPx(e.clientX, e.clientY);
        if (centre && p) {
            gesture.grabDX = centre.x - p.x;
            gesture.grabDY = centre.y - p.y;
        }
        draggingTagId = gesture.tagId;
        selectedPinId = gesture.tagId;
        renderPins();
    }

    try { vp.setPointerCapture(e.pointerId); } catch (err) { /* not fatal */ }
}

function onViewportPointerMove(e) {
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    const dx = e.clientX - gesture.startX;
    const dy = e.clientY - gesture.startY;
    if (!gesture.moved && Math.abs(dx) + Math.abs(dy) > 5) gesture.moved = true;
    if (!gesture.moved) return;

    if (gesture.pinId) {
        const pos = clientToNorm(e.clientX, e.clientY);
        if (pos) {
            const pin = findPin(currentSlide, gesture.pinId);
            if (pin) { pin.x = pos.x; pin.y = pos.y; renderPins(); }
        }
    } else if (gesture.tagId) {
        const p = clientToContainerPx(e.clientX, e.clientY);
        const container = $('image-container');
        const W = container.offsetWidth, H = container.offsetHeight;
        const pin = findPin(currentSlide, gesture.tagId);
        if (p && pin && W && H) {
            pin.lx = clamp01((p.x + gesture.grabDX) / W);
            pin.ly = clamp01((p.y + gesture.grabDY) / H);
            renderPins();
        }
    } else if (!gesture.delId && scale > 1.001) {
        panX += e.clientX - gesture.lastX;
        panY += e.clientY - gesture.lastY;
        $('image-viewport').classList.add('panning');
        applyTransform();
    }
    gesture.lastX = e.clientX;
    gesture.lastY = e.clientY;
}

function onViewportPointerUp(e) {
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    const g = gesture;
    gesture = null;
    draggingPinId = null;
    draggingTagId = null;
    $('image-viewport').classList.remove('panning');
    try { $('image-viewport').releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }

    if (g.delId) {
        // Forgiving on a wobbly pen or fingertip, but a deliberate drag away
        // from the button is treated as a change of mind.
        const slip = Math.abs(e.clientX - g.startX) + Math.abs(e.clientY - g.startY);
        if (slip < 24) deletePin(g.delId);     // never falls through to placing one
        return;
    }

    if (g.pinId) {
        if (g.moved) { savePins(); renderPins(); }
        else { openEditor(g.pinId); }
        return;
    }

    if (g.tagId) {
        if (g.moved) { settleLabel(g.tagId); savePins(); renderPins(); }
        else { renderPins(); openEditor(g.tagId); }
        return;
    }

    if (g.moved) return;                       // that was a pan, not a tap

    const pos = clientToNorm(e.clientX, e.clientY);
    if (pos) addPin(pos.x, pos.y);
    else { selectedPinId = null; renderPins(); }
}

/* ---- build actions ---- */

function clearSlide() {
    const n = slidePins(currentSlide).length;
    if (!n) { toast('Nothing to clear on this slide'); return; }
    pinsBySlide[currentSlide] = [];
    selectedPinId = null;
    closeEditor();
    savePins();
    renderTabs();
    renderPins();
    toast('Cleared ' + n + ' pin' + (n === 1 ? '' : 's') + ' from this slide');
}

function resetEverything() {
    const btn = $('btn-reset-all');
    if (btn.dataset.armed !== '1') {
        btn.dataset.armed = '1';
        btn.textContent = 'Really wipe every pin? Tap again';
        setTimeout(function () {
            btn.dataset.armed = '0';
            btn.textContent = 'Reset everything';
        }, 4000);
        return;
    }
    btn.dataset.armed = '0';
    btn.textContent = 'Reset everything';
    try {
        localStorage.removeItem(K_PINS);
        localStorage.removeItem(K_TITLES);
        localStorage.removeItem(K_SETTINGS);
    } catch (e) { /* ignore */ }
    pinsBySlide = sanitizePins(PRESET_PINS);
    titleOverrides = Object.assign({}, PRESET_TITLES);
    selectedPinId = null;
    closeEditor();
    selectSlide(SLIDE_ORDER[0]);
    toast('Reset — back to the built-in pin set', 'success');
}

function exportPinSet() {
    const payload = {
        app: 'bio40b-practical-2-pins',
        version: 1,
        exported: new Date().toISOString(),
        titles: titleOverrides,
        pins: pinsBySlide
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = 'bio40b-practical2-pins-' + stamp + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('Exported ' + countAllPins() + ' pins', 'success');
}

function countAllPins() {
    return Object.keys(pinsBySlide).reduce(function (n, s) { return n + pinsBySlide[s].length; }, 0);
}

function importPinSet(evt) {
    const file = evt.target.files && evt.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
        let data;
        try { data = JSON.parse(reader.result); }
        catch (e) { toast('That file is not valid JSON', 'error'); return; }
        if (!data || typeof data !== 'object' || !data.pins) {
            toast('That does not look like a pin set export', 'error');
            return;
        }
        const cleaned = sanitizePins(data.pins);
        const n = Object.keys(cleaned).reduce(function (t, s) { return t + cleaned[s].length; }, 0);
        if (!n) { toast('No usable pins in that file', 'error'); return; }
        pinsBySlide = cleaned;
        titleOverrides = (data.titles && typeof data.titles === 'object') ? data.titles : {};
        selectedPinId = null;
        savePins();
        selectSlide(currentSlide);
        toast('Imported ' + n + ' pins', 'success');
    };
    reader.onerror = function () { toast('Could not read that file', 'error'); };
    reader.readAsText(file);
    evt.target.value = '';
}

/* ══════════════════════════════════════════════════════════════════
   4. TEST MODE
   ══════════════════════════════════════════════════════════════════ */

let run = null;

function slidesWithPins() {
    return SLIDE_ORDER.filter(function (s) { return namedPinCount(s) > 0; });
}

function selectedSlides() {
    const available = slidesWithPins();
    if (!settings.slides) return available;
    const chosen = available.filter(function (s) { return settings.slides[s] !== false; });
    return chosen;
}

function renderSetup() {
    const available = slidesWithPins();
    const box = $('setup-slide-list');
    box.textContent = '';
    $('setup-empty').hidden = available.length > 0;

    available.forEach(function (slideId) {
        const on = !settings.slides || settings.slides[slideId] !== false;
        const row = document.createElement('label');
        row.className = 'slide-check' + (on ? '' : ' off');

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = on;
        cb.addEventListener('change', function () {
            if (!settings.slides) settings.slides = {};
            settings.slides[slideId] = cb.checked;
            saveSettings();
            renderSetup();
        });

        const name = document.createElement('span');
        name.className = 'cname';
        name.textContent = slideTitle(slideId);

        const count = document.createElement('span');
        const n = namedPinCount(slideId);
        count.className = 'cpins';
        count.textContent = n + ' pin' + (n === 1 ? '' : 's');

        row.appendChild(cb);
        row.appendChild(name);
        row.appendChild(count);
        box.appendChild(row);
    });

    $('opt-timed').checked = settings.timed;
    $('opt-seconds').value = settings.seconds;
    $('opt-shuffle').checked = settings.shuffle;
    $('opt-show-others').checked = settings.showOthers;
    $('opt-strict').checked = settings.strict;
    $('timer-row').hidden = !settings.timed;
    $('timed-desc').textContent = formatClock(settings.seconds) + ' per slide';

    const chosen = selectedSlides();
    const total = chosen.reduce(function (n, s) { return n + namedPinCount(s); }, 0);
    $('setup-tally').textContent = total
        ? total + ' question' + (total === 1 ? '' : 's') + ' across ' + chosen.length + ' slide' + (chosen.length === 1 ? '' : 's')
        : 'Pick at least one slide';
    $('btn-start').disabled = total === 0;
}

function startTest(only) {
    const blocks = buildQueue(pinsBySlide, selectedSlides(), { shuffle: settings.shuffle }, only);
    if (!countQuestions(blocks)) { toast('Nothing to test yet', 'error'); return; }
    run = {
        blocks: blocks,
        bi: 0,
        qi: 0,
        total: countQuestions(blocks),
        done: 0,
        results: [],
        deadline: 0,
        ticker: null,
        awaitingNext: false,
        labels: allLabels()
    };
    showView('run');
    $('run-viewport').classList.toggle('show-others', settings.showOthers);
    enterBlock();
}

function currentBlock() { return run.blocks[run.bi]; }

function enterBlock() {
    const block = currentBlock();
    if (!block) { finishTest(); return; }
    run.qi = 0;
    $('run-image').src = SLIDE_DATA[block.slideId].src;
    $('run-image').alt = slideTitle(block.slideId);
    $('run-slide-name').textContent = slideTitle(block.slideId);
    fitRunImageBox();          // again on 'load' — this covers the cached case
    startBlockTimer();
    showQuestion();
}

function startBlockTimer() {
    stopTicker();
    const track = $('timer-track'), clock = $('run-clock');
    if (!settings.timed) {
        track.hidden = true;
        clock.hidden = true;
        return;
    }
    track.hidden = false;
    clock.hidden = false;
    run.deadline = Date.now() + settings.seconds * 1000;
    tickTimer();
    run.ticker = setInterval(tickTimer, 200);
}

function stopTicker() {
    if (run && run.ticker) { clearInterval(run.ticker); run.ticker = null; }
}

function tickTimer() {
    if (!run || !settings.timed) return;
    const left = (run.deadline - Date.now()) / 1000;
    const frac = Math.max(0, Math.min(1, left / settings.seconds));
    const low = left <= 15;
    $('run-clock').textContent = formatClock(left);
    $('run-clock').classList.toggle('low', low);
    $('timer-fill').style.transform = 'scaleX(' + frac + ')';
    $('timer-fill').classList.toggle('low', low);
    if (left <= 0) expireBlock();
}

function expireBlock() {
    stopTicker();
    const block = currentBlock();
    if (!block) return;
    for (let i = run.qi; i < block.pinIds.length; i++) {
        const pin = findPin(block.slideId, block.pinIds[i]);
        if (!pin) continue;
        run.results.push({
            slideId: block.slideId,
            pinId: pin.id,
            label: pin.label,
            given: '',
            verdict: 'timeout'
        });
        run.done++;
    }
    toast("Time's up on " + slideTitle(block.slideId), 'error');
    run.bi++;
    run.awaitingNext = false;
    enterBlock();
}

function showQuestion() {
    const block = currentBlock();
    if (!block) { finishTest(); return; }
    if (run.qi >= block.pinIds.length) {
        stopTicker();
        run.bi++;
        enterBlock();
        return;
    }

    run.awaitingNext = false;
    $('run-progress').textContent = 'Q' + (run.done + 1) + ' / ' + run.total;
    $('feedback').hidden = true;
    $('feedback').textContent = '';
    const input = $('answer-input');
    input.value = '';
    input.disabled = false;
    $('btn-answer').textContent = 'Submit';
    $('btn-answer').disabled = false;
    $('btn-skip').hidden = false;
    renderRunPins();
    input.focus();
}

function renderRunPins() {
    const block = currentBlock();
    const layer = $('run-markers');
    layer.textContent = '';
    if (!block) return;

    const activeId = block.pinIds[run.qi];
    const answered = {};
    run.results.forEach(function (r) {
        if (r.slideId === block.slideId) answered[r.pinId] = r.verdict;
    });

    (pinsBySlide[block.slideId] || []).forEach(function (pin) {
        const isActive = pin.id === activeId;
        const verdict = answered[pin.id];
        if (!isActive && !verdict && !settings.showOthers) return;

        const dot = document.createElement('div');
        let cls = 'pin ';
        if (isActive) cls += 'quiz-active';
        else if (verdict === 'right' || verdict === 'close') cls += 'quiz-correct';
        else if (verdict) cls += 'quiz-wrong';
        else cls += 'quiz-dim';
        dot.className = cls;
        dot.style.left = (pin.x * 100) + '%';
        dot.style.top = (pin.y * 100) + '%';
        layer.appendChild(dot);
    });
}

function submitAnswer(skipped) {
    if (!run || run.awaitingNext) { advance(); return; }
    const block = currentBlock();
    if (!block) return;
    const pin = findPin(block.slideId, block.pinIds[run.qi]);
    if (!pin) { run.qi++; showQuestion(); return; }

    const given = skipped ? '' : $('answer-input').value;
    if (!skipped && !String(given).trim()) {
        $('answer-input').focus();
        return;
    }

    const others = run.labels.filter(function (l) { return l !== pin.label; });
    const graded = skipped
        ? { verdict: 'wrong' }
        : gradeAnswer(given, pin.label, others, settings.strict);

    run.results.push({
        slideId: block.slideId,
        pinId: pin.id,
        label: pin.label,
        given: skipped ? '(skipped)' : given,
        verdict: skipped ? 'skipped' : graded.verdict
    });
    run.done++;

    showFeedback(graded.verdict, pin.label, skipped);
    renderRunPins();
}

function showFeedback(verdict, label, skipped) {
    const fb = $('feedback');
    fb.textContent = '';
    fb.hidden = false;
    run.awaitingNext = true;

    const headline = document.createElement('span');
    if (verdict === 'right') {
        fb.className = 'feedback right';
        headline.textContent = 'Correct.';
    } else if (verdict === 'close') {
        fb.className = 'feedback close';
        headline.textContent = 'Close enough — watch the spelling.';
    } else {
        fb.className = 'feedback wrong';
        headline.textContent = skipped ? 'Skipped.' : 'Not quite.';
    }
    fb.appendChild(headline);

    if (verdict !== 'right') {
        const ans = document.createElement('span');
        ans.className = 'ans';
        ans.textContent = label;
        fb.appendChild(ans);
    }

    const nudge = document.createElement('span');
    nudge.className = 'nudge';
    nudge.textContent = 'Enter for the next one';
    fb.appendChild(nudge);

    $('answer-input').disabled = true;
    $('btn-answer').textContent = 'Next →';
    $('btn-skip').hidden = true;
    $('btn-answer').focus();

    if (verdict === 'right') {
        clearTimeout(showFeedback._t);
        showFeedback._t = setTimeout(function () {
            if (run && run.awaitingNext) advance();
        }, 1100);
    }
}

function advance() {
    clearTimeout(showFeedback._t);
    if (!run) return;
    run.awaitingNext = false;
    run.qi++;
    showQuestion();
}

function finishTest() {
    stopTicker();
    renderResults();
    showView('results');
}

function quitTest() {
    stopTicker();
    if (run && run.results.length) { renderResults(); showView('results'); }
    else { run = null; showView('build'); }
}

function renderResults() {
    const results = run ? run.results : [];
    const good = results.filter(function (r) { return r.verdict === 'right' || r.verdict === 'close'; }).length;
    const total = results.length;
    const pct = total ? Math.round((good / total) * 100) : 0;

    const scoreEl = $('result-score');
    scoreEl.textContent = pct + '%';
    scoreEl.className = 'score ' + (pct === 100 ? 'perfect' : pct >= 70 ? 'good' : 'poor');

    const typos = results.filter(function (r) { return r.verdict === 'close'; }).length;
    const timeouts = results.filter(function (r) { return r.verdict === 'timeout'; }).length;
    let detail = good + ' of ' + total + ' correct';
    if (typos) detail += ' · ' + typos + ' accepted with a spelling slip';
    if (timeouts) detail += ' · ' + timeouts + ' ran out of time';
    $('result-detail').textContent = detail;

    const box = $('result-breakdown');
    box.textContent = '';

    const bySlide = {};
    const order = [];
    results.forEach(function (r) {
        if (!bySlide[r.slideId]) { bySlide[r.slideId] = []; order.push(r.slideId); }
        bySlide[r.slideId].push(r);
    });

    order.forEach(function (slideId) {
        const rows = bySlide[slideId];
        const okCount = rows.filter(function (r) { return r.verdict === 'right' || r.verdict === 'close'; }).length;

        const wrap = document.createElement('div');
        wrap.className = 'slide-result';

        const head = document.createElement('div');
        head.className = 'slide-result-head';
        const nm = document.createElement('span');
        nm.textContent = slideTitle(slideId);
        const frac = document.createElement('span');
        frac.className = 'frac ' + (okCount === rows.length ? 'all' : okCount === 0 ? 'none' : 'some');
        frac.textContent = okCount + ' / ' + rows.length;
        head.appendChild(nm);
        head.appendChild(frac);
        wrap.appendChild(head);

        rows.forEach(function (r) {
            const ok = r.verdict === 'right' || r.verdict === 'close';
            const row = document.createElement('div');
            row.className = 'q-row ' + (ok ? 'ok' : 'no');

            const mark = document.createElement('span');
            mark.className = 'mark';
            mark.textContent = ok ? '✓' : '✗';

            const body = document.createElement('span');
            body.className = 'body';
            const correct = document.createElement('span');
            correct.className = 'correct';
            correct.textContent = r.label;
            body.appendChild(correct);

            const given = document.createElement('span');
            given.className = 'given' + (r.verdict === 'close' ? ' typo' : '');
            if (r.verdict === 'timeout') given.textContent = '  — ran out of time';
            else if (r.verdict === 'close') given.textContent = '  — you wrote "' + r.given + '"';
            else if (!ok) given.textContent = '  — you wrote "' + r.given + '"';
            body.appendChild(given);

            row.appendChild(mark);
            row.appendChild(body);
            wrap.appendChild(row);
        });

        box.appendChild(wrap);
    });

    const missed = results.filter(function (r) { return r.verdict !== 'right' && r.verdict !== 'close'; });
    $('btn-retry-missed').disabled = missed.length === 0;
    $('btn-retry-missed').textContent = missed.length
        ? 'Retry the ' + missed.length + ' I missed'
        : 'Nothing missed';
}

function retryMissed() {
    if (!run) return;
    const only = new Set();
    run.results.forEach(function (r) {
        if (r.verdict !== 'right' && r.verdict !== 'close') only.add(r.slideId + '::' + r.pinId);
    });
    if (!only.size) return;
    startTest(only);
}

/* ══════════════════════════════════════════════════════════════════
   5. BOOT
   ══════════════════════════════════════════════════════════════════ */

function wire() {
    $('btn-mode-build').addEventListener('click', function () {
        stopTicker();
        run = null;
        showView('build');
    });
    $('btn-mode-test').addEventListener('click', function () {
        closeEditor(true);
        stopTicker();
        renderSetup();
        showView('setup');
    });
    $('btn-goto-test').addEventListener('click', function () {
        closeEditor(true);
        renderSetup();
        showView('setup');
    });

    // Build
    const vp = $('image-viewport');
    vp.addEventListener('pointerdown', onViewportPointerDown);
    vp.addEventListener('pointermove', onViewportPointerMove);
    vp.addEventListener('pointerup', onViewportPointerUp);
    vp.addEventListener('pointercancel', function (e) {
        if (gesture && e.pointerId === gesture.pointerId) {
            const wasDragging = gesture.pinId || gesture.tagId;
            gesture = null;
            draggingPinId = null;
            draggingTagId = null;
            vp.classList.remove('panning');
            if (wasDragging) { savePins(); renderPins(); }
        }
    });
    vp.addEventListener('wheel', function (e) {
        e.preventDefault();
        zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY);
    }, { passive: false });

    $('btn-zoom-in').addEventListener('click', function () { zoomAt(1.3); });
    $('btn-zoom-out').addEventListener('click', function () { zoomAt(1 / 1.3); });
    $('btn-zoom-fit').addEventListener('click', resetZoom);

    $('main-image').addEventListener('load', function () { fitImageBox(); applyTransform(); });
    $('run-image').addEventListener('load', function () { fitRunImageBox(); renderRunPins(); });
    window.addEventListener('resize', function () {
        closeEditor(true);
        fitImageBox();
        applyTransform();
        if (run) { fitRunImageBox(); renderRunPins(); }
    });

    $('slide-title-input').addEventListener('change', function () {
        const v = $('slide-title-input').value.trim();
        if (v && v !== SLIDE_DATA[currentSlide].title) titleOverrides[currentSlide] = v;
        else delete titleOverrides[currentSlide];
        savePins();
        renderTabs();
    });

    $('btn-clear-slide').addEventListener('click', clearSlide);
    $('btn-reset-all').addEventListener('click', resetEverything);
    $('btn-export').addEventListener('click', exportPinSet);
    $('btn-import-click').addEventListener('click', function () { $('import-file').click(); });
    $('import-file').addEventListener('change', importPinSet);

    // Setup
    $('btn-select-all').addEventListener('click', function () {
        settings.slides = null; saveSettings(); renderSetup();
    });
    $('btn-select-none').addEventListener('click', function () {
        settings.slides = {};
        slidesWithPins().forEach(function (s) { settings.slides[s] = false; });
        saveSettings(); renderSetup();
    });
    $('opt-timed').addEventListener('change', function () {
        settings.timed = $('opt-timed').checked; saveSettings(); renderSetup();
    });
    $('opt-seconds').addEventListener('change', function () {
        const v = parseInt($('opt-seconds').value, 10);
        settings.seconds = (isFinite(v) && v >= 15 && v <= 900) ? v : 120;
        saveSettings(); renderSetup();
    });
    $('opt-shuffle').addEventListener('change', function () {
        settings.shuffle = $('opt-shuffle').checked; saveSettings();
    });
    $('opt-show-others').addEventListener('change', function () {
        settings.showOthers = $('opt-show-others').checked; saveSettings();
    });
    $('opt-strict').addEventListener('change', function () {
        settings.strict = $('opt-strict').checked; saveSettings();
    });
    $('btn-start').addEventListener('click', function () { startTest(null); });

    // Runner
    $('answer-form').addEventListener('submit', function (e) {
        e.preventDefault();
        if (run && run.awaitingNext) advance();
        else submitAnswer(false);
    });
    $('btn-skip').addEventListener('click', function () { submitAnswer(true); });
    $('btn-quit').addEventListener('click', quitTest);

    // Results
    $('btn-retry-missed').addEventListener('click', retryMissed);
    $('btn-retry-all').addEventListener('click', function () { startTest(null); });
    $('btn-back-build').addEventListener('click', function () {
        run = null;
        showView('build');
    });

    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && editorEl) closeEditor(false);
    });
}

function boot() {
    loadState();
    wire();
    selectSlide(SLIDE_ORDER[0]);
    showView('build');
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
} else {
    boot();
}

})(typeof globalThis !== 'undefined' ? globalThis : this);
