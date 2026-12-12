'use strict';
// Tests for the Comments box at the top of every week tab (December 2026), and for the home tab
// losing the box it had from Dec 11. The fake Docs API carries out every request (execute mode), so
// the tabs are really laid out, staff type in them the way a person would, and every update reads
// them back and writes them again. The clock is set by each test: Monday Nov 2, 2026 makes three
// week tabs (Nov 2, Nov 9, Nov 16); Wednesday Nov 11 files the week of Nov 2 into Past weeks. All
// data is made up.
const test = require('node:test');
const assert = require('node:assert');
const { toPlain } = require('./helpers/gas-sandbox');
const { numberTab, liveTab, para } = require('./helpers/fake-docs');
const { FIRST, SECOND, setupDocs, schedule, url } = require('./helpers/week-snapshot');

const W1 = 'Week of Nov 2 – Nov 8, 2026';
const W2 = 'Week of Nov 9 – Nov 15, 2026';
const W3 = 'Week of Nov 16 – Nov 22, 2026';
const SATURDAY = new Date('2026-11-07T15:00:00Z'); // Saturday Nov 7, 10 am in New York
const HELP = 'Comments for this week. AutoPlanner never changes this box.';
const PLACEHOLDER = 'Type comments here.';
const rgb = (hex) => ({ color: { rgbColor: { red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 } } });
const TABLE_TEXT = { fontSize: { magnitude: 10, unit: 'PT' }, foregroundColor: rgb('#212121') };
const LINK = (u) => ({ link: { url: u }, underline: true, foregroundColor: rgb('#1155cc') });

/** One Doc on the fake Docs API, with App.gs loaded too (for selfTest's helpers). */
function setup() {
  const s = setupDocs(['DOC1'], ['apps_script/Code.gs', 'apps_script/Canvas.gs', 'apps_script/App.gs']);
  s.fake = s.docs.DOC1;
  s.logs = [];
  s.ctx.console = { log: (...a) => s.logs.push(a.join(' ')), info: () => {}, error: (...a) => s.logs.push(a.join(' ')), warn: (...a) => s.logs.push(a.join(' ')) };
  s.run = (when) => s.update('DOC1', when || FIRST);
  return s;
}

// ---- Looking at a tab the way a person would ----

/** A tab anywhere in the Doc (a week tab, or a week filed in Past weeks), the tab itself. */
function tabNamed(fake, title) {
  let id = null;
  const walk = (tabs) => (tabs || []).forEach((t) => { if (t.tabProperties.title === title) id = t.tabProperties.tabId; walk(t.childTabs); });
  walk(fake.service.Documents.get().tabs);
  if (!id) throw new Error('no tab called ' + title);
  return fake.find(id);
}
const homeOf = (fake) => fake.find('t.0');
const bodyOf = (tab) => tab.documentTab.body.content;
const plainOf = (el) => (el.paragraph ? el.paragraph.elements.map((e) => (e.textRun ? e.textRun.content : '')).join('').replace(/\n$/, '') : null);
const isBoxTable = (t) => t.columns <= 2;
/** A tab, one line per paragraph, "[box]" for a Comments box and "[table]" for any other table. */
const outline = (tab) => bodyOf(tab).map((el) => (el.table ? (isBoxTable(el.table) ? '[box]' : '[table]') : plainOf(el)));
const boxEls = (tab) => bodyOf(tab).filter((x) => x.table && isBoxTable(x.table));
const boxEl = (tab) => { const all = boxEls(tab); if (all.length !== 1) throw new Error(all.length + ' Comments boxes'); return all[0]; };
const boxCell = (tab) => boxEl(tab).table.tableRows[0].tableCells[0];
const boxText = (tab) => boxCell(tab).content.map(plainOf).join('\n');
const STYLE_KEYS = ['bold', 'italic', 'underline', 'strikethrough', 'link', 'foregroundColor', 'backgroundColor', 'fontSize'];
const lookKey = (style) => { const o = {}; STYLE_KEYS.forEach((k) => { if (style && style[k]) o[k] = style[k]; }); return JSON.stringify(o); };
/** Per paragraph: its list ('BULLET 0', 'NUMBER 1' or '') and its text in stretches of one look. */
function boxAsSeen(tab) {
  const lists = tab.documentTab.lists || {};
  return boxCell(tab).content.map((p) => {
    const b = p.paragraph.bullet;
    const glyph = b ? lists[b.listId].listProperties.nestingLevels[b.nestingLevel].glyphType : null;
    const list = b ? (glyph && glyph !== 'GLYPH_TYPE_UNSPECIFIED' ? 'NUMBER ' : 'BULLET ') + b.nestingLevel : '';
    const pieces = [];
    p.paragraph.elements.forEach((e) => {
      if (!e.textRun) return pieces.push(['[not text]', '']);
      const text = e.textRun.content.replace(/\n$/, '');
      if (!text) return;
      const key = lookKey(e.textRun.textStyle);
      const last = pieces[pieces.length - 1];
      if (last && last[1] === key) last[0] += text; else pieces.push([text, key]);
    });
    return { list, pieces };
  });
}

// ---- Staff typing ----

function addStaffLists(tab) {
  const lists = (tab.documentTab.lists = tab.documentTab.lists || {});
  lists['kix.staff.bullets'] = { listProperties: { nestingLevels: Array.from({ length: 9 }, () => ({ glyphType: 'GLYPH_TYPE_UNSPECIFIED', glyphSymbol: '●' })) } };
  lists['kix.staff.numbers'] = { listProperties: { nestingLevels: Array.from({ length: 9 }, () => ({ glyphType: 'DECIMAL', glyphFormat: '%0.' })) } };
}
const run = (text, look) => ({ textRun: { content: text, textStyle: Object.assign({}, TABLE_TEXT, look || {}) } });
/** A paragraph from { list, level, pieces: [[text, look] or a non-text element] }. */
function paragraph(p) {
  const elements = p.pieces.map((x) => (Array.isArray(x) ? run(x[0], x[1]) : x));
  if (!elements.length || !elements[elements.length - 1].textRun) elements.push(run(''));
  elements[elements.length - 1].textRun.content += '\n';
  const out = { paragraph: { elements } };
  if (p.list) out.paragraph.bullet = { listId: p.list === 'NUMBER' ? 'kix.staff.numbers' : 'kix.staff.bullets', nestingLevel: p.level || 0 };
  return out;
}
/** Staff replace what's in a tab's Comments box with these paragraphs (or content elements). */
function typeInBox(tab, paragraphs) {
  addStaffLists(tab);
  boxCell(tab).content = paragraphs.map((p) => (p.pieces ? paragraph(p) : p));
  numberTab(tab);
}
const table = (rows) => ({ table: { rows: rows.length, columns: rows[0].length, tableRows: rows.map((r) => ({ tableCells: r.map((c) => ({ content: [].concat(c) })) })) } });

// Two paragraphs, a link, bold, a bulleted list with a second level, a numbered list, and the other
// looks staff use.
const RICH = [
  { pieces: [['Met with Avery on ', {}], ['Monday', { bold: true }], ['. See the ', {}], ['study plan', LINK('https://www.example.org/study-plan')], ['.', {}]] },
  { pieces: [['Second paragraph: ', {}], ['quiz retake', { italic: true }], [' moved, ', {}], ['old date', { strikethrough: true }], [' gone.', {}]] },
  { list: 'BULLET', level: 0, pieces: [['Check the planner each night', {}]] },
  { list: 'BULLET', level: 1, pieces: [['Ask for help ', {}], ['early', { underline: true }]] },
  { list: 'BULLET', level: 0, pieces: [['Red pen: ', { foregroundColor: rgb('#cc0000') }], ['highlighted', { backgroundColor: rgb('#ffff00') }]] },
  { pieces: [] },
  { list: 'NUMBER', level: 0, pieces: [['Call home Friday', {}]] },
  { list: 'NUMBER', level: 0, pieces: [['A line\u000band a line break in it', {}]] },
];
const NEXT_WEEK = [
  { pieces: [['Next week: ', { bold: true }], ['bring the ', {}], ['lab rubric', LINK('https://www.example.org/rubric')]] },
  { pieces: [['Second paragraph for next week.', {}]] },
  { list: 'BULLET', level: 0, pieces: [['Essay outline by Wednesday', {}]] },
];

// ---- Task 1: the box on each week tab ----

test('every week tab gets an empty Comments box under its heading and count line, above By Day, in the home box\'s look', () => {
  const s = setup();
  s.run();
  for (const title of [W1, W2, W3]) {
    const tab = liveTab(s.fake, title);
    assert.deepStrictEqual(outline(tab).slice(2, 7), ['COMMENTS', HELP, '[box]', '', 'By Day'], title);
    assert.match(outline(tab)[1], /^Assignments in this week: \d+$/);
    assert.strictEqual(boxText(tab), PLACEHOLDER, title);
  }
  const body = bodyOf(liveTab(s.fake, W1));
  // The heading: Heading 4 with a thin gray rule above and 18 pt of space, as on the home tab.
  assert.deepStrictEqual(toPlain(body[2].paragraph.paragraphStyle), { namedStyleType: 'HEADING_4', spaceAbove: { magnitude: 18, unit: 'PT' },
    borderTop: { color: rgb('#BFBFBF'), width: { magnitude: 0.75, unit: 'PT' }, dashStyle: 'SOLID', padding: { magnitude: 8, unit: 'PT' } } });
  assert.deepStrictEqual(body[2].paragraph.elements.map((e) => lookKey(e.textRun.textStyle)), ['{}'], 'not italic like the count line above it');
  // The help line: 10 pt, #444444, not italic.
  assert.strictEqual(lookKey(body[3].paragraph.elements[0].textRun.textStyle), lookKey({ fontSize: { magnitude: 10, unit: 'PT' }, foregroundColor: rgb('#444444') }));
  assert.strictEqual(body[3].paragraph.paragraphStyle.namedStyleType, 'NORMAL_TEXT');
  // The box: one cell, full width, #FFF8E1, padded like the other tables, at least three lines tall.
  const t = boxEl(liveTab(s.fake, W1)).table;
  assert.deepStrictEqual([t.rows, t.columns], [1, 1]);
  assert.deepStrictEqual(toPlain(t.tableStyle.tableColumnProperties), [{ widthType: 'FIXED_WIDTH', width: { magnitude: 468, unit: 'PT' } }]);
  const cellStyle = boxCell(liveTab(s.fake, W1)).tableCellStyle;
  assert.deepStrictEqual(toPlain(cellStyle.backgroundColor), rgb('#FFF8E1'));
  for (const [side, pt] of [['paddingTop', 4], ['paddingBottom', 4], ['paddingLeft', 5], ['paddingRight', 5]]) assert.deepStrictEqual(toPlain(cellStyle[side]), { magnitude: pt, unit: 'PT' }, side);
  assert.strictEqual(t.tableRows[0].tableRowStyle.minRowHeight.magnitude, 48);
  // Empty, it holds one gray italic line that reads as empty.
  assert.deepStrictEqual(toPlain(boxAsSeen(liveTab(s.fake, W1))), [{ list: '', pieces: [[PLACEHOLDER, lookKey({ italic: true, foregroundColor: rgb('#666666'), fontSize: { magnitude: 10, unit: 'PT' } })]] }]);
  assert.strictEqual(s.ctx.readCommentsBox_(liveTab(s.fake, W1)).cell, null);
});

test('a new week starts with an empty box, while the other weeks keep theirs', () => {
  const s = setup();
  s.run();
  typeInBox(liveTab(s.fake, W1), [{ pieces: [['Week one note', {}]] }]);
  typeInBox(liveTab(s.fake, W2), [{ pieces: [['Week two note', {}]] }]);
  // Canvas now has work in the week of Nov 23 too.
  const data = schedule(FIRST, 'DOC1');
  data.weeks['2026-11-23'] = { week_label: 'Nov 23 – Nov 29', days: [{ day: 'Monday', assignments: [{ day: 'Monday', assignment: 'Book report',
    course: 'English 10-Park-B', due_time: '8:00 AM', due_date: '2026-11-23', week_start: '2026-11-23', url: url(50), days_until_due: 21 }] }] };
  s.setNow(FIRST);
  s.ctx.upsertPlannerDocument_(data);
  assert.strictEqual(boxText(liveTab(s.fake, 'Week of Nov 23 – Nov 29, 2026')), PLACEHOLDER);
  assert.strictEqual(boxText(liveTab(s.fake, W1)), 'Week one note');
  assert.strictEqual(boxText(liveTab(s.fake, W2)), 'Week two note');
  assert.strictEqual(boxText(liveTab(s.fake, W3)), PLACEHOLDER);
});

test('rich text in this week\'s and next week\'s boxes comes through two updates exactly, each in its own week', () => {
  const s = setup();
  s.run();
  typeInBox(liveTab(s.fake, W1), RICH);
  typeInBox(liveTab(s.fake, W2), NEXT_WEEK);
  const typed1 = boxAsSeen(liveTab(s.fake, W1));
  const typed2 = boxAsSeen(liveTab(s.fake, W2));
  assert.deepStrictEqual(typed1.map((p) => p.list), ['', '', 'BULLET 0', 'BULLET 1', 'BULLET 0', '', 'NUMBER 0', 'NUMBER 0']);
  for (const round of ['after one update', 'after two updates']) {
    s.run();
    assert.deepStrictEqual(boxAsSeen(liveTab(s.fake, W1)), typed1, 'this week, ' + round);
    assert.deepStrictEqual(boxAsSeen(liveTab(s.fake, W2)), typed2, 'next week, ' + round);
    assert.strictEqual(boxText(liveTab(s.fake, W3)), PLACEHOLDER, 'the week after, ' + round);
    for (const title of [W1, W2]) assert.deepStrictEqual(outline(liveTab(s.fake, title)).slice(2, 5), ['COMMENTS', HELP, '[box]'], title + ' still at the top');
  }
  // The bulleted paragraphs are one list (one level inside another), the numbered ones another.
  const ids = boxCell(liveTab(s.fake, W1)).content.map((p) => (p.paragraph.bullet ? p.paragraph.bullet.listId : null));
  assert.ok(ids[2] && ids[2] === ids[3] && ids[3] === ids[4] && ids[6] === ids[7] && ids[6] !== ids[2] && !ids[5]);
});

test('the placeholder: typed next to, in front of, under or over, it goes and the typing stays in the box\'s own look', () => {
  const muted = { italic: true, foregroundColor: rgb('#666666') };
  const cases = [
    ['next to it', [{ pieces: [[PLACEHOLDER + ' ', muted], ['Avery did well today.', muted]] }], 'Avery did well today.'],
    ['in front of it', [{ pieces: [['Avery did well today. ', muted], [PLACEHOLDER, muted]] }], 'Avery did well today.'],
    ['on the line under it', [{ pieces: [[PLACEHOLDER, muted]] }, { pieces: [['Second line', {}]] }], 'Second line'],
    ['over it (the new words come out gray and italic)', [{ pieces: [['Avery did well today.', muted]] }], 'Avery did well today.'],
  ];
  for (const [how, paragraphs, want] of cases) {
    const s = setup();
    s.run();
    typeInBox(liveTab(s.fake, W2), paragraphs);
    s.run();
    assert.deepStrictEqual(boxAsSeen(liveTab(s.fake, W2)), [{ list: '', pieces: [[want, lookKey(TABLE_TEXT)]] }], how);
  }
  // Only the placeholder, only spaces, or only empty lines: empty again.
  for (const paragraphs of [[{ pieces: [[PLACEHOLDER, {}]] }], [{ pieces: [['   ', {}]] }], [{ pieces: [] }, { pieces: [[' ', {}]] }, { pieces: [] }]]) {
    const s = setup();
    s.run();
    typeInBox(liveTab(s.fake, W2), paragraphs);
    s.run();
    assert.strictEqual(boxText(liveTab(s.fake, W2)), PLACEHOLDER);
  }
});

test('a deleted box comes back empty; a deleted heading comes back with the box\'s text kept', () => {
  let s = setup();
  s.run();
  const shape = outline(liveTab(s.fake, W2));
  typeInBox(liveTab(s.fake, W2), [{ pieces: [['Keep this', { bold: true }]] }]);
  const body = bodyOf(liveTab(s.fake, W2));
  body.splice(body.indexOf(boxEl(liveTab(s.fake, W2))), 1);
  s.run();
  assert.deepStrictEqual(outline(liveTab(s.fake, W2)), shape);
  assert.strictEqual(boxText(liveTab(s.fake, W2)), PLACEHOLDER);

  s = setup();
  s.run();
  typeInBox(liveTab(s.fake, W2), [{ pieces: [['Keep this', { bold: true }]] }]);
  const typed = boxAsSeen(liveTab(s.fake, W2));
  bodyOf(liveTab(s.fake, W2)).splice(2, 2); // the heading and the help line
  numberTab(liveTab(s.fake, W2));
  s.run();
  assert.deepStrictEqual(outline(liveTab(s.fake, W2)), shape);
  assert.deepStrictEqual(boxAsSeen(liveTab(s.fake, W2)), typed);
});

test('the box moved below By Day, or a second box pasted lower down: found, put back at the top, nothing lost', () => {
  const s = setup();
  s.run();
  const shape = outline(liveTab(s.fake, W2));
  typeInBox(liveTab(s.fake, W2), [{ pieces: [['Moved but kept', {}]] }, { pieces: [['second line', { strikethrough: true }]] }]);
  const body = bodyOf(liveTab(s.fake, W2));
  const box = body.splice(body.indexOf(boxEl(liveTab(s.fake, W2))), 1)[0];
  body.splice(body.findIndex((el) => el.table) + 1, 0, box); // dragged under By Day
  body.splice(body.length - 1, 0, table([[paragraph({ pieces: [['A pasted copy', {}]] }), paragraph({ pieces: [['two columns', {}]] })]]));
  numberTab(liveTab(s.fake, W2));
  s.run();
  assert.deepStrictEqual(outline(liveTab(s.fake, W2)), shape);
  assert.strictEqual(boxText(liveTab(s.fake, W2)), 'Moved but kept\nsecond line\nA pasted copy\ntwo columns');
  assert.ok(s.logs.some((l) => /found 2 tables that are part of the box/.test(l)), s.logs.join('\n'));
});

test('a picture, chips and tables pasted into the box: the text and links are kept, the log says what was dropped', () => {
  const s = setup();
  s.run();
  typeInBox(liveTab(s.fake, W2), [
    paragraph({ pieces: [['Notes from the meeting ', {}], { inlineObjectElement: { inlineObjectId: 'kix.picture1', textStyle: {} } }, [' (photo above)', {}]] }),
    paragraph({ pieces: [['Plan: ', {}], { richLink: { richLinkId: 'kix.rl1', richLinkProperties: { title: 'Study plan', uri: 'https://docs.google.com/document/d/EXAMPLE/edit' } } },
      [' and ask ', {}], { person: { personId: 'kix.p1', personProperties: { name: 'Sam Teacher', email: 'sam.teacher@example.org' } } }] }),
    table([[paragraph({ pieces: [['Monday', { bold: true }]] }), [paragraph({ pieces: [['Tutor at 3', {}]] }), table([[paragraph({ pieces: [['deepest', {}]] })]])]]]),
    paragraph({ pieces: [['after the table', { italic: true }]] }),
  ]);
  s.run();
  assert.strictEqual(boxText(liveTab(s.fake, W2)), 'Notes from the meeting  (photo above)\nPlan: Study plan and ask Sam Teacher\nMonday\nTutor at 3\ndeepest\nafter the table');
  const looks = boxAsSeen(liveTab(s.fake, W2)).map((p) => p.pieces.map(([t, k]) => t + ' ' + Object.keys(JSON.parse(k)).sort().join('+')));
  assert.deepStrictEqual(looks[1], ['Plan:  fontSize+foregroundColor', 'Study plan fontSize+foregroundColor+link+underline', ' and ask Sam Teacher fontSize+foregroundColor']);
  assert.ok(s.logs.some((l) => /Comments box on "Week of Nov 9 – Nov 15, 2026": kept all its text, but left out 1 picture or other thing that isn't text/.test(l)), s.logs.join('\n'));
  assert.ok(!JSON.stringify(s.fake.service.Documents.get()).includes('sam.teacher@example.org'), 'the chip\'s email isn\'t written into the Doc as text');
});

test('a 5,000-character box with every other word bold (over 500 requests) comes through exactly', () => {
  const s = setup();
  s.run();
  const pieces = [];
  for (let i = 0; i < 1000; i++) pieces.push(['word ', i % 2 ? { bold: true } : {}]);
  typeInBox(liveTab(s.fake, W2), [{ pieces }]);
  const typed = boxAsSeen(liveTab(s.fake, W2));
  s.run();
  assert.deepStrictEqual(boxAsSeen(liveTab(s.fake, W2)), typed);
  s.run();
  assert.deepStrictEqual(boxAsSeen(liveTab(s.fake, W2)), typed);
});

test('a week filed into Past weeks takes its box as typed, and it stays byte for byte the same through two more updates', () => {
  const s = setup();
  s.run(FIRST);
  typeInBox(liveTab(s.fake, W1), RICH);
  typeInBox(liveTab(s.fake, W2), NEXT_WEEK);
  const typed1 = boxAsSeen(liveTab(s.fake, W1));
  const typed2 = boxAsSeen(liveTab(s.fake, W2));
  s.run(SECOND); // Wednesday Nov 11: the week of Nov 2 is filed
  const filed = tabNamed(s.fake, W1);
  assert.strictEqual(filed.tabProperties.parentTabId, 't.past');
  assert.deepStrictEqual(boxAsSeen(filed), typed1);
  assert.deepStrictEqual(outline(filed).slice(2, 5), ['COMMENTS', HELP, '[box]']);
  assert.deepStrictEqual(boxAsSeen(liveTab(s.fake, W2)), typed2, 'next week (now this week) keeps its own');
  const before = JSON.stringify(s.fake.service.Documents.get().tabs[0].childTabs.find((t) => t.tabProperties.title === 'Past weeks'));
  s.run(SECOND);
  s.run(SECOND);
  const after = JSON.stringify(s.fake.service.Documents.get().tabs[0].childTabs.find((t) => t.tabProperties.title === 'Past weeks'));
  assert.strictEqual(after, before, 'Past weeks, the filed box included, byte for byte');
  assert.deepStrictEqual(boxAsSeen(liveTab(s.fake, W2)), typed2);
});

test('typed in a week\'s box while that week is being rebuilt: the last look catches it and writes it in', () => {
  const s = setup();
  s.run();
  typeInBox(liveTab(s.fake, W2), [{ pieces: [['First comment', {}]] }]);
  const real = s.fake.service.Documents;
  let typedMidway = false;
  s.ctx.Docs = { Documents: { get: real.get, batchUpdate: (body, id) => {
    const reply = real.batchUpdate(body, id);
    // Right after the new tab for the week of Nov 9 is added (before the old one is deleted).
    const added = body.requests.some((r) => r.addDocumentTab && r.addDocumentTab.tabProperties.title === W2 + ' (updating)');
    if (added && !typedMidway) {
      typedMidway = true;
      typeInBox(tabNamed(s.fake, W2), [{ pieces: [['First comment', {}]] }, { pieces: [['typed during the update', { bold: true }]] }]);
    }
    return reply;
  } } };
  s.run();
  assert.ok(typedMidway);
  assert.deepStrictEqual(boxAsSeen(liveTab(s.fake, W2)).map((p) => p.pieces.map((x) => x[0]).join('')), ['First comment', 'typed during the update']);
});

// ---- Task 2: the home tab goes back to how it was ----

/** The home tab's Comments box as #29 made it: heading, help line and a one-cell table under the name. */
function addHomeBox(fake, paragraphs) {
  const home = homeOf(fake);
  if (paragraphs.some((p) => p.list)) addStaffLists(home);
  const cell = { content: paragraphs.map((p) => (p.pieces ? paragraph(p) : p)) };
  bodyOf(home).splice(1, 0, para('COMMENTS'), para('For comments about this student. AutoPlanner never changes this box.'),
    { table: { rows: 1, columns: 1, tableRows: [{ tableCells: [cell] }] } }, para(''));
  numberTab(home);
}
const homeShape = ['Avery Example', 'CLC PLANNER · SUPPORTED STUDY HALL'];

test('the home tab has no Comments box, and its How this Doc works line names each week\'s box', () => {
  const s = setup();
  s.run();
  const lines = outline(homeOf(s.fake));
  assert.deepStrictEqual(lines.slice(0, 2), homeShape);
  assert.deepStrictEqual(lines.filter((l) => l && l.startsWith('[')), ['[table]'], 'only the class table');
  assert.ok(!lines.includes('COMMENTS'));
  assert.ok(lines.includes('Click a Status to change it. To add your own to-do, type in the "+ Add a to-do" row under any day. Each week\'s Comments box, Notes, your own to-dos and the Weekend plan are yours: AutoPlanner never changes them.'));
});

test('text in a Doc\'s home tab box moves to the top of the current week\'s box, above what is there, exactly, once', () => {
  const s = setup();
  s.run();
  typeInBox(liveTab(s.fake, W1), [{ pieces: [['Already in this week', { italic: true }]] }]);
  const weekTyped = boxAsSeen(liveTab(s.fake, W1));
  addHomeBox(s.fake, RICH);
  const homeTyped = boxAsSeen(homeOf(s.fake));
  const res = toPlain(s.run());
  assert.strictEqual(res.commentsMoved, true);
  assert.deepStrictEqual(boxAsSeen(liveTab(s.fake, W1)), homeTyped.concat(weekTyped), 'home text on top, then what was in the week');
  assert.strictEqual(boxText(liveTab(s.fake, W2)), PLACEHOLDER, 'next week is untouched');
  assert.deepStrictEqual(outline(homeOf(s.fake)).slice(0, 2), homeShape, 'the home box is gone');
  assert.ok(!outline(homeOf(s.fake)).includes('[box]'));
  assert.ok(s.logs.some((l) => l.includes('moved the text of the home tab\'s old Comments box to the top of the box on "' + W1 + '"')), s.logs.join('\n'));
  // A second update doesn't move it again.
  const res2 = toPlain(s.run());
  assert.ok(!res2.commentsMoved);
  assert.deepStrictEqual(boxAsSeen(liveTab(s.fake, W1)), homeTyped.concat(weekTyped));
});

test('at the weekend the home tab\'s text goes to the coming week (the week the home tab shows)', () => {
  const s = setup();
  s.run();
  addHomeBox(s.fake, [{ pieces: [['General note about Avery', {}]] }]);
  s.run(SATURDAY);
  assert.strictEqual(boxText(liveTab(s.fake, W2)), 'General note about Avery');
  assert.strictEqual(boxText(liveTab(s.fake, W1)), PLACEHOLDER);
});

test('a Doc whose home box is empty changes only by losing the box', () => {
  const plain = setup();
  plain.run();
  plain.run();
  const s = setup();
  s.run();
  addHomeBox(s.fake, [{ pieces: [[PLACEHOLDER, { italic: true, foregroundColor: rgb('#666666') }]] }]);
  const res = toPlain(s.run());
  assert.ok(!res.commentsMoved);
  const doc = (x) => JSON.stringify(x.fake.service.Documents.get().tabs).replace(/kix\.chip\d+/g, 'chip');
  assert.strictEqual(doc(s), doc(plain), 'the whole Doc is what it would be if the home tab never had the box');
});

test('the home box is kept until its text is in a week: not when that week isn\'t written this time, not when it changes during the update', () => {
  // The update stops (time limit) before the coming week, where the text would go.
  let s = setup();
  s.run();
  addHomeBox(s.fake, [{ pieces: [['Do not lose me', { bold: true }]] }]);
  const homeBefore = JSON.stringify(bodyOf(homeOf(s.fake)));
  let calls = 0;
  s.ctx.msLeftInExecution_ = () => (calls++ ? 0 : 1e9);
  s.run(SATURDAY);
  assert.strictEqual(boxText(liveTab(s.fake, W2)), PLACEHOLDER);
  assert.strictEqual(JSON.stringify(bodyOf(homeOf(s.fake))), homeBefore, 'home tab left as it was, box and all');
  s.ctx.msLeftInExecution_ = () => 1e9;
  s.run(SATURDAY);
  assert.strictEqual(boxText(liveTab(s.fake, W2)), 'Do not lose me');
  assert.ok(!outline(homeOf(s.fake)).includes('[box]'));

  // Staff type in the home box after the update read it: the home tab stays, and nothing is lost.
  s = setup();
  s.run();
  addHomeBox(s.fake, [{ pieces: [['First words', {}]] }]);
  const real = s.fake.service.Documents;
  let edited = false;
  s.ctx.Docs = { Documents: { batchUpdate: real.batchUpdate, get: (id, opts) => {
    if (!edited && opts && opts.fields === s.ctx.DOCS_GET_FIELDS_HOME) {
      edited = true;
      typeInBox(homeOf(s.fake), [{ pieces: [['First words', {}]] }, { pieces: [['typed during the update', {}]] }]);
    }
    return real.get(id, opts);
  } } };
  s.run();
  assert.ok(edited);
  assert.strictEqual(boxText(liveTab(s.fake, W1)), 'First words');
  assert.strictEqual(boxText(homeOf(s.fake)), 'First words\ntyped during the update', 'still on the home tab');
  s.run();
  assert.ok(!outline(homeOf(s.fake)).includes('[box]'));
  const words = boxText(liveTab(s.fake, W1)).split('\n');
  assert.ok(words.includes('First words') && words.includes('typed during the update'), JSON.stringify(words));
});

// ---- Task 3: reads ----

test('the update\'s slim read gives the same Comments box (lists, chips, pasted tables) and staff work as a full read', () => {
  const s = setup();
  s.run();
  typeInBox(liveTab(s.fake, W2), RICH.map(paragraph).concat([
    paragraph({ pieces: [['Plan: ', {}], { richLink: { richLinkId: 'kix.rl1', richLinkProperties: { title: 'Study plan', uri: 'https://docs.google.com/document/d/EXAMPLE/edit' } } },
      [' with ', {}], { person: { personId: 'kix.p1', personProperties: { name: 'Sam Teacher', email: 'sam.teacher@example.org' } } }] }),
    table([[[paragraph({ pieces: [['outer', {}]] }), table([[paragraph({ pieces: [['inner one', {}]] }), [paragraph({ pieces: [['inner two', {}]] }), table([[paragraph({ pieces: [['deepest', {}]] })]])]]])]]]),
  ]));
  const full = s.fake.service.Documents.get('DOC1', { includeTabsContent: true });
  const slim = s.fake.service.Documents.get('DOC1', { includeTabsContent: true, fields: s.ctx.DOCS_GET_FIELDS });
  const tabIn = (doc) => s.ctx.findTabJsonById_(doc, liveTab(s.fake, W2).tabProperties.tabId);
  const read = (doc) => JSON.stringify(toPlain(s.ctx.readCommentsBox_(tabIn(doc))));
  assert.strictEqual(read(slim), read(full));
  assert.strictEqual(JSON.stringify(toPlain(s.ctx.readStaffWork_(tabIn(slim)))), JSON.stringify(toPlain(s.ctx.readStaffWork_(tabIn(full)))));
  const box = JSON.parse(read(full)).cell;
  assert.deepStrictEqual(box.lists.slice(0, 8).map((l) => l && l.kind + ' ' + l.level), [null, null, 'BULLET 0', 'BULLET 1', 'BULLET 0', null, 'NUMBER 0', 'NUMBER 0']);
  assert.ok(box.text.includes('Study plan with Sam Teacher') && box.text.endsWith('outer\ninner one\ninner two\ndeepest'));
  assert.ok(JSON.stringify(full).length > 2 * JSON.stringify(slim).length, 'still a slim read');
});

test('reformatPastWeeks and its dry run treat a filed week with a Comments box as ALREADY NEW', () => {
  const s = setup();
  s.run(FIRST);
  typeInBox(liveTab(s.fake, W1), NEXT_WEEK);
  s.run(SECOND);
  const pastBefore = JSON.stringify(s.fake.service.Documents.get().tabs);
  const results = [];
  s.ctx.reformatPastWeeksInDoc_('DOC1', { dryRun: true, onWeek: (w) => results.push(toPlain(w)) });
  s.ctx.reformatPastWeeksInDoc_('DOC1', { onWeek: (w) => results.push(toPlain(w)) });
  const mine = results.filter((w) => w.title === W1);
  assert.deepStrictEqual(mine.map((w) => w.result), ['ALREADY NEW', 'ALREADY NEW']);
  const filed = s.fake.service.Documents.get().tabs[0].childTabs.find((t) => t.tabProperties.title === 'Past weeks').childTabs.find((t) => t.tabProperties.title === W1);
  assert.strictEqual(JSON.stringify(filed), JSON.stringify(JSON.parse(pastBefore)[0].childTabs.find((t) => t.tabProperties.title === 'Past weeks').childTabs.find((t) => t.tabProperties.title === W1)), 'untouched');
  // On the small read reformatPastWeeks uses, too.
  const small = s.fake.service.Documents.get('DOC1', { includeTabsContent: true, fields: s.ctx.DOCS_GET_FIELDS_PAST_WEEKS });
  assert.strictEqual(toPlain(s.ctx.readOldPastWeek_(s.ctx.findTabJsonById_(small, tabNamed(s.fake, W1).tabProperties.tabId))).state, 'new');
});

test('request count: the box adds 13 requests to a week tab rebuild when empty, plus one per stretch of one look and per list typed', () => {
  const measure = (paragraphs) => {
    const s = setup();
    s.run();
    if (paragraphs) typeInBox(liveTab(s.fake, W2), paragraphs);
    const real = s.fake.service.Documents;
    let n = 0;
    let building = null;
    s.ctx.Docs = { Documents: { get: real.get, batchUpdate: (b, id) => {
      const add = b.requests.find((r) => r.addDocumentTab);
      if (add) building = add.addDocumentTab.tabProperties.title;
      if (building === W2 + ' (updating)' && !add && !b.requests.some((r) => r.deleteTab)) n += b.requests.length;
      return real.batchUpdate(b, id);
    } } };
    s.run();
    return n;
  };
  const empty = measure(null);
  const typical = measure(NEXT_WEEK); // 3 paragraphs: bold, a link, a bulleted line
  // One request per stretch of one look (the bold words, plain text, the link; then each of the other
  // two paragraphs) and one for the list, less the gray placeholder's one.
  assert.strictEqual(typical - empty, 5 + 1 - 1);
  const before = empty - 13;
  assert.ok(before > 100, 'the rest of the tab: ' + before + ' requests');
});

// ---- Task 4: selfTest's own typing and clean-up ----

test('selfTest: its two paragraphs (with a link) in this week\'s box come through two updates exactly, next week\'s box is untouched, and the clean-up takes out only them', () => {
  for (const before of [null, [{ pieces: [['Owner note', { bold: true }]] }, { list: 'BULLET', level: 0, pieces: [['keep me', {}]] }]]) {
    const s = setup();
    s.run();
    if (before) typeInBox(liveTab(s.fake, W1), before);
    typeInBox(liveTab(s.fake, W2), [{ pieces: [['Owner note for next week', {}]] }]);
    const kept = boxAsSeen(liveTab(s.fake, W1));
    const next = boxAsSeen(liveTab(s.fake, W2));
    assert.deepStrictEqual(toPlain(s.ctx.currentWeekTitles_('DOC1')), [W1, W2, W3]);
    const typed = toPlain(s.ctx.typeTestComments_('DOC1', W1));
    assert.strictEqual(typed.text.split('\n').slice(0, 2).join('\n'), s.ctx.SELFTEST_COMMENT_LINES.join('\n'));
    s.run();
    s.run();
    assert.deepStrictEqual(toPlain(s.ctx.readCommentsBox_(s.ctx.readWeekTab_('DOC1', W1)).cell), typed, 'what selfTest checks');
    assert.deepStrictEqual(boxAsSeen(liveTab(s.fake, W2)), next);
    const seen = boxAsSeen(liveTab(s.fake, W1));
    assert.deepStrictEqual(seen[0].pieces.map((x) => x[0]), ['selfTest comment 1: kept through updates, see ', 'the school site']);
    assert.strictEqual(JSON.parse(seen[0].pieces[1][1]).link.url, 'https://www.pomfret.org/');
    assert.strictEqual(s.ctx.removeTestComments_('DOC1'), 2);
    if (before) {
      assert.deepStrictEqual(boxAsSeen(liveTab(s.fake, W1)), kept, 'the owner\'s own comments are untouched');
    } else {
      assert.strictEqual(boxText(liveTab(s.fake, W1)), '');
      s.run();
      assert.strictEqual(boxText(liveTab(s.fake, W1)), PLACEHOLDER, 'empty again');
    }
    assert.deepStrictEqual(boxAsSeen(liveTab(s.fake, W2)), next);
    assert.strictEqual(s.ctx.removeTestComments_('DOC1'), 0);
  }
});
