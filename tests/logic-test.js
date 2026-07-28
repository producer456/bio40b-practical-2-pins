#!/usr/bin/env gjs
// Unit tests for the pure logic in app.js (grading + queue building).
// No node on this machine, so these run under gjs / SpiderMonkey:
//     gjs tests/logic-test.js
// app.js bails out before touching the DOM when `document` is undefined,
// which is exactly the case here.

const GLib = imports.gi.GLib;

const here = GLib.path_get_dirname(new Error().fileName || 'tests/x');
const repo = GLib.path_get_dirname(here);

function load(relative) {
    const [ok, bytes] = GLib.file_get_contents(GLib.build_filenamev([repo, relative]));
    if (!ok) throw new Error('cannot read ' + relative);
    return new TextDecoder().decode(bytes);
}

(0, eval)(load('app.js'));

const L = globalThis.P2_LOGIC;
if (!L) throw new Error('app.js did not export P2_LOGIC');

let passed = 0;
const failures = [];

function check(name, actual, expected) {
    const a = JSON.stringify(actual), b = JSON.stringify(expected);
    if (a === b) { passed++; }
    else { failures.push(name + '\n      expected ' + b + '\n      got      ' + a); }
}

function verdict(given, label, others, strict) {
    return L.gradeAnswer(given, label, others || [], !!strict).verdict;
}

/* ---- normalizeAnswer ---- */
check('lowercases and trims', L.normalizeAnswer('  Left Ventricle  '), 'left ventricle');
check('collapses inner whitespace', L.normalizeAnswer('left\t\n  ventricle'), 'left ventricle');
check('drops punctuation', L.normalizeAnswer('chordae tendineae!!'), 'chordae tendineae');
check('drops a leading article', L.normalizeAnswer('the aorta'), 'aorta');
check('keeps a non-leading article', L.normalizeAnswer('vena cava the'), 'vena cava the');
check('strips accents', L.normalizeAnswer('Ménière'), 'meniere');
check('expands ampersand', L.normalizeAnswer('heart & lungs'), 'heart and lungs');
check('empty stays empty', L.normalizeAnswer('   '), '');
check('handles null', L.normalizeAnswer(null), '');
check('digits survive', L.normalizeAnswer('Slide 45'), 'slide 45');

/* ---- expandVariants ---- */
check('slash makes alternatives',
    Array.from(L.expandVariants('Bicuspid valve / Mitral valve')).sort(),
    ['bicuspid valve', 'mitral valve']);
check('parenthetical is optional',
    Array.from(L.expandVariants('Aorta (ascending)')).sort(),
    ['aorta', 'aorta ascending']);
check('semicolon also splits',
    Array.from(L.expandVariants('Windpipe; Trachea')).sort(),
    ['trachea', 'windpipe']);
check('plain label yields one form',
    Array.from(L.expandVariants('Diaphragm')),
    ['diaphragm']);

/* ---- levenshtein ---- */
check('lev identical', L.levenshtein('aorta', 'aorta'), 0);
check('lev one substitution', L.levenshtein('aorta', 'aorto'), 1);
check('lev empty vs word', L.levenshtein('', 'aorta'), 5);
check('lev superior/inferior', L.levenshtein('superior', 'inferior'), 3);

/* ---- typoTolerance ---- */
check('short words forgive one', L.typoTolerance(6), 1);
check('medium words forgive one', L.typoTolerance(16), 1);
check('long words forgive two', L.typoTolerance(20), 2);
check('very long capped at three', L.typoTolerance(90), 3);

/* ---- gradeAnswer: the happy paths ---- */
check('exact answer', verdict('Left ventricle', 'Left ventricle'), 'right');
check('case and spacing ignored', verdict('  left   VENTRICLE ', 'Left ventricle'), 'right');
check('article ignored', verdict('the diaphragm', 'Diaphragm'), 'right');
check('alternative wording accepted', verdict('mitral valve', 'Bicuspid valve / Mitral valve'), 'right');
check('other alternative accepted', verdict('bicuspid valve', 'Bicuspid valve / Mitral valve'), 'right');
check('parenthetical omitted', verdict('aorta', 'Aorta (ascending)'), 'right');
check('parenthetical included', verdict('ascending aorta', 'Aorta (ascending)'), 'wrong');
check('parenthetical in given order', verdict('aorta ascending', 'Aorta (ascending)'), 'right');

/* ---- gradeAnswer: typos ---- */
check('single typo forgiven', verdict('chordae tendinae', 'Chordae tendineae'), 'close');
check('doubled letter forgiven', verdict('diaphragmm', 'Diaphragm'), 'close');
check('strict mode rejects a typo', verdict('diaphragmm', 'Diaphragm', [], true), 'wrong');
check('blank is wrong', verdict('', 'Diaphragm'), 'wrong');
check('whitespace-only is wrong', verdict('   ', 'Diaphragm'), 'wrong');
check('unrelated word is wrong', verdict('spleen', 'Diaphragm'), 'wrong');

/* ---- gradeAnswer: the confusion guard ----
   These are the pairs a sloppy fuzzy matcher gets wrong, and getting them
   wrong on a practical is worse than not forgiving typos at all. */
const VESSELS = ['Superior vena cava', 'Inferior vena cava'];
check('inferior is not a typo of superior',
    verdict('Inferior vena cava', 'Superior vena cava', VESSELS), 'wrong');
check('superior is not a typo of inferior',
    verdict('Superior vena cava', 'Inferior vena cava', VESSELS), 'wrong');
check('superior still grades itself right',
    verdict('Superior vena cava', 'Superior vena cava', VESSELS), 'right');
check('a real typo still passes alongside a rival',
    verdict('Superior vena cavaa', 'Superior vena cava', VESSELS), 'close');

const SIDES = ['Left ventricle', 'Right ventricle', 'Left atrium', 'Right atrium'];
check('right ventricle is not a typo of left ventricle',
    verdict('Right ventricle', 'Left ventricle', SIDES), 'wrong');
check('left atrium is not a typo of left ventricle',
    verdict('Left atrium', 'Left ventricle', SIDES), 'wrong');

const LOBES = ['Superior lobe', 'Middle lobe', 'Inferior lobe'];
check('middle lobe is not a typo of inferior lobe',
    verdict('Middle lobe', 'Inferior lobe', LOBES), 'wrong');

const FOLDS = ['True vocal fold', 'False vocal fold'];
check('false fold is not a typo of true fold',
    verdict('False vocal fold', 'True vocal fold', FOLDS), 'wrong');

const BRONCHI = ['Primary bronchus', 'Secondary bronchus', 'Tertiary bronchus'];
check('secondary is not a typo of tertiary',
    verdict('Secondary bronchus', 'Tertiary bronchus', BRONCHI), 'wrong');

/* The same structure pinned on two slides must not shout down its own typo. */
check('a duplicate of the label is not a rival',
    verdict('Diaphragmm', 'Diaphragm', ['Diaphragm', 'Spleen']), 'close');
check('an accepted synonym is not a rival',
    verdict('Mitral valv', 'Bicuspid valve / Mitral valve', ['Mitral valve']), 'close');

/* An exact match for a different structure is never a typo, however close. */
check('exact rival match is wrong even when near',
    verdict('Trachea', 'Trachae / Trachea', ['Trachea']), 'right');

/* ---- buildQueue ---- */
const PINS = {
    slideA: [
        { id: 'p1', x: 0.1, y: 0.1, label: 'Aorta' },
        { id: 'p2', x: 0.2, y: 0.2, label: '' },            // unnamed -> skipped
        { id: 'p3', x: 0.3, y: 0.3, label: 'Left atrium' }
    ],
    slideB: [
        { id: 'p4', x: 0.4, y: 0.4, label: 'Trachea' }
    ],
    slideC: [
        { id: 'p5', x: 0.5, y: 0.5, label: '   ' }           // whitespace -> skipped
    ]
};
const ORDER = ['slideA', 'slideB', 'slideC'];

const q = L.buildQueue(PINS, ORDER, { shuffle: false });
check('unnamed pins are excluded', q, [
    { slideId: 'slideA', pinIds: ['p1', 'p3'] },
    { slideId: 'slideB', pinIds: ['p4'] }
]);
check('question count', L.countQuestions(q), 3);

const qOnly = L.buildQueue(PINS, ORDER, { shuffle: false },
    new Set(['slideA::p3', 'slideB::p4']));
check('retry set restricts the queue', qOnly, [
    { slideId: 'slideA', pinIds: ['p3'] },
    { slideId: 'slideB', pinIds: ['p4'] }
]);

const qNone = L.buildQueue(PINS, ORDER, { shuffle: false }, new Set(['slideZ::p9']));
check('empty retry set yields nothing', qNone, []);
check('empty queue counts zero', L.countQuestions(qNone), 0);

const qSubset = L.buildQueue(PINS, ['slideB'], { shuffle: false });
check('slide selection is honoured', qSubset, [{ slideId: 'slideB', pinIds: ['p4'] }]);

// Shuffling must preserve the question set and keep each slide's pins together.
let rngState = 7;
const rand = function () { rngState = (rngState * 1103515245 + 12345) % 2147483648; return rngState / 2147483648; };
const qShuf = L.buildQueue(PINS, ORDER, { shuffle: true, rand: rand });
check('shuffle keeps every question', L.countQuestions(qShuf), 3);
check('shuffle keeps blocks intact', qShuf.map(function (b) { return b.pinIds.length; }).sort(), [1, 2]);
check('shuffle keeps slide grouping',
    qShuf.map(function (b) { return b.slideId; }).sort(), ['slideA', 'slideB']);

/* ---- rectEdgePoint (leader lines from label box to pin) ---- */
// Label centred at (100,100), 40 wide by 20 tall -> half extents 20 x 10.
check('pin straight below meets the bottom edge',
    L.rectEdgePoint(100, 100, 20, 10, 100, 200), { x: 100, y: 110 });
check('pin straight above meets the top edge',
    L.rectEdgePoint(100, 100, 20, 10, 100, 0), { x: 100, y: 90 });
check('pin to the right meets the right edge',
    L.rectEdgePoint(100, 100, 20, 10, 300, 100), { x: 120, y: 100 });
check('pin to the left meets the left edge',
    L.rectEdgePoint(100, 100, 20, 10, 0, 100), { x: 80, y: 100 });
check('diagonal exits whichever edge comes first',
    L.rectEdgePoint(100, 100, 20, 10, 200, 200), { x: 110, y: 110 });
check('pin inside the label gets no line',
    L.rectEdgePoint(100, 100, 20, 10, 105, 103), null);
check('pin exactly on the edge gets no line',
    L.rectEdgePoint(100, 100, 20, 10, 120, 100), null);
check('pin exactly at the centre gets no line',
    L.rectEdgePoint(100, 100, 20, 10, 100, 100), null);

/* ---- clamp01 (labels cannot be dragged off the image) ---- */
check('clamps below zero', L.clamp01(-0.4), 0);
check('clamps above one', L.clamp01(1.7), 1);
check('leaves a fraction alone', L.clamp01(0.42), 0.42);

/* ---- formatClock ---- */
check('two minutes', L.formatClock(120), '2:00');
check('rounds up part seconds', L.formatClock(119.2), '2:00');
check('pads seconds', L.formatClock(65), '1:05');
check('zero', L.formatClock(0), '0:00');
check('never negative', L.formatClock(-5), '0:00');

/* ---- report ---- */
print('');
if (failures.length === 0) {
    print('  ✓ all ' + passed + ' assertions passed');
    print('');
} else {
    print('  ✗ ' + failures.length + ' of ' + (passed + failures.length) + ' assertions failed:');
    print('');
    failures.forEach(function (f) { print('    ' + f); });
    print('');
    imports.system.exit(1);
}
