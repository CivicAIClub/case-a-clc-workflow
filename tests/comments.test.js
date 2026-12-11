'use strict';
// Tests for the Comments box at the top of each planner's home tab (December 2026). The fake Docs
// API carries out every request (execute mode), so the home tab is really laid out, staff type in
// it the way a person would, and every update reads it back and writes it again. All data is made up.
const test = require('node:test');
const assert = require('node:assert');
const { createSandbox, toPlain } = require('./helpers/gas-sandbox');
const { fakeServices } = require('./helpers/gas-services');
const { fakeDocs, textOf, numberTab } = require('./helpers/fake-docs');

const url = (n) => 'https://pomfret.instructure.com/courses/1/assignments/' + n;
const base = { weeks: {}, total_assignments: 0, generated_at: 'x', studentFullName: 'Avery Example' };

function schedule() {
  const item = (n, name, week, date) => ({ day: 'Monday', assignment: name, course: 'Biology', due_time: '8:30 AM',
    days_until_due: 9, due_date: date, week_start: week, url: url(n) });
  return Object.assign({}, base, { documentId: 'DOC1', courses: ['Biology'], weeks: {
    '2099-01-05': { week_label: 'Jan 5 – Jan 11', days: [{ day: 'Monday', assignments: [item(3, 'Z', '2099-01-05', '2099-01-05')] }] },
    '2099-01-12': { week_label: 'Jan 12 – Jan 18', days: [{ day: 'Monday', assignments: [item(1, 'X', '2099-01-12', '2099-01-12'), item(2, 'Y', '2099-01-12', '2099-01-12')] }] },
  } });
}

const emptyHome = () => ({ tabProperties: { tabId: 't.0', title: 'CLC Planner' },
  documentTab: { body: { content: [{ paragraph: { elements: [{ textRun: { content: '\n', textStyle: {} } }] } }] } }, childTabs: [] });

function setup(home) {
  const svc = fakeServices({ owner: 'owner@pomfret.org', props: {} });
  svc.addFile('DOC1', 'Avery Example - CLC Assignments', null);
  const docs = fakeDocs([home || emptyHome()], { execute: true });
  const globals = Object.assign({}, svc.globals, {
    DocumentApp: { openById: (id) => ({ setName: () => {}, getUrl: () => 'https://docs/' + id }) },
    Docs: docs.service,
  });
  const sb = createSandbox({ files: ['apps_script/Code.gs', 'apps_script/Canvas.gs', 'apps_script/App.gs'], globals });
  sb.context.sleepDocsChunkGap_ = () => {};
  return { t: { ctx: sb.context, svc }, docs };
}


const update = (t) => t.ctx.upsertPlannerDocument_(schedule());
const rgb = (hex) => ({ color: { rgbColor: { red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 } } });
const TABLE_TEXT = { fontSize: { magnitude: 10, unit: 'PT' }, foregroundColor: rgb('#212121') };
const PLACEHOLDER = 'Type comments here.';

// ---- Looking at the home tab the way a person would ----

const homeOf = (docs) => docs.find('t.0');
const bodyOf = (docs) => homeOf(docs).documentTab.body.content;
const plainOf = (el) => (el.paragraph ? el.paragraph.elements.map((e) => (e.textRun ? e.textRun.content : '')).join('').replace(/\n$/, '') : null);
/** The home tab, one line per paragraph and "[box]" / "[classes]" for the two tables. */
const outline = (docs) => bodyOf(docs).map((el) => (el.table ? (el.table.columns === 1 ? '[box]' : '[classes]') : plainOf(el)));
/** The Comments box's table element (the first one-column table). */
const boxEl = (docs) => {
  const el = bodyOf(docs).find((x) => x.table && x.table.columns === 1);
  if (!el) throw new Error('no Comments box');
  return el;
};
const boxCell = (docs) => boxEl(docs).table.tableRows[0].tableCells[0];
const STYLE_KEYS = ['bold', 'italic', 'underline', 'strikethrough', 'link', 'foregroundColor', 'backgroundColor', 'fontSize'];
/** A look as one string, its parts always in the same order. */
const lookKey = (style) => {
  const look = {};
  STYLE_KEYS.forEach((k) => { if (style && style[k]) look[k] = style[k]; });
  return JSON.stringify(look);
};
/**
 * What the box holds, as a person sees it: per paragraph its list ('BULLET 0', 'NUMBER 1' ...) and
 * its text in stretches of one look: [[text, look], ...]. The tab's lists say which are numbered.
 */
function boxAsSeen(docs) {
  const lists = homeOf(docs).documentTab.lists || {};
  return boxCell(docs).content.map((p) => {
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
const boxText = (docs) => boxCell(docs).content.map(plainOf).join('\n');

// ---- Staff typing in the box ----

// The lists staff make in a real Doc: Google's own bulleted and numbered ones.
function addStaffLists(docs) {
  const lists = (homeOf(docs).documentTab.lists = homeOf(docs).documentTab.lists || {});
  lists['kix.staff.bullets'] = { listProperties: { nestingLevels: Array.from({ length: 9 }, () => ({ glyphType: 'GLYPH_TYPE_UNSPECIFIED', glyphSymbol: '●' })) } };
  lists['kix.staff.numbers'] = { listProperties: { nestingLevels: Array.from({ length: 9 }, () => ({ glyphType: 'DECIMAL', glyphFormat: '%0.' })) } };
}
/**
 * Staff replace what's in the box with these paragraphs: each { list: 'BULLET' | 'NUMBER', level,
 * pieces: [[text, look]] }, typed in the table's own look (10 pt, #212121) plus the piece's look.
 */
function staffTypesInBox(docs, paragraphs, base) {
  addStaffLists(docs);
  const cell = boxCell(docs);
  cell.content = paragraphs.map((p) => {
    const elements = p.pieces.map(([text, look]) => ({ textRun: { content: text, textStyle: Object.assign({}, base || TABLE_TEXT, look || {}) } }));
    if (!elements.length) elements.push({ textRun: { content: '', textStyle: Object.assign({}, base || TABLE_TEXT) } });
    elements[elements.length - 1].textRun.content += '\n';
    const paragraph = { elements };
    if (p.list) paragraph.bullet = { listId: p.list === 'NUMBER' ? 'kix.staff.numbers' : 'kix.staff.bullets', nestingLevel: p.level || 0 };
    return { paragraph };
  });
  numberTab(homeOf(docs));
}

// What Ms. Example's comments look like: two paragraphs, a link, bold, a bulleted list with a
// second level, a numbered list, and the other looks staff use.
const LINK = { link: { url: 'https://www.example.org/study-plan' }, underline: true, foregroundColor: rgb('#1155cc') };
const RICH = [
  { pieces: [['Met with Avery on ', {}], ['Monday', { bold: true }], ['. See the ', {}], ['study plan', LINK], ['.', {}]] },
  { pieces: [['Second paragraph: ', {}], ['quiz retake', { italic: true }], [' moved, ', {}], ['old date', { strikethrough: true }], [' gone.', {}]] },
  { list: 'BULLET', level: 0, pieces: [['Check the planner each night', {}]] },
  { list: 'BULLET', level: 1, pieces: [['Ask for help ', {}], ['early', { underline: true }]] },
  { list: 'BULLET', level: 0, pieces: [['Red pen: ', { foregroundColor: rgb('#cc0000') }], ['highlighted', { backgroundColor: rgb('#ffff00') }]] },
  { pieces: [] },
  { list: 'NUMBER', level: 0, pieces: [['Call home Friday', {}]] },
  { list: 'NUMBER', level: 0, pieces: [['A line\u000band a line break in it', {}]] },
];

// ---- Task 2: the box itself ----

test('an empty home tab: the Comments heading, the help line and an empty box right under the name, above everything else', () => {
  const { t, docs } = setup();
  update(t);
  assert.deepStrictEqual(outline(docs).slice(0, 6), ['Avery Example', 'COMMENTS', 'For comments about this student. AutoPlanner never changes this box.', '[box]', '', 'CLC PLANNER · SUPPORTED STUDY HALL']);
  const body = bodyOf(docs);
  // The heading looks like the tab's other section headings (HOW THIS DOC WORKS).
  const how = body.find((el) => plainOf(el) === 'HOW THIS DOC WORKS');
  const headingLook = (el) => ['namedStyleType', 'borderTop', 'spaceAbove'].map((k) => JSON.stringify(el.paragraph.paragraphStyle[k]));
  assert.deepStrictEqual(headingLook(body[1]), headingLook(how));
  assert.strictEqual(body[1].paragraph.paragraphStyle.namedStyleType, 'HEADING_4');
  // The help line: 10 pt, #444444.
  const help = body[2].paragraph.elements[0].textRun.textStyle;
  assert.deepStrictEqual(toPlain([help.fontSize, help.foregroundColor]), [{ magnitude: 10, unit: 'PT' }, rgb('#444444')]);
  assert.strictEqual(body[2].paragraph.paragraphStyle.namedStyleType, 'NORMAL_TEXT');
  // The box: one cell, full width, #FFF8E1, padded like the other tables, at least three lines tall.
  const table = boxEl(docs).table;
  assert.deepStrictEqual([table.rows, table.columns], [1, 1]);
  assert.deepStrictEqual(toPlain(table.tableStyle.tableColumnProperties), [{ widthType: 'FIXED_WIDTH', width: { magnitude: 468, unit: 'PT' } }]);
  const cellStyle = boxCell(docs).tableCellStyle;
  assert.deepStrictEqual(toPlain(cellStyle.backgroundColor), rgb('#FFF8E1'));
  for (const [side, pt] of [['paddingTop', 4], ['paddingBottom', 4], ['paddingLeft', 5], ['paddingRight', 5]]) assert.deepStrictEqual(toPlain(cellStyle[side]), { magnitude: pt, unit: 'PT' }, side);
  assert.ok(table.tableRows[0].tableRowStyle.minRowHeight.magnitude >= 3 * 13 + 8, 'three lines of 10 pt text and the padding');
  // Empty, it holds one gray italic line that reads as empty.
  assert.deepStrictEqual(toPlain(boxAsSeen(docs)), [{ list: '', pieces: [[PLACEHOLDER, lookKey({ italic: true, foregroundColor: rgb('#666666'), fontSize: { magnitude: 10, unit: 'PT' } })]] }]);
  assert.strictEqual(t.ctx.readCommentsBox_(docs.service.Documents.get('DOC1', { fields: t.ctx.DOCS_GET_FIELDS_HOME }).tabs[0]).cell, null);
  // On a page with other margins the box is still full width.
  assert.strictEqual(toPlain(t.ctx.buildHomeTabRequests_('t.0', t.ctx.homeSummary_(schedule(), ['Biology'], new Date()), null, 540, {}))
    .filter((r) => r.updateTableColumnProperties && r.updateTableColumnProperties.columnIndices.length === 1 && r.updateTableColumnProperties.tableColumnProperties.width.magnitude === 540).length, 1);
});

test('a Doc made before the box gets an empty box at its next update, and the rest of the home tab is as before', () => {
  const { t, docs } = setup();
  const real = t.ctx.appendCommentsBox_;
  t.ctx.appendCommentsBox_ = () => {}; // the version before this one
  update(t);
  const before = outline(docs);
  assert.ok(!before.includes('[box]') && before[1] === 'CLC PLANNER · SUPPORTED STUDY HALL');
  t.ctx.appendCommentsBox_ = real;
  update(t);
  assert.deepStrictEqual(outline(docs), before.slice(0, 1).concat(['COMMENTS', 'For comments about this student. AutoPlanner never changes this box.', '[box]', ''], before.slice(1)));
  assert.strictEqual(boxText(docs), PLACEHOLDER);
});

// ---- Task 3: keeping what's typed ----

test('two paragraphs with a link, bold text, a bulleted and a numbered list come through two updates exactly', () => {
  const { t, docs } = setup();
  update(t);
  staffTypesInBox(docs, RICH);
  const typed = boxAsSeen(docs);
  assert.deepStrictEqual(typed.map((p) => p.list), ['', '', 'BULLET 0', 'BULLET 1', 'BULLET 0', '', 'NUMBER 0', 'NUMBER 0']);
  update(t);
  assert.deepStrictEqual(boxAsSeen(docs), typed, 'after one update');
  update(t);
  assert.deepStrictEqual(boxAsSeen(docs), typed, 'after two updates');
  assert.strictEqual(outline(docs)[1], 'COMMENTS', 'still at the top');
  // The bulleted paragraphs are one list (one level inside another), the numbered ones another.
  const ids = boxCell(docs).content.map((p) => (p.paragraph.bullet ? p.paragraph.bullet.listId : null));
  assert.ok(ids[2] && ids[2] === ids[3] && ids[3] === ids[4] && ids[6] === ids[7] && ids[6] !== ids[2] && !ids[5]);
});

test('the placeholder: typed next to, typed under, or typed over, it goes and the typing stays in the box\'s own look', () => {
  const muted = { italic: true, foregroundColor: rgb('#666666') };
  const cases = [
    ['next to it', [{ pieces: [[PLACEHOLDER + ' ', muted], ['Avery did well today.', muted]] }], 'Avery did well today.'],
    ['in front of it', [{ pieces: [['Avery did well today. ', muted], [PLACEHOLDER, muted]] }], 'Avery did well today.'],
    ['on the line under it', [{ pieces: [[PLACEHOLDER, muted]] }, { pieces: [['Second line', {}]] }], 'Second line'],
    ['over it (selected, then typed: the new words come out gray and italic)', [{ pieces: [['Avery did well today.', muted]] }], 'Avery did well today.'],
  ];
  for (const [how, paragraphs, want] of cases) {
    const { t, docs } = setup();
    update(t);
    staffTypesInBox(docs, paragraphs);
    update(t);
    assert.deepStrictEqual(boxAsSeen(docs), [{ list: '', pieces: [[want, lookKey(TABLE_TEXT)]] }], how);
  }
});

test('a box left with only the placeholder, only spaces or only empty lines is empty again', () => {
  for (const paragraphs of [[{ pieces: [[PLACEHOLDER, {}]] }], [{ pieces: [['   ', {}]] }], [{ pieces: [] }, { pieces: [[' ', {}]] }, { pieces: [] }]]) {
    const { t, docs } = setup();
    update(t);
    staffTypesInBox(docs, paragraphs);
    update(t);
    assert.strictEqual(boxText(docs), PLACEHOLDER);
  }
});

test('the box or its heading deleted: it comes back at the next update and nothing else breaks', () => {
  const comments = [{ pieces: [['Keep this', { bold: true }]] }];
  // The box deleted (with what was in it): it comes back empty.
  let { t, docs } = setup();
  update(t);
  const shape = outline(docs);
  staffTypesInBox(docs, comments);
  bodyOf(docs).splice(bodyOf(docs).indexOf(boxEl(docs)), 1);
  update(t);
  assert.deepStrictEqual(outline(docs), shape);
  assert.strictEqual(boxText(docs), PLACEHOLDER);
  // Only the heading and help line deleted: the heading comes back, and so does what was typed.
  ({ t, docs } = setup());
  update(t);
  staffTypesInBox(docs, comments);
  const typed = boxAsSeen(docs);
  bodyOf(docs).splice(1, 2);
  update(t);
  assert.deepStrictEqual(outline(docs), shape);
  assert.deepStrictEqual(boxAsSeen(docs), typed);
  // Everything on the home tab deleted.
  ({ t, docs } = setup());
  update(t);
  homeOf(docs).documentTab.body.content = [{ paragraph: { elements: [{ textRun: { content: '\n', textStyle: {} } }] } }];
  update(t);
  assert.deepStrictEqual(outline(docs), shape);
});

test('the box is found by its place, not its text: moved below the class table, it goes back to the top with what was in it', () => {
  const { t, docs } = setup();
  update(t);
  staffTypesInBox(docs, [{ pieces: [['Comments', {}]] }, { pieces: [['COMMENTS', { bold: true }]] }]);
  const typed = boxAsSeen(docs);
  const shape = outline(docs);
  const body = bodyOf(docs);
  const box = body.splice(body.indexOf(boxEl(docs)), 1)[0];
  body.splice(body.findIndex((el) => el.table) + 1, 0, box); // dragged under the class table
  update(t);
  assert.deepStrictEqual(outline(docs), shape);
  assert.deepStrictEqual(boxAsSeen(docs), typed);
});

test('the home read gives the same box as a full read (lists need the tab\'s lists, which the week tabs\' read leaves out)', () => {
  const { t, docs } = setup();
  update(t);
  staffTypesInBox(docs, RICH);
  const full = docs.service.Documents.get('DOC1', { includeTabsContent: true });
  const slim = docs.service.Documents.get('DOC1', { includeTabsContent: true, fields: t.ctx.DOCS_GET_FIELDS_HOME });
  const read = (doc) => JSON.stringify(toPlain(t.ctx.readCommentsBox_(t.ctx.findTabJsonById_(doc, 't.0'))));
  assert.strictEqual(read(slim), read(full));
  assert.ok(JSON.stringify(full).length > 2 * JSON.stringify(slim).length, 'the home read leaves out the week tabs\' content');
  assert.ok(slim.revisionId && slim.tabs[0].childTabs.every((c) => !c.documentTab), 'the revision, and only the titles of the week tabs');
  assert.deepStrictEqual(JSON.parse(read(full)).cell.lists.map((l) => l && l.kind + ' ' + l.level),
    [null, null, 'BULLET 0', 'BULLET 1', 'BULLET 0', null, 'NUMBER 0', 'NUMBER 0']);
  // The update's usual read doesn't say which paragraphs are in a list.
  const usual = docs.service.Documents.get('DOC1', { includeTabsContent: true, fields: t.ctx.DOCS_GET_FIELDS });
  assert.notStrictEqual(read(usual), read(full));
});

test('typed in the box while the home tab is being rebuilt: Docs refuses the rebuild, and it is read and written again with the edit', () => {
  const { t, docs } = setup();
  update(t);
  staffTypesInBox(docs, [{ pieces: [['First comment', {}]] }]);
  const real = docs.service.Documents;
  let refused = 0;
  let typedMidway = false;
  t.ctx.Docs = { Documents: { get: real.get, batchUpdate: (body, id) => {
    const home = body.requests.some((r) => r.deleteParagraphBullets && r.deleteParagraphBullets.range.tabId === 't.0');
    if (home && !typedMidway) {
      // Between the home tab's read and its rebuild, staff add a second paragraph.
      typedMidway = true;
      staffTypesInBox(docs, [{ pieces: [['First comment', {}]] }, { pieces: [['typed during the update', { bold: true }]] }]);
    }
    try { return real.batchUpdate(body, id); } catch (e) { if (/revision/.test(e.message)) refused++; throw e; }
  } } };
  update(t);
  assert.strictEqual(refused, 1);
  assert.deepStrictEqual(boxAsSeen(docs).map((p) => p.pieces.map((x) => x[0]).join('')), ['First comment', 'typed during the update']);
});

test('a Doc that keeps changing during the rebuild: the home tab is left as it was (box and all), and the update doesn\'t fail', () => {
  const { t, docs } = setup();
  update(t);
  staffTypesInBox(docs, [{ pieces: [['Never lose this', {}]] }]);
  const before = JSON.stringify(bodyOf(docs));
  const real = docs.service.Documents;
  let tries = 0;
  t.ctx.Docs = { Documents: { get: real.get, batchUpdate: (body, id) => {
    if (body.requests.some((r) => r.deleteParagraphBullets && r.deleteParagraphBullets.range.tabId === 't.0')) {
      tries++;
      homeOf(docs).documentTab.lists = { ['kix.other' + tries]: {} }; // someone edits the Doc every time
    }
    return real.batchUpdate(body, id);
  } } };
  update(t);
  assert.strictEqual(tries, 3);
  assert.strictEqual(JSON.stringify(bodyOf(docs)), before);
  // Any other error still stops the update, as before.
  t.ctx.Docs = { Documents: { get: real.get, batchUpdate: (body, id) => {
    if (body.requests.some((r) => r.deleteParagraphBullets)) throw new Error('Invalid requests[3].insertText: something else');
    return real.batchUpdate(body, id);
  } } };
  assert.throws(() => update(t), /something else/);
});

test('reading the box: a picture or a chip is left out (and logged), a pasted table keeps its text, nothing crashes', () => {
  const { t } = setup();
  const p = (text, extra) => ({ paragraph: { elements: [{ textRun: { content: text, textStyle: {} } }].concat(extra || []).concat([{ textRun: { content: '\n', textStyle: {} } }]) } });
  const tab = { documentTab: { lists: {}, body: { content: [
    p('Avery Example'), p('COMMENTS'), p('help'),
    { table: { rows: 1, columns: 1, tableRows: [{ tableCells: [{ content: [
      p('Before the picture ', [{ startIndex: 5, endIndex: 6 }]),
      { table: { rows: 1, columns: 2, tableRows: [{ tableCells: [{ content: [p('cell one')] }, { content: [p('cell two')] }] }] } },
      p('after'),
    ] }] }] } },
  ] } } };
  const out = toPlain(t.ctx.readCommentsBox_(tab));
  assert.strictEqual(out.cell.text, 'Before the picture \ncell one\ncell two\nafter');
  assert.deepStrictEqual(out.dropped, ["1 picture or other thing that aren't text", 'the lines of 1 table pasted into it (their text is kept as paragraphs)']);
});

// ---- Task 4: selfTest's own typing and clean-up ----

test('selfTest: its two paragraphs (with a link) typed at the top of the box come through two updates exactly, and the clean-up takes out only them', () => {
  for (const before of [null, [{ pieces: [['Owner note', { bold: true }]] }, { list: 'BULLET', level: 0, pieces: [['keep me', {}]] }]]) {
    const { t, docs } = setup();
    update(t);
    if (before) staffTypesInBox(docs, before);
    const kept = boxAsSeen(docs);
    const typed = toPlain(t.ctx.typeTestComments_('DOC1'));
    assert.strictEqual(typed.text.split('\n').slice(0, 2).join('\n'), t.ctx.SELFTEST_COMMENT_LINES.join('\n'));
    update(t);
    update(t);
    assert.deepStrictEqual(toPlain(t.ctx.readCommentsBox_(t.ctx.homeTabOf_('DOC1')).cell), typed, 'what selfTest checks');
    const seen = boxAsSeen(docs);
    assert.deepStrictEqual(seen[0].pieces.map((x) => x[0]), ['selfTest comment 1: kept through updates, see ', 'the school site']);
    assert.ok(JSON.parse(seen[0].pieces[1][1]).link.url === 'https://www.pomfret.org/');
    // An earlier selfTest that stopped midway left its paragraphs too: they go as well.
    assert.strictEqual(t.ctx.removeTestComments_('DOC1'), 2);
    if (before) {
      assert.deepStrictEqual(boxAsSeen(docs), kept, 'the owner\'s own comments are untouched');
    } else {
      assert.strictEqual(boxText(docs), '');
      update(t);
      assert.strictEqual(boxText(docs), PLACEHOLDER, 'empty again');
    }
    assert.strictEqual(t.ctx.removeTestComments_('DOC1'), 0);
  }
});
