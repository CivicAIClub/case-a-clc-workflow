'use strict';
// Trying to break the weekly Comments box (December 2026, second pair of eyes). Each case runs full
// updates on the fake Docs API (execute mode, so every request is really carried out) and checks
// the box the way a person would see it: which week tab it is in, its text and looks, and its lists.
// After each case, every other week tab and every Past week is compared byte for byte with a
// control run that did the same updates without the case's edit. (Comparing with the Doc before
// the update isn't enough: main's own repeat update splits a to-do's text into two runs, so a
// rebuilt tab isn't always byte for byte the same as before.) All data is made up.
const test = require('node:test');
const assert = require('node:assert');
const { numberTab } = require('./helpers/fake-docs');
const { FIRST, SECOND, schedule, setupDocs, staffWork } = require('./helpers/week-snapshot');

const WED_NOV_4 = new Date('2026-11-04T16:00:00Z');
const WED_NOV_18 = new Date('2026-11-18T16:00:00Z');
const FRI_NOV_20 = new Date('2026-11-20T16:00:00Z');
const T = {
  nov2: 'Week of Nov 2 – Nov 8, 2026',
  nov9: 'Week of Nov 9 – Nov 15, 2026',
  nov16: 'Week of Nov 16 – Nov 22, 2026',
};
const HEADING = 'COMMENTS';
const HELP = 'Comments for this week. AutoPlanner never changes this box.';
const PLACEHOLDER = 'Type comments here.';
const OLD_HOME_HELP = 'For comments about this student. AutoPlanner never changes this box.';

const rgb = (hex) => ({ color: { rgbColor: { red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 } } });
const TABLE_TEXT = { fontSize: { magnitude: 10, unit: 'PT' }, foregroundColor: rgb('#212121') };
const LINK = (u) => ({ link: { url: u }, underline: true, foregroundColor: rgb('#1155cc') });

// ---- Reading the Doc the way a person sees it ----

const read = (fake) => fake.service.Documents.get('DOC1', { includeTabsContent: true });
const allTabs = (doc) => { const out = []; const walk = (ts) => ts.forEach((t) => { out.push(t); walk(t.childTabs || []); }); walk(doc.tabs); return out; };
const tabByTitle = (doc, title) => allTabs(doc).find((t) => t.tabProperties.title === title) || null;
const liveTab = (fake, title) => { const t = tabByTitle({ tabs: fake.tabs }, title); if (!t) throw new Error('no tab ' + title); return t; };
const parentOf = (doc, title) => { const t = tabByTitle(doc, title); return t ? (allTabs(doc).find((p) => p.tabProperties.tabId === t.tabProperties.parentTabId) || {}).tabProperties.title : null; };
const plainOf = (el) => (el.paragraph ? el.paragraph.elements.map((e) => (e.textRun ? e.textRun.content : '')).join('').replace(/\n$/, '') : null);
const isBox = (t) => t.columns === 1;
/** A week tab as lines and tables: "[box]", "[table]" for every other table. */
const outline = (tab) => tab.documentTab.body.content.filter((el) => el.paragraph || el.table).map((el) => (el.table ? (isBox(el.table) ? '[box]' : '[table]') : plainOf(el)));
const boxesIn = (tab) => tab.documentTab.body.content.filter((el) => el.table && isBox(el.table)).map((el) => el.table);
const boxCell = (tab) => { const b = boxesIn(tab); if (b.length !== 1) throw new Error(b.length + ' boxes in ' + tab.tabProperties.title); return b[0].tableRows[0].tableCells[0]; };
const STYLE_KEYS = ['bold', 'italic', 'underline', 'strikethrough', 'link', 'foregroundColor', 'backgroundColor'];
const lookKey = (style) => { const o = {}; STYLE_KEYS.forEach((k) => { if (style && style[k]) o[k] = style[k]; }); return JSON.stringify(o); };
const listKind = (tab, bullet) => {
  if (!bullet) return '';
  const lists = tab.documentTab.lists || {};
  const level = (((lists[bullet.listId] || {}).listProperties || {}).nestingLevels || [])[bullet.nestingLevel || 0] || {};
  return (level.glyphType && level.glyphType !== 'GLYPH_TYPE_UNSPECIFIED' && level.glyphType !== 'NONE' ? 'number' : 'bullet') + (bullet.nestingLevel || 0);
};
/** The box as seen: per paragraph, its list (or '') and its stretches of one look: [text, look]. */
const boxAsSeen = (tab) => boxCell(tab).content.map((p) => {
  const pieces = [];
  p.paragraph.elements.forEach((e) => {
    if (!e.textRun) return pieces.push(['[not text]', '']);
    const text = e.textRun.content.replace(/\n$/, '');
    if (!text) return;
    const key = lookKey(e.textRun.textStyle);
    const last = pieces[pieces.length - 1];
    if (last && last[1] === key) last[0] += text; else pieces.push([text, key]);
  });
  return [listKind(tab, p.paragraph.bullet), pieces];
});
const boxText = (tab) => boxCell(tab).content.map(plainOf).join('\n');
const weekBox = (fake, title) => { const t = tabByTitle(read(fake), title); if (!t) throw new Error('no tab ' + title); return { seen: boxAsSeen(t), text: boxText(t), outline: outline(t) }; };

// ---- Staff typing ----

const run = (text, look) => ({ textRun: { content: text, textStyle: Object.assign({}, TABLE_TEXT, look || {}) } });
const paragraph = (pieces, bullet) => {
  const elements = pieces.map((p) => (Array.isArray(p) ? run(p[0], p[1]) : p));
  if (!elements.length || !elements[elements.length - 1].textRun) elements.push(run(''));
  elements[elements.length - 1].textRun.content += '\n';
  const out = { paragraph: { elements } };
  if (bullet) out.paragraph.bullet = { listId: bullet, nestingLevel: 0 };
  return out;
};
const textPara = (text) => ({ paragraph: { elements: [{ textRun: { content: text + '\n', textStyle: {} } }] } });
const oneCellTable = (content) => ({ table: { rows: 1, columns: 1, tableRows: [{ tableCells: [{ content }] }] } });
const STAFF_LIST = 'kix.staffbullets';
const addStaffList = (tab) => {
  tab.documentTab.lists = tab.documentTab.lists || {};
  tab.documentTab.lists[STAFF_LIST] = { listProperties: { nestingLevels: Array.from({ length: 9 }, () => ({ glyphSymbol: '●' })) } };
};
/** Two paragraphs with a link and bold, then a bulleted list: what the brief asks to come through. */
const richComment = (who) => [
  paragraph([['Met with ' + who + ' on ', {}], ['Monday', { bold: true }], ['. See the ', {}], ['study plan', LINK('https://www.example.org/plan-' + who.toLowerCase())], ['.', {}]]),
  paragraph([['Quiz retake moved to Friday.', { italic: true }]]),
  paragraph([['Bring the flash cards', {}]], STAFF_LIST),
  paragraph([['Email the tutor', { bold: true }]], STAFF_LIST),
];
function typeInWeekBox(fake, title, content) {
  const tab = liveTab(fake, title);
  addStaffList(tab);
  boxCell(tab).content = content;
  numberTab(tab);
}

// ---- Runs ----

/** A sandbox and one Doc, with the clock set per update. `data(when)` can change the schedule. */
function start() {
  const s = setupDocs(['DOC1']);
  const logs = [];
  s.ctx.console = { log: () => {}, info: () => {}, error: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')) };
  s.logs = logs;
  s.fake = s.docs.DOC1;
  s.at = (when, change) => {
    s.setNow(when);
    const data = schedule(when, 'DOC1');
    if (change) change(data);
    return s.ctx.upsertPlannerDocument_(data);
  };
  return s;
}

const CHIP = /kix\.chip\d+/g;
/** Every tab but the home tab and the ones named, as a full read gives them, chips numbered in order. */
function othersSnapshot(fake, except) {
  const doc = read(fake);
  const out = {};
  allTabs(doc).forEach((t) => {
    const title = t.tabProperties.title;
    if (title === 'CLC Planner' || except.indexOf(title) >= 0) return;
    const copy = JSON.parse(JSON.stringify(t));
    delete copy.childTabs;
    delete copy.tabProperties.tabId; // new tab IDs come from a counter that a different path can move
    delete copy.tabProperties.parentTabId;
    const ids = {};
    out[parentOf(doc, title) + ' > ' + title] = JSON.parse(JSON.stringify(copy).replace(CHIP, (m) => (ids[m] = ids[m] || 'chip.' + (Object.keys(ids).length + 1))));
  });
  return out;
}

/**
 * Runs `steps` twice, once with the edits and once without, and after every step checks that each
 * tab the step didn't touch is byte for byte the same in both runs. steps: [{ when, edit(s), change,
 * touched: [titles the edit is allowed to change], check(s) }].
 */
function scenario(steps) {
  const real = start();
  const control = start();
  steps.forEach((step, i) => {
    if (step.edit) step.edit(real);
    if (step.controlEdit) step.controlEdit(control);
    real.at(step.when, step.change);
    control.at(step.when, step.change);
    const touched = step.touched || [];
    assert.deepStrictEqual(othersSnapshot(real.fake, touched), othersSnapshot(control.fake, touched), 'step ' + (i + 1) + ': every other week tab and Past week is untouched');
    if (step.check) step.check(real, control);
  });
  return { real, control };
}

const emptyBox = (fake, title) => assert.strictEqual(weekBox(fake, title).text, PLACEHOLDER, title + ' has an empty box');

// ---- The cases ----

test('the scenario itself: three week tabs, each with an empty box under its heading and count line, above By Day', () => {
  const s = start();
  s.at(FIRST);
  for (const title of [T.nov2, T.nov9, T.nov16]) {
    const o = weekBox(s.fake, title).outline;
    assert.strictEqual(o[0], title.replace(/, 2026$/, ''));
    assert.deepStrictEqual(o.slice(2, 5), [HEADING, HELP, '[box]'], title);
    assert.deepStrictEqual(o.slice(o.indexOf('[box]') + 1, o.indexOf('[box]') + 3), ['', 'By Day'], title);
    emptyBox(s.fake, title);
  }
});

test('comments typed in next week\'s box, then that week becomes this week, then is filed: kept at every step, in its own week', () => {
  let typed = null;
  scenario([
    { when: FIRST },
    { when: WED_NOV_4, touched: [T.nov9], edit: (s) => { typeInWeekBox(s.fake, T.nov9, richComment('Avery')); typed = weekBox(s.fake, T.nov9).seen; },
      check: (s) => { assert.deepStrictEqual(weekBox(s.fake, T.nov9).seen, typed); emptyBox(s.fake, T.nov2); emptyBox(s.fake, T.nov16); } },
    { when: SECOND, touched: [T.nov9], check: (s) => {
      assert.strictEqual(parentOf(read(s.fake), T.nov2), 'Past weeks');
      assert.deepStrictEqual(weekBox(s.fake, T.nov9).seen, typed, 'this week now, same box');
      emptyBox(s.fake, T.nov16);
      emptyBox(s.fake, T.nov2);
    } },
    { when: WED_NOV_18, touched: [T.nov9], check: (s) => {
      assert.strictEqual(parentOf(read(s.fake), T.nov9), 'Past weeks');
      assert.deepStrictEqual(weekBox(s.fake, T.nov9).seen, typed, 'filed with its week');
      emptyBox(s.fake, T.nov16);
    } },
  ]);
});

test('a filed week with comments stays byte for byte the same through two more updates', () => {
  const s = start();
  s.at(FIRST);
  typeInWeekBox(s.fake, T.nov9, richComment('Avery'));
  s.at(SECOND);
  s.at(WED_NOV_18);
  const filed = JSON.stringify(tabByTitle(read(s.fake), T.nov9));
  s.at(FRI_NOV_20);
  s.at(FRI_NOV_20);
  assert.strictEqual(JSON.stringify(tabByTitle(read(s.fake), T.nov9)), filed);
});

test('a week that drops out of the schedule and comes back keeps its box', () => {
  let typed = null;
  const dropNov16 = (data) => { delete data.weeks['2026-11-16']; };
  scenario([
    { when: FIRST },
    { when: WED_NOV_4, change: dropNov16, touched: [T.nov16], edit: (s) => { typeInWeekBox(s.fake, T.nov16, richComment('Jordan')); typed = weekBox(s.fake, T.nov16).seen; },
      check: (s) => assert.deepStrictEqual(weekBox(s.fake, T.nov16).seen, typed, 'kept while the week has no Canvas data') },
    { when: WED_NOV_4, touched: [T.nov16], check: (s) => assert.deepStrictEqual(weekBox(s.fake, T.nov16).seen, typed, 'kept when it comes back') },
    { when: SECOND, change: dropNov16, touched: [T.nov16], check: (s) => assert.deepStrictEqual(weekBox(s.fake, T.nov16).seen, typed) },
  ]);
});

test('a week tab deleted by staff comes back with an empty box, and the other weeks keep theirs', () => {
  const s = start();
  s.at(FIRST);
  typeInWeekBox(s.fake, T.nov2, richComment('Avery'));
  const kept = weekBox(s.fake, T.nov2).seen;
  typeInWeekBox(s.fake, T.nov16, richComment('Jordan'));
  const parent = s.fake.tabs[0];
  parent.childTabs = parent.childTabs.filter((t) => t.tabProperties.title !== T.nov16);
  s.at(WED_NOV_4);
  emptyBox(s.fake, T.nov16);
  assert.deepStrictEqual(weekBox(s.fake, T.nov2).seen, kept);
});

test('two weeks\' boxes both full when the update runs: each kept, each in its own week', () => {
  let a = null;
  let b = null;
  scenario([
    { when: FIRST },
    { when: WED_NOV_4, touched: [T.nov2, T.nov9], edit: (s) => {
      typeInWeekBox(s.fake, T.nov2, richComment('Avery'));
      typeInWeekBox(s.fake, T.nov9, richComment('Jordan').concat([paragraph([['Only in the second week', { underline: true }]])]));
      a = weekBox(s.fake, T.nov2).seen;
      b = weekBox(s.fake, T.nov9).seen;
    }, check: (s) => {
      assert.deepStrictEqual(weekBox(s.fake, T.nov2).seen, a);
      assert.deepStrictEqual(weekBox(s.fake, T.nov9).seen, b);
      emptyBox(s.fake, T.nov16);
    } },
    { when: WED_NOV_4, touched: [T.nov2, T.nov9], check: (s) => {
      assert.deepStrictEqual(weekBox(s.fake, T.nov2).seen, a);
      assert.deepStrictEqual(weekBox(s.fake, T.nov9).seen, b);
    } },
  ]);
});

/** Puts a home tab box like #29's (name, COMMENTS, help line, box) back at the top of the home tab. */
function giveHomeABox(fake, content) {
  const home = fake.tabs[0];
  const body = home.documentTab.body.content;
  body.splice(1, 0, textPara('COMMENTS'), textPara(OLD_HOME_HELP), oneCellTable(content));
  addStaffList(home);
  numberTab(home);
}
const homeHasNoBox = (fake) => {
  const home = read(fake).tabs[0];
  assert.ok(!home.documentTab.body.content.some((el) => el.table && isBox(el.table)), 'no box on the home tab');
  assert.ok(!home.documentTab.body.content.some((el) => /^comments$/i.test(plainOf(el) || '')), 'no Comments heading on the home tab');
};

test('a home box with text and a current week box with text: the home text goes on top, nothing lost, moved once', () => {
  const homeWords = [paragraph([['From the home tab: ', {}], ['call home Thursday', { bold: true }]]), paragraph([['second home line', {}]], STAFF_LIST)];
  const weekWords = richComment('Avery');
  let want = null;
  scenario([
    { when: FIRST },
    { when: WED_NOV_4, touched: [T.nov2], edit: (s) => {
      giveHomeABox(s.fake, homeWords);
      typeInWeekBox(s.fake, T.nov2, weekWords);
      const home = weekBox(s.fake, T.nov2).seen;
      typeInWeekBox(s.fake, T.nov2, homeWords.concat(weekWords));
      want = weekBox(s.fake, T.nov2).seen;
      typeInWeekBox(s.fake, T.nov2, weekWords);
      assert.ok(home);
    }, controlEdit: (s) => giveHomeABox(s.fake, [paragraph([[PLACEHOLDER, { italic: true }]])]),
    check: (s) => {
      assert.deepStrictEqual(weekBox(s.fake, T.nov2).seen, want, 'home text on top, then the week\'s');
      homeHasNoBox(s.fake);
      emptyBox(s.fake, T.nov9);
    } },
    { when: WED_NOV_4, touched: [T.nov2], check: (s) => assert.deepStrictEqual(weekBox(s.fake, T.nov2).seen, want, 'not moved again') },
  ]);
});

test('the box moved below By Day by hand: found, put back at the top, contents kept', () => {
  let typed = null;
  const moves = {
    'the box alone below By Day': (tab) => {
      const body = tab.documentTab.body.content;
      const box = body.splice(body.findIndex((el) => el.table && isBox(el.table)), 1)[0];
      const byDay = body.findIndex((el) => el.table);
      body.splice(byDay + 1, 0, box);
    },
    'heading, help line and box to the bottom of the tab': (tab) => {
      const body = tab.documentTab.body.content;
      const at = body.findIndex((el) => plainOf(el) === HEADING);
      const part = body.splice(at, 3);
      body.splice(body.length - 1, 0, ...part);
    },
    'the box between the two Weekend plan tables': (tab) => {
      const body = tab.documentTab.body.content;
      const box = body.splice(body.findIndex((el) => el.table && isBox(el.table)), 1)[0];
      const tables = body.map((el, i) => (el.table && el.table.columns === 3 ? i : -1)).filter((i) => i >= 0);
      body.splice(tables[0] + 1, 0, box);
    },
  };
  for (const [how, move] of Object.entries(moves)) {
    let clean = null;
    scenario([
      { when: FIRST, check: (s) => { clean = weekBox(s.fake, T.nov9).outline; } },
      { when: WED_NOV_4, touched: [T.nov9], edit: (s) => {
        typeInWeekBox(s.fake, T.nov9, richComment('Avery'));
        typed = weekBox(s.fake, T.nov9).seen;
        const tab = liveTab(s.fake, T.nov9);
        move(tab);
        numberTab(tab);
      }, check: (s) => {
        assert.deepStrictEqual(weekBox(s.fake, T.nov9).seen, typed, how);
        assert.deepStrictEqual(weekBox(s.fake, T.nov9).outline.filter((l) => l !== 'Bring the flash cards'), clean, how + ': back in its place');
      } },
    ]);
  }
});

test('a week tab renamed by staff: its title comes back and its box is kept', () => {
  let typed = null;
  scenario([
    { when: FIRST },
    { when: WED_NOV_4, touched: [T.nov9], edit: (s) => {
      typeInWeekBox(s.fake, T.nov9, richComment('Avery'));
      typed = weekBox(s.fake, T.nov9).seen;
      liveTab(s.fake, T.nov9).tabProperties.title = 'Avery - essay week';
    }, check: (s) => {
      assert.ok(!tabByTitle(read(s.fake), 'Avery - essay week'));
      assert.deepStrictEqual(weekBox(s.fake, T.nov9).seen, typed);
    } },
    { when: SECOND, touched: [T.nov9], check: (s) => assert.deepStrictEqual(weekBox(s.fake, T.nov9).seen, typed) },
  ]);
});

test('the box split into columns or rows by staff: every word kept in the box, and the Weekend plan and By Class untouched', () => {
  const shapes = {
    'two columns': [[['left cell words'], ['right cell words']]],
    'three columns (Insert column right, twice)': [[['Avery stayed after class'], ['and more'], ['and the rest']]],
    'three columns and two rows, the first cell saying Saturday': [[['Saturday'], ['first words'], ['second words']], [['Morning'], ['more'], ['and more']]],
    'four columns': [[['Avery stayed after class'], ['b'], ['c'], ['d']]],
    'five columns, a Due header in it': [[['a'], ['b'], ['c'], ['d'], ['e']], [['Study plan'], ['Due'], ['Done/Submitted'], ['note words'], ['f']]],
    'six columns': [[['Avery stayed after class'], ['2'], ['3'], ['4'], ['5'], ['6']]],
    'two rows': [[['top row words']], [['bottom row words']]],
  };
  for (const [how, rows] of Object.entries(shapes)) {
    const words = [].concat(...rows.map((r) => r.map((c) => c[0]))).filter((w) => w.length > 1);
    scenario([
      { when: FIRST },
      { when: WED_NOV_4, touched: [T.nov9], edit: (s) => {
        const tab = liveTab(s.fake, T.nov9);
        const box = tab.documentTab.body.content.find((el) => el.table && isBox(el.table)).table;
        box.rows = rows.length;
        box.columns = rows[0].length;
        box.tableRows = rows.map((r) => ({ tableCells: r.map((c) => ({ content: [paragraph([[c[0], {}]])] })) }));
        numberTab(tab);
      }, check: (s, c) => {
        const text = weekBox(s.fake, T.nov9).text.split('\n');
        for (const w of words) assert.ok(text.includes(w), how + ': ' + w + ' in ' + JSON.stringify(text));
        const tables = (fake) => tabByTitle(read(fake), T.nov9).documentTab.body.content.filter((el) => el.table && !isBox(el.table));
        const strip = (x) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'startIndex' || k === 'endIndex' ? undefined : v)).replace(CHIP, 'chip'));
        assert.deepStrictEqual(strip(tables(s.fake)), strip(tables(c.fake)), how + ': By Day, Weekend plan and By Class as without the edit');
      } },
    ]);
  }
});

test('the home box is moved once even if the update stops after the week tabs and before the home tab', () => {
  const s = start();
  s.at(FIRST);
  giveHomeABox(s.fake, [paragraph([['Home words, once', { bold: true }]])]);
  const realHome = s.ctx.rebuildHomeTab_;
  s.ctx.rebuildHomeTab_ = () => { throw new Error('Service invoked too many times: docs'); };
  assert.throws(() => s.at(WED_NOV_4));
  s.ctx.rebuildHomeTab_ = realHome;
  s.at(WED_NOV_4);
  s.at(WED_NOV_4);
  const lines = weekBox(s.fake, T.nov2).text.split('\n');
  assert.strictEqual(lines.filter((l) => l === 'Home words, once').length, 1, JSON.stringify(lines));
  homeHasNoBox(s.fake);
});

test('the home box text is never lost when no week tab is written (no weeks, or the update stops before the first week)', () => {
  for (const how of ['no weeks', 'out of time']) {
    const s = start();
    const noWeeks = how === 'no weeks' ? (d) => { d.weeks = {}; } : null;
    s.at(FIRST, noWeeks);
    giveHomeABox(s.fake, [paragraph([['Do not lose me', {}]])]);
    if (how === 'out of time') s.ctx.msLeftInExecution_ = () => 0;
    s.at(WED_NOV_4, noWeeks);
    const everything = JSON.stringify(read(s.fake));
    assert.ok(everything.includes('Do not lose me'), how + ': the words are still somewhere in the Doc');
  }
});

test('typing in a week\'s box while that week is being rebuilt: the last look catches it, and nothing else changes', () => {
  let typed = null;
  scenario([
    { when: FIRST },
    { when: WED_NOV_4, touched: [T.nov9], edit: (s) => {
      typeInWeekBox(s.fake, T.nov9, [paragraph([['typed before the update', {}]])]);
      // Staff type more into the old Nov 9 tab right after the first batch for its new copy.
      const real = s.ctx.Docs.Documents;
      let done = false;
      s.ctx.Docs = { Documents: { get: real.get, batchUpdate: (b, id) => {
        const out = real.batchUpdate(b, id);
        if (!done && b.requests.some((r) => r.createDropdownDefinition) && s.fake.titleAnywhere(/Nov 9.*\(updating\)$/).length) {
          done = true;
          typeInWeekBox(s.fake, T.nov9, [paragraph([['typed before the update', {}]]), paragraph([['typed during the update', { bold: true }]])]);
          typed = weekBox(s.fake, T.nov9).seen;
        }
        return out;
      } } };
    }, check: (s) => {
      assert.ok(typed, 'the edit happened during the update');
      assert.deepStrictEqual(weekBox(s.fake, T.nov9).seen, typed);
    } },
  ]);
});

test('an update that fails partway through writing a week with a full box: the box is still there, and the next update keeps it', () => {
  const s = start();
  s.at(FIRST);
  typeInWeekBox(s.fake, T.nov9, richComment('Avery'));
  const typed = weekBox(s.fake, T.nov9).seen;
  const real = s.ctx.Docs.Documents;
  let n = 0;
  s.ctx.Docs = { Documents: { get: real.get, batchUpdate: (b, id) => {
    const toTemp = s.fake.titleAnywhere(/Nov 9.*\(updating\)$/).length && b.requests.some((r) => r.insertText);
    if (toTemp && ++n === 2) throw new Error('Internal error encountered.');
    return real.batchUpdate(b, id);
  } } };
  assert.throws(() => s.at(WED_NOV_4));
  assert.deepStrictEqual(weekBox(s.fake, T.nov9).seen, typed, 'the old tab, with its box, is still there');
  s.ctx.Docs = { Documents: real };
  s.at(WED_NOV_4);
  assert.deepStrictEqual(weekBox(s.fake, T.nov9).seen, typed);
  assert.strictEqual(s.fake.titleAnywhere(/\(updating\)$/).length, 0);
});

test('reformatPastWeeks dry run on a filed week with a Comments box (full or split into three columns) says ALREADY NEW', () => {
  for (const split of [false, true]) {
    const s = start();
    s.at(FIRST);
    typeInWeekBox(s.fake, T.nov2, richComment('Avery'));
    if (split) {
      const tab = liveTab(s.fake, T.nov2);
      const box = boxesIn(tab)[0];
      box.columns = 3;
      box.tableRows[0].tableCells.push({ content: [paragraph([['x', {}]])] }, { content: [paragraph([['y', {}]])] });
      numberTab(tab);
    }
    s.at(SECOND);
    const results = [];
    s.ctx.reformatPastWeeksInDoc_('DOC1', { dryRun: true, onWeek: (w) => results.push(w.title + ': ' + w.result) });
    assert.ok(results.includes(T.nov2 + ': ALREADY NEW'), (split ? 'split: ' : '') + results.join(' | '));
  }
});
