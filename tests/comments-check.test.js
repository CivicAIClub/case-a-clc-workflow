'use strict';
// Trying to break the Comments box (December 2026): odd things staff may do to the box, each run
// through a full update on the fake Docs API (execute mode), then a check that every week tab and
// Past weeks came out byte for byte as main made them before the box existed. All data is made up.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { toPlain } = require('./helpers/gas-sandbox');
const { numberTab } = require('./helpers/fake-docs');
const { FIRST, SECOND, setupDocs, staffWork, snapshotWeeks, runTwoUpdates } = require('./helpers/week-snapshot');

// The sha256 of snapshotWeeks after runTwoUpdates, made with main's Code.gs and Canvas.gs at
// b859e84 (before the Comments box) loaded in place of this branch's. To make it again, check out
// that commit's apps_script/ into another folder and pass its files to runTwoUpdates({ files }).
const MAIN_WEEKS_SHA256 = '038816b9e0a7ab263f00b9c2e463762c5d3570f294ae3d271b25a1c2295bb9a6';
const sha = (x) => crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');

let baseline = null;
const mainWeeks = () => (baseline = baseline || runTwoUpdates().weeks);
// The same after a third update on the same day (main's own third update splits a to-do's text into
// two runs; the words and looks are the same).
const MAIN_WEEKS3_SHA256 = '31432616683aa36e08f7487f2530f3e596e6849e80a75606863322dc33bec3c7';
let baseline3 = null;
const mainWeeks3 = () => {
  if (!baseline3) { const r = runTwoUpdates(); r.update('DOC1', SECOND); baseline3 = snapshotWeeks(r.fake); }
  return baseline3;
};

const rgb = (hex) => ({ color: { rgbColor: { red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 } } });
const TABLE_TEXT = { fontSize: { magnitude: 10, unit: 'PT' }, foregroundColor: rgb('#212121') };
const PLACEHOLDER = 'Type comments here.';
const HELP = 'For comments about this student. AutoPlanner never changes this box.';
const LINK = (u) => ({ link: { url: u }, underline: true, foregroundColor: rgb('#1155cc') });

// ---- The home tab, the way a person sees it ----

const homeOf = (fake) => fake.find('t.0');
const bodyOf = (fake) => homeOf(fake).documentTab.body.content;
const plainOf = (el) => (el.paragraph ? el.paragraph.elements.map((e) => (e.textRun ? e.textRun.content : '')).join('').replace(/\n$/, '') : null);
const isClassTable = (t) => t.columns === 3;
const outline = (fake) => bodyOf(fake).map((el) => (el.table ? (isClassTable(el.table) ? '[classes]' : '[box]') : plainOf(el)));
const boxEls = (fake) => bodyOf(fake).filter((x) => x.table && !isClassTable(x.table));
const boxEl = (fake) => { const all = boxEls(fake); if (all.length !== 1) throw new Error(all.length + ' boxes'); return all[0]; };
const boxCell = (fake) => boxEl(fake).table.tableRows[0].tableCells[0];
const STYLE_KEYS = ['bold', 'italic', 'underline', 'strikethrough', 'link', 'foregroundColor', 'backgroundColor'];
const lookKey = (style) => { const o = {}; STYLE_KEYS.forEach((k) => { if (style && style[k]) o[k] = style[k]; }); return JSON.stringify(o); };
/** Per paragraph: [[text, look], ...] in stretches of one look. */
const boxAsSeen = (fake) => boxCell(fake).content.map((p) => {
  const pieces = [];
  p.paragraph.elements.forEach((e) => {
    if (!e.textRun) return pieces.push(['[not text]', '']);
    const text = e.textRun.content.replace(/\n$/, '');
    if (!text) return;
    const key = lookKey(e.textRun.textStyle);
    const last = pieces[pieces.length - 1];
    if (last && last[1] === key) last[0] += text; else pieces.push([text, key]);
  });
  return pieces;
});
const boxText = (fake) => boxCell(fake).content.map(plainOf).join('\n');

// ---- Staff editing the home tab ----

const run = (text, look) => ({ textRun: { content: text, textStyle: Object.assign({}, TABLE_TEXT, look || {}) } });
const paragraph = (pieces) => {
  const elements = pieces.map((p) => (Array.isArray(p) ? run(p[0], p[1]) : p));
  if (!elements.length || !elements[elements.length - 1].textRun) elements.push(run(''));
  elements[elements.length - 1].textRun.content += '\n';
  return { paragraph: { elements } };
};
const textPara = (text) => ({ paragraph: { elements: [{ textRun: { content: text + '\n', textStyle: {} } }] } });
/** Staff replace what's in the box with these content elements (paragraphs, tables, ...). */
function typeInBox(fake, content) {
  boxCell(fake).content = content;
  numberTab(homeOf(fake));
}
const table = (rows) => ({ table: { rows: rows.length, columns: rows[0].length, tableRows: rows.map((r) => ({ tableCells: r.map((c) => ({ content: [].concat(c) })) })) } });

/** The whole run for one case: the edit before the second update, then a third update to see it stays put. */
function check(edit) {
  const logs = [];
  const r = runTwoUpdates({ beforeSecond: (fake, ctx) => {
    ctx.console = { log: () => {}, info: () => {}, error: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')) };
    edit(fake, ctx);
  } });
  assert.deepStrictEqual(r.weeks, mainWeeks(), 'every week tab and Past weeks exactly as main made them');
  const afterSecond = { outline: outline(r.fake), box: boxAsSeen(r.fake), text: boxText(r.fake) };
  r.update('DOC1', SECOND);
  assert.deepStrictEqual({ outline: outline(r.fake), box: boxAsSeen(r.fake), text: boxText(r.fake) }, afterSecond, 'a third update changes nothing');
  assert.deepStrictEqual(snapshotWeeks(r.fake), mainWeeks3(), 'and still leaves the weeks as they would be');
  return Object.assign(r, { logs, afterSecond });
}

let cleanShape = null;
const shape = () => (cleanShape = cleanShape || outline(runTwoUpdates().fake));

test('the scenario itself: with this branch, the week tabs and Past weeks are byte for byte what main made', () => {
  assert.strictEqual(sha(mainWeeks()), MAIN_WEEKS_SHA256);
  assert.strictEqual(sha(mainWeeks3()), MAIN_WEEKS3_SHA256);
  assert.deepStrictEqual(shape().slice(0, 4), ['Avery Example', 'COMMENTS', HELP, '[box]']);
  const s = JSON.stringify(mainWeeks());
  for (const w of ['Outline done, needs a conclusion', 'Bring signed form', 'Finish essay draft', 'Turned in Tuesday']) assert.ok(s.includes(w), w);
});

test('a box with only spaces, tabs, soft line breaks and empty list lines is empty again', () => {
  const r = check((fake) => {
    const p = paragraph([['   \t ', {}], [' ', { bold: true }]]);
    const soft = paragraph([[' \u000b  ', {}]]);
    const bulleted = paragraph([]);
    bulleted.paragraph.bullet = { listId: 'kix.staff', nestingLevel: 0 };
    homeOf(fake).documentTab.lists = { 'kix.staff': { listProperties: { nestingLevels: [{ glyphSymbol: '●' }] } } };
    typeInBox(fake, [p, paragraph([]), soft, bulleted]);
  });
  assert.strictEqual(r.afterSecond.text, PLACEHOLDER);
  assert.deepStrictEqual(r.afterSecond.outline, shape());
});

test('a picture, chips and a table pasted into the box: the update runs, the text and links are kept, and the log says what was dropped', () => {
  const r = check((fake) => typeInBox(fake, [
    paragraph([['Notes from the meeting ', {}], { inlineObjectElement: { inlineObjectId: 'kix.picture1', textStyle: {} } }, [' (photo above)', {}]]),
    paragraph([['Plan: ', {}], { richLink: { richLinkId: 'kix.rl1', richLinkProperties: { title: 'Study plan', uri: 'https://docs.google.com/document/d/EXAMPLE/edit' } } },
      [' and ask ', {}], { person: { personId: 'kix.p1', personProperties: { name: 'Sam Teacher', email: 'sam.teacher@example.org' } } }]),
    table([[paragraph([['Monday', { bold: true }]]), paragraph([['Tutor at 3', {}]])], [paragraph([['Tuesday', {}]]), paragraph([['see ', {}], ['schedule', LINK('https://www.example.org/s')]])]]),
    paragraph([['after the table', { italic: true }]]),
  ]));
  assert.deepStrictEqual(r.afterSecond.outline, shape());
  assert.strictEqual(r.afterSecond.text, 'Notes from the meeting  (photo above)\nPlan: Study plan and ask Sam Teacher\nMonday\nTutor at 3\nTuesday\nsee schedule\nafter the table');
  const looks = r.afterSecond.box.map((p) => p.map(([t, k]) => t + ' ' + Object.keys(JSON.parse(k)).sort().join('+')));
  assert.deepStrictEqual(looks[1], ['Plan:  foregroundColor', 'Study plan foregroundColor+link+underline', ' and ask Sam Teacher foregroundColor'], 'a chip linking to a file comes back as a link');
  assert.deepStrictEqual(looks[2], ['Monday bold+foregroundColor']);
  assert.deepStrictEqual(looks[5], ['see  foregroundColor', 'schedule foregroundColor+link+underline']);
  assert.ok(r.logs.some((l) => /Comments box: kept all its text, but left out 1 picture or other thing that isn't text/.test(l)), r.logs.join('\n'));
  assert.ok(!JSON.stringify(r.fake.service.Documents.get('DOC1', { includeTabsContent: true })).includes('sam.teacher@example.org'), 'the chip\'s email isn\'t written into the Doc as text');
});

test('a table inside a table pasted into the box (an email\'s layout): its text is kept too', () => {
  const r = check((fake) => typeInBox(fake, [
    paragraph([['From the email:', {}]]),
    table([[[paragraph([['outer', {}]]), table([[paragraph([['inner one', {}]]), [paragraph([['inner two', {}]]), table([[paragraph([['deepest', {}]])]])]]])]]]),
    paragraph([]),
  ]));
  assert.strictEqual(r.afterSecond.text, 'From the email:\nouter\ninner one\ninner two\ndeepest\n');
});

test('a 5,000-character comment, with styles, links, emoji and accents, comes through exactly', () => {
  const words = 'Avery met with the CLC café team 👍 about pacing, flash cards and the essay outline;'.split(' ');
  const paragraphs = [];
  let total = 0;
  for (let i = 0; total < 5000; i++) {
    const pieces = [];
    let len = 0;
    for (let w = 0; len < 180; w++) {
      const word = words[(i + w) % words.length] + ' ';
      const look = w % 17 === 3 ? { bold: true } : w % 23 === 5 ? LINK('https://www.example.org/n' + i) : w % 29 === 7 ? { italic: true, underline: true } : {};
      pieces.push([word, look]);
      len += word.length;
    }
    if (total + len + 1 > 5000) pieces.push(['x'.repeat(Math.max(0, 5000 - total - len - 1)), {}]);
    paragraphs.push(paragraph(pieces));
    total += pieces.reduce((n, p) => n + p[0].length, 0) + 1;
  }
  let typed = null;
  const r = check((fake) => { typeInBox(fake, paragraphs); typed = boxAsSeen(fake); });
  assert.ok(r.afterSecond.text.length >= 4999, String(r.afterSecond.text.length));
  assert.deepStrictEqual(r.afterSecond.box, typed);
});

test('every other word in bold for 5,000 characters (over 500 requests): still kept exactly', () => {
  const pieces = [];
  for (let i = 0; i < 1000; i++) pieces.push(['word ', i % 2 ? { bold: true } : {}]);
  let typed = null;
  let batches = 0;
  const r = check((fake, ctx) => {
    typeInBox(fake, [paragraph(pieces)]);
    typed = boxAsSeen(fake);
    const real = ctx.Docs.Documents;
    ctx.Docs = { Documents: { get: real.get, batchUpdate: (b, id) => { if (JSON.stringify(b).includes('"tabId":"t.0"')) batches++; return real.batchUpdate(b, id); } } };
  });
  assert.deepStrictEqual(r.afterSecond.box, typed);
  assert.ok(batches > 1, 'the rebuild went in more than one batch');
});

test('text typed above the Comments heading, or between the help line and the box: it goes, the box stays', () => {
  const comment = [paragraph([['Keep me', { bold: true }]])];
  const edits = {
    'a line between the name and the heading': (body) => body.splice(1, 0, textPara('stray line')),
    'words added to the name': (body) => { body[0].paragraph.elements[0].textRun.content = 'Avery Example (call Tues)\n'; },
    'a line between the help line and the box': (body) => body.splice(3, 0, textPara('stray line')),
    'words added to the help line': (body) => { body[2].paragraph.elements[0].textRun.content = HELP + ' ok\n'; },
    'a line above the name': (body) => body.unshift(textPara('top')),
  };
  for (const [how, edit] of Object.entries(edits)) {
    const r = check((fake) => { typeInBox(fake, comment); edit(bodyOf(fake)); numberTab(homeOf(fake)); });
    assert.deepStrictEqual(r.afterSecond.outline, shape(), how);
    assert.deepStrictEqual(r.afterSecond.box, [[['Keep me', lookKey(Object.assign({ bold: true }, TABLE_TEXT))]]], how);
  }
});

test('the box moved by hand (to the bottom, above the name, heading deleted): back at the top with what was in it', () => {
  const comment = [paragraph([['Moved but kept', {}]]), paragraph([['second line', { strikethrough: true }]])];
  const moves = {
    'below the class table': (body) => { const box = body.splice(3, 1)[0]; body.splice(body.findIndex((x) => x.table && isClassTable(x.table)) + 1, 0, box); },
    'heading, help line and box to the very bottom': (body) => { const part = body.splice(1, 3); body.splice(body.length - 1, 0, ...part); },
    'above the name': (body) => { const box = body.splice(3, 1)[0]; body.unshift(box); },
    'heading deleted, box below the class table': (body) => { body.splice(1, 2); const box = body.splice(1, 1)[0]; body.splice(body.findIndex((x) => x.table) + 1, 0, box); },
  };
  for (const [how, move] of Object.entries(moves)) {
    const r = check((fake) => { typeInBox(fake, comment); move(bodyOf(fake)); numberTab(homeOf(fake)); });
    assert.deepStrictEqual(r.afterSecond.outline, shape(), how);
    assert.strictEqual(r.afterSecond.text, 'Moved but kept\nsecond line', how);
  }
});

test('a second table under the heading (Insert, Table on the help line) or a copied box: nothing typed in either is lost', () => {
  const cases = {
    'a table inserted between the help line and the box': (body) => body.splice(3, 0, table([[paragraph([['new table text', {}]])]])),
    'the whole box copied and pasted under itself': (body) => body.splice(4, 0, table([[paragraph([['copy with more', {}]])]])),
    'a staff table lower on the tab': (body) => body.splice(body.length - 1, 0, table([[paragraph([['A', {}]]), paragraph([['B', {}]])]])),
  };
  for (const [how, edit] of Object.entries(cases)) {
    const r = check((fake) => { typeInBox(fake, [paragraph([['the real comments', {}]])]); edit(bodyOf(fake)); numberTab(homeOf(fake)); });
    assert.deepStrictEqual(r.afterSecond.outline, shape(), how);
    for (const words of ['the real comments'].concat(how.includes('between') ? ['new table text'] : how.includes('copied') ? ['copy with more'] : ['A', 'B'])) {
      assert.ok(r.afterSecond.text.split('\n').includes(words), how + ': ' + JSON.stringify(r.afterSecond.text));
    }
  }
});

test('an old Doc (made before the box) and a new Doc updated side by side in one run: each gets its own box', () => {
  const s = setupDocs(['OLD', 'NEW']);
  const real = s.ctx.appendCommentsBox_;
  s.ctx.appendCommentsBox_ = () => {}; // the version before this one
  s.update('OLD', FIRST);
  s.ctx.appendCommentsBox_ = real;
  s.update('NEW', FIRST);
  assert.ok(!outline(s.docs.OLD).includes('[box]') && outline(s.docs.NEW).includes('[box]'));
  staffWork(s.docs.OLD);
  staffWork(s.docs.NEW);
  typeInBox(s.docs.NEW, [paragraph([['Only for the new Doc', { bold: true }]])]);
  [['OLD', 'NEW'], ['NEW', 'OLD']].forEach((order, round) => {
    order.forEach((id) => s.update(id, SECOND));
    const weeks = round ? mainWeeks3() : mainWeeks();
    assert.strictEqual(boxText(s.docs.OLD), PLACEHOLDER, order.join(' then '));
    assert.strictEqual(boxText(s.docs.NEW), 'Only for the new Doc');
    assert.deepStrictEqual(outline(s.docs.OLD), outline(s.docs.NEW));
    assert.deepStrictEqual(snapshotWeeks(s.docs.OLD, 'OLD'), weeks);
    assert.deepStrictEqual(snapshotWeeks(s.docs.NEW, 'NEW'), weeks);
  });
});

test('request count: an empty box adds 12 requests and one small read to the home tab rebuild; a typical comment 5 more', () => {
  const measure = (edit) => {
    const s = setupDocs(['DOC1']);
    s.update('DOC1', FIRST);
    staffWork(s.docs.DOC1);
    if (edit) edit(s.docs.DOC1);
    const real = s.docs.DOC1.service.Documents;
    const out = { reads: 0, home: 0 };
    s.ctx.Docs = { Documents: { get: (id, o) => { out.reads++; return real.get(id, o); }, batchUpdate: (b, id) => {
      if (b.requests.some((r) => r.deleteParagraphBullets && r.deleteParagraphBullets.range.tabId === 't.0')) out.home += b.requests.length;
      return real.batchUpdate(b, id);
    } } };
    s.update('DOC1', SECOND);
    return out;
  };
  // Main (b859e84) on this scenario: 50 requests in the home tab's batch, 5 reads in the update.
  assert.deepStrictEqual(measure(), { reads: 6, home: 62 });
  assert.deepStrictEqual(measure((fake) => typeInBox(fake, [
    paragraph([['Met with Avery on ', {}], ['Monday', { bold: true }], ['. See the ', {}], ['study plan', LINK('https://www.example.org/plan')], ['.', {}]]),
    paragraph([['Quiz retake moved to Friday.', {}]]),
  ])), { reads: 6, home: 67 });
});

test('the home read is small: it leaves out the week tabs and Past weeks', () => {
  const r = runTwoUpdates();
  const full = r.fake.service.Documents.get('DOC1', { includeTabsContent: true });
  const home = r.fake.service.Documents.get('DOC1', { includeTabsContent: true, fields: r.ctx.DOCS_GET_FIELDS_HOME });
  assert.ok(JSON.stringify(home).length * 20 < JSON.stringify(full).length, JSON.stringify(home).length + ' vs ' + JSON.stringify(full).length);
  assert.deepStrictEqual(toPlain(home.tabs[0].childTabs.map((c) => Object.keys(c))), [['tabProperties'], ['tabProperties'], ['tabProperties']]);
});
