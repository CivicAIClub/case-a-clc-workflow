'use strict';
// A full update on the fake Docs API (execute mode, so every request is really carried out), run
// twice with staff work in between, for checking that a change to the home tab leaves every week
// tab and Past weeks exactly as they were. The first update is on Monday Nov 2, 2026 and makes
// three week tabs; staff then type a Status, a Note, a to-do and a weekend plan; the second update,
// on Wednesday Nov 11, files the week of Nov 2 into Past weeks (which already holds two weeks from
// October in the old layout) and rebuilds the rest. snapshotWeeks gives every tab under CLC Planner,
// as a full read returns it, with chip IDs numbered in order (they come from a counter shared by
// every test). All data is made up.
const fs = require('node:fs');
const path = require('node:path');
const { createSandbox } = require('./gas-sandbox');
const { fakeServices } = require('./gas-services');
const { fakeDocs, para, staffTypes, staffAddsTodo, staffPlansWeekend } = require('./fake-docs');

const FIRST = new Date('2026-11-02T14:00:00Z'); // Monday Nov 2, 9 am in New York
const SECOND = new Date('2026-11-11T16:00:00Z'); // Wednesday Nov 11, 11 am
const url = (n) => 'https://pomfret.instructure.com/courses/1/assignments/' + n;
const COURSES = ['Biology-Lee-A', 'English 10-Park-B', 'Algebra II-Cruz-C'];
const WEEKS = { '2026-11-02': 'Nov 2 – Nov 8', '2026-11-09': 'Nov 9 – Nov 15', '2026-11-16': 'Nov 16 – Nov 22' };
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const ITEMS = [
  [1, 'Lab report: osmosis', 0, '2026-11-02', '8:30 AM'], [2, 'Read ch. 4', 1, '2026-11-03', '10:25 AM'],
  [3, 'Problem set 7', 2, '2026-11-05', '11:59 PM'], [4, 'Quiz corrections', 0, '2026-11-10', '8:00 AM'],
  [5, 'Essay draft', 1, '2026-11-11', '2:30 PM'], [6, 'Problem set 8', 2, '2026-11-12', '11:59 PM'],
  [7, 'Vocabulary list', 1, '2026-11-14', '9:00 AM'], [8, 'Unit test review', 2, '2026-11-17', '8:00 AM'],
  [9, 'Field notes', 0, '2026-11-19', '8:30 AM'],
];

function schedule(now, docId) {
  const today = now.toISOString().slice(0, 10);
  const weeks = {};
  ITEMS.forEach(([n, name, c, date, time]) => {
    const start = Object.keys(WEEKS).filter((k) => k <= date).pop();
    const d = new Date(date + 'T12:00:00Z');
    const day = DAY_NAMES[(d.getUTCDay() + 6) % 7];
    const week = (weeks[start] = weeks[start] || { week_label: WEEKS[start], days: [] });
    let slot = week.days.find((x) => x.day === day);
    if (!slot) week.days.push((slot = { day, assignments: [] }));
    slot.assignments.push({ day, assignment: name, course: COURSES[c], due_time: time, due_date: date, week_start: start, url: url(n),
      days_until_due: Math.round((Date.parse(date) - Date.parse(today)) / 864e5) });
  });
  return { weeks, total_assignments: ITEMS.length, generated_at: 'x', studentFullName: 'Avery Example', documentId: docId, courses: COURSES.slice() };
}

const old = (name, id) => {
  const tab = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'old-past-weeks', name + '.json'), 'utf8'));
  return Object.assign(tab, { tabProperties: { tabId: id, title: tab.tabProperties.title, parentTabId: 't.past' }, childTabs: [] });
};
const startingDoc = () => [{ tabProperties: { tabId: 't.0', title: 'CLC Planner' }, documentTab: { body: { content: [para('')] } }, childTabs: [
  { tabProperties: { tabId: 't.past', title: 'Past weeks', parentTabId: 't.0' },
    documentTab: { body: { content: [para('Every past week, with the Status and Notes typed during it. AutoPlanner never changes these.')] } },
    childTabs: [old('oct-2026-added-by-staff', 't.old1'), old('oct-2026-empty-week', 't.old2')] },
] }];

/**
 * A sandbox with one fake Doc per ID (each starting as startingDoc), the clock set by setNow.
 * `files` are the .gs files to load, relative to the repo (another copy of Code.gs can be given).
 */
function setupDocs(docIds, files) {
  const svc = fakeServices({ owner: 'owner@pomfret.org', props: {} });
  const docs = {};
  docIds.forEach((id) => { svc.addFile(id, 'Avery Example - CLC Assignments', null); docs[id] = fakeDocs(startingDoc(), { execute: true }); });
  const service = { Documents: {
    get: (id, opts) => docs[id].service.Documents.get(id, opts),
    batchUpdate: (body, id) => docs[id].service.Documents.batchUpdate(body, id),
  } };
  const sb = createSandbox({ files: files || ['apps_script/Code.gs', 'apps_script/Canvas.gs'], globals: Object.assign({}, svc.globals, {
    Docs: service,
    DocumentApp: { openById: (id) => ({ setName: () => {}, getUrl: () => 'https://docs/' + id }) },
  }) });
  const ctx = sb.context;
  ctx.sleepDocsChunkGap_ = () => {};
  let now = FIRST;
  ctx.Date = class extends Date { constructor(...a) { if (a.length) super(...a); else super(now.getTime()); } };
  const setNow = (d) => { now = d; };
  const update = (id, when) => { setNow(when); return ctx.upsertPlannerDocument_(schedule(when, id)); };
  return { ctx, svc, docs, service, setNow, update };
}

/** What staff type between the two updates (in the week that gets filed, and in the next one). */
function staffWork(docs) {
  staffTypes(docs, 'Week of Nov 2 – Nov 8, 2026', url(2), 'day', 'Done/Submitted', 'Turned in Tuesday');
  staffTypes(docs, 'Week of Nov 9 – Nov 15, 2026', url(5), 'day', 'In progress', 'Outline done, needs a conclusion');
  staffAddsTodo(docs, 'Week of Nov 9 – Nov 15, 2026', 'Tuesday', ['Bring signed form', 'Advisory', 'Office by 3']);
  staffPlansWeekend(docs, 'Week of Nov 9 – Nov 15, 2026', 'Saturday', 'Morning', 1, 'Finish essay draft');
}

/** Every tab under CLC Planner, from a full read, chip IDs numbered in order. */
function snapshotWeeks(fake, docId) {
  const doc = fake.service.Documents.get(docId || 'DOC1', { includeTabsContent: true });
  const ids = {};
  return JSON.parse(JSON.stringify(doc.tabs[0].childTabs).replace(/kix\.chip\d+/g, (m) => (ids[m] = ids[m] || 'chip.' + (Object.keys(ids).length + 1))));
}

/**
 * The whole run for one Doc: the first update, staff work, `beforeSecond(fake, ctx)` (what a test
 * does to the home tab), the second update. Gives the sandbox and the snapshot after it.
 */
function runTwoUpdates(opts) {
  const o = opts || {};
  const s = setupDocs(['DOC1'], o.files);
  s.update('DOC1', FIRST);
  staffWork(s.docs.DOC1);
  if (o.beforeSecond) o.beforeSecond(s.docs.DOC1, s.ctx);
  s.update('DOC1', SECOND);
  return Object.assign(s, { fake: s.docs.DOC1, weeks: snapshotWeeks(s.docs.DOC1) });
}

module.exports = { FIRST, SECOND, schedule, setupDocs, staffWork, snapshotWeeks, runTwoUpdates, url };
