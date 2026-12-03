'use strict';
// Tests for sharing each planner with its student (App.gs, shareDocWithStudent_ and the places
// that call it). Canvas and the Doc writer are stubs; Drive is the fake in gas-services.js. Every
// name and address is made up: school addresses are placeholders at the school's domain (the only
// domain AutoPlanner shares with), and other addresses use example.org.
const test = require('node:test');
const assert = require('node:assert');
const { createSandbox, toPlain } = require('./helpers/gas-sandbox');
const { fakeServices } = require('./helpers/gas-services');

const OWNER = 'owner@pomfret.org';
const STAFF = 'staff@pomfret.org';
const STUDENT_A = 'student.a@pomfret.org';
const STUDENT_B = 'student.b@pomfret.org';
const MESSAGE = 'Your CLC planner, kept up to date from Canvas by AutoPlanner. Your CLC teacher can see and edit it too.';

// Canvas users behind each fake token, with the emails on their Canvas profile.
const CANVAS = {
  'TOKEN-A': { id: 201, name: 'Avery Example', emails: [STUDENT_A] },
  'TOKEN-PERSONAL': { id: 202, name: 'Blake Sample', emails: ['blake@example.org'] },
  'TOKEN-NONE': { id: 203, name: 'Casey Test', emails: [] },
  'TOKEN-OWNER': { id: 204, name: 'Owner Person', emails: [OWNER] },
  'TOKEN-BOTH': { id: 205, name: 'Drew Both', emails: ['drew@example.org', 'student.d@pomfret.org'] },
};

function setup(extraProps) {
  const svc = fakeServices({
    owner: OWNER,
    active: STAFF,
    props: Object.assign({ ALLOWED_USERS: `${OWNER}, ${STAFF}`, DOCS_FOLDER_ID: 'FOLDER123' }, extraProps || {}),
  });
  const sb = createSandbox({
    files: ['apps_script/Code.gs', 'apps_script/Canvas.gs', 'apps_script/App.gs'],
    globals: svc.globals,
    fetchHandler: svc.driveFetch,
  });
  const ctx = sb.context;
  const warnings = [];
  ctx.console = { log: () => {}, warn: (m) => warnings.push(String(m)), error: (m) => warnings.push(String(m)) };
  const canvas = JSON.parse(JSON.stringify(CANVAS));
  ctx.fetchCanvasProfile_ = (token) => canvas[token];
  ctx.fetchCanvasTokenExpiry_ = () => null;
  ctx.fetchStudentSchedule_ = (token) => ({
    weeks: {}, total_assignments: 3, generated_at: '2026-12-02T19:00:00', courses: ['Biology'],
    student_full_name: canvas[token].name, canvas_user_id: canvas[token].id, student_emails: canvas[token].emails,
  });
  // Like the real writer: a new Doc is made in the shared folder (owned by the script owner).
  const writes = [];
  ctx.upsertPlannerDocument_ = (payload) => {
    writes.push(payload.documentId || 'new');
    if (payload.documentId) return { docUrl: 'u', documentId: payload.documentId };
    const id = 'DOC-' + payload.studentFullName.split(' ')[0] + '-' + writes.length;
    svc.addFile(id, payload.studentFullName + ' - CLC Assignments', payload.targetFolderId || 'FOLDER123');
    return { docUrl: 'u', documentId: id };
  };
  const add = (token, label) => {
    svc.setActive(STAFF);
    return toPlain(ctx.addStudent(token, label || ''));
  };
  const update = (id) => {
    svc.setActive(STAFF);
    return toPlain(ctx.updateStudentNow(id));
  };
  const record = (id) => JSON.parse(svc.props['student.' + id]);
  const rowOf = (id) => toPlain(ctx.getAppState()).students.find((s) => s.id === id);
  return { svc, sb, ctx, canvas, writes, warnings, add, update, record, rowOf };
}

test('a student with a Pomfret email gets Editor on their Doc only (not the folders), "Editors can share" off, and Google\'s email with the message', () => {
  const t = setup({ CLC_TEACHERS: 'Pat Example <pexample@example.org>' });
  const { student } = t.add('TOKEN-A');
  assert.strictEqual(student.shared, '', 'no Doc yet, so no line');
  const after = t.update(student.id);
  const docId = t.record(student.id).docId;
  assert.deepStrictEqual(toPlain(t.svc.shares), [{
    fileId: docId, type: 'user', role: 'writer', email: STUDENT_A, auth: 'Bearer fake-oauth-token',
    sendNotificationEmail: 'true', emailMessage: MESSAGE,
  }]);
  assert.deepStrictEqual(t.svc.files[docId].editors, [STUDENT_A]);
  assert.strictEqual(t.svc.files[docId].shareableByEditors, false, '"Editors can share" is off');
  // Nothing about the shared folder or a teacher's folder changed: only the file was shared.
  for (const f of Object.values(t.svc.folders)) assert.ok(!('editors' in f) && !('shareableByEditors' in f), f.id);
  assert.strictEqual(after.shared, 'Shared with ' + STUDENT_A);
  assert.strictEqual(t.rowOf(student.id).shared, 'Shared with ' + STUDENT_A);
  assert.strictEqual(after.last.ok, true);
  const rec = t.record(student.id);
  assert.strictEqual(rec.email, STUDENT_A, 'the email is kept on the record');
  assert.deepStrictEqual([rec.share.docId, rec.share.email], [docId, STUDENT_A]);
});

test('no Pomfret email on Canvas (a personal address, or none): nothing is shared, and the row says why', () => {
  const t = setup();
  for (const token of ['TOKEN-PERSONAL', 'TOKEN-NONE']) {
    const { student } = t.add(token);
    const after = t.update(student.id);
    assert.strictEqual(after.shared, 'Not shared with the student: Canvas has no Pomfret email for them. Share the Doc by hand.', token);
    assert.strictEqual(after.last.ok, true, token);
    assert.strictEqual(t.record(student.id).email, '', token + ': a personal address is not kept');
  }
  assert.strictEqual(t.svc.shares.length, 0);
  assert.ok(Object.values(t.svc.files).every((f) => f.shareableByEditors === undefined), 'sharing settings untouched, so staff can share by hand');
  // A Canvas profile with a personal address first and a school one second: the school one is used.
  const both = t.add('TOKEN-BOTH').student;
  assert.strictEqual(t.update(both.id).shared, 'Shared with student.d@pomfret.org');
});

test("the owner's own email is skipped (no error, no Drive call), and the row says they own the Doc", () => {
  const t = setup();
  const { student } = t.add('TOKEN-OWNER');
  const after = t.update(student.id);
  assert.strictEqual(after.shared, 'Not shared: ' + OWNER + ' owns this Doc.');
  assert.strictEqual(t.svc.shares.length, 0);
  assert.strictEqual(t.svc.files[t.record(student.id).docId].shareableByEditors, undefined);
  assert.strictEqual(after.last.ok, true);
  assert.deepStrictEqual(t.warnings, []);
  // The Doc's owner is someone else who is the student (a Doc moved over by hand): also skipped.
  const u = setup();
  const s2 = u.add('TOKEN-A').student;
  u.update(s2.id);
  const docId = u.record(s2.id).docId;
  const rec = u.record(s2.id);
  delete rec.share;
  delete rec.shareNote;
  u.svc.props['student.' + s2.id] = JSON.stringify(rec);
  u.svc.files[docId].owner = STUDENT_A;
  u.svc.files[docId].editors = [];
  u.svc.shares.length = 0;
  assert.strictEqual(u.update(s2.id).shared, 'Not shared: ' + STUDENT_A + ' owns this Doc.');
  assert.strictEqual(u.svc.shares.length, 0);
});

test('a student added before this version is shared once at their next update, and never again after that', () => {
  const t = setup();
  // An old record: a Doc, but no email or sharing on it.
  t.svc.addFile('OLD-DOC', 'Avery Example - CLC Assignments', 'FOLDER123');
  t.svc.props['student.old-1'] = JSON.stringify({ id: 'old-1', name: 'Avery Example', canvasUserId: 201, docId: 'OLD-DOC', last: null });
  t.svc.props['token.old-1'] = 'TOKEN-A';
  assert.strictEqual(t.rowOf('old-1').shared, 'Not shared with the student yet: AutoPlanner shares the Doc at its next update.');
  t.update('old-1');
  assert.strictEqual(t.record('old-1').email, STUDENT_A, 'the email came from Canvas with the saved token');
  assert.strictEqual(t.svc.shares.length, 1);
  assert.strictEqual(t.rowOf('old-1').shared, 'Shared with ' + STUDENT_A);
  for (let i = 0; i < 3; i++) t.update('old-1');
  assert.strictEqual(t.svc.shares.length, 1, 'no second share, so no second email');
  assert.deepStrictEqual(t.svc.files['OLD-DOC'].editors, [STUDENT_A]);
});

test('access removed by hand stays removed; only a new email is shared again', () => {
  const t = setup();
  const { student } = t.add('TOKEN-A');
  t.update(student.id);
  const docId = t.record(student.id).docId;
  t.svc.files[docId].editors = []; // the owner took the student off the Doc
  const after = t.update(student.id);
  assert.strictEqual(t.svc.shares.length, 1, 'not shared again');
  assert.deepStrictEqual(t.svc.files[docId].editors, []);
  assert.strictEqual(after.shared, 'Not shared with the student: their access was removed by hand, so AutoPlanner leaves it that way.');
  t.update(student.id);
  assert.strictEqual(t.svc.shares.length, 1);
  // Canvas now has a different school email for them: that one is shared.
  t.canvas['TOKEN-A'].emails = [STUDENT_B];
  assert.strictEqual(t.update(student.id).shared, 'Shared with ' + STUDENT_B);
  assert.deepStrictEqual(t.svc.shares.map((s) => s.email), [STUDENT_A, STUDENT_B]);
  // A Canvas answer without the email keeps the saved one (no "no email" from a Canvas hiccup).
  t.canvas['TOKEN-A'].emails = [];
  assert.strictEqual(t.update(student.id).shared, 'Shared with ' + STUDENT_B);
  assert.strictEqual(t.svc.shares.length, 2);
});

test('a student already on the Doc is left as they are: no second share or email, but "Editors can share" goes off', () => {
  const t = setup();
  t.svc.addFile('THEIR-DOC', 'Avery Example - CLC Assignments', 'FOLDER123', { editors: [STUDENT_A] });
  t.svc.addFile('VIEW-DOC', 'Blake Sample - CLC Assignments', 'FOLDER123', { viewers: ['student.v@pomfret.org'] });
  const { student } = t.add('TOKEN-A');
  assert.strictEqual(student.shared, 'Shared with ' + STUDENT_A, 'an existing Doc is shared (here: found shared) right when the student is added');
  assert.strictEqual(t.svc.shares.length, 0);
  assert.strictEqual(t.svc.files['THEIR-DOC'].shareableByEditors, false);
  // View-only access someone gave by hand is kept, and the row says so.
  t.canvas['TOKEN-PERSONAL'].emails = ['student.v@pomfret.org'];
  const viewer = t.add('TOKEN-PERSONAL').student;
  assert.strictEqual(viewer.shared, 'Shared with student.v@pomfret.org (view only, set by hand)');
  assert.deepStrictEqual([t.svc.files['VIEW-DOC'].viewers, t.svc.files['VIEW-DOC'].editors], [['student.v@pomfret.org'], undefined]);
  assert.strictEqual(t.svc.shares.length, 0);
});

test('adding a student whose Doc is already in the folder shares it right away, before any update', () => {
  const t = setup();
  t.svc.addFile('EXISTING', 'Avery Example - CLC Assignments', 'FOLDER123');
  const res = t.add('TOKEN-A');
  assert.match(res.message, /existing Doc/);
  assert.strictEqual(res.student.shared, 'Shared with ' + STUDENT_A);
  assert.deepStrictEqual(t.svc.shares.map((s) => [s.fileId, s.email]), [['EXISTING', STUDENT_A]]);
  t.update(res.student.id);
  assert.strictEqual(t.svc.shares.length, 1, 'the first update does not share it again');
});

test('a fresh Doc (the old one was deleted) is shared the same way', () => {
  const t = setup();
  const { student } = t.add('TOKEN-A');
  t.update(student.id);
  const oldId = t.record(student.id).docId;
  t.svc.files[oldId].trashed = true;
  // Like the real writer: the saved Doc is checked first.
  const realWriter = t.ctx.upsertPlannerDocument_;
  t.ctx.upsertPlannerDocument_ = (payload) => {
    if (payload.documentId) t.ctx.savedDocFile_(payload.documentId);
    return realWriter(payload);
  };
  const after = t.update(student.id);
  const newId = t.record(student.id).docId;
  assert.notStrictEqual(newId, oldId);
  assert.strictEqual(after.notice.message, 'Their Doc was deleted, so AutoPlanner made a new one.');
  assert.deepStrictEqual(t.svc.shares.map((s) => s.fileId), [oldId, newId]);
  assert.strictEqual(t.svc.files[newId].shareableByEditors, false);
  assert.strictEqual(after.shared, 'Shared with ' + STUDENT_A);
});

test('SHARE_WITH_STUDENTS=off: nothing new is shared, access already given stays, and turning it back on shares at the next update', () => {
  const t = setup();
  const first = t.add('TOKEN-A').student;
  t.update(first.id);
  assert.strictEqual(t.svc.shares.length, 1);
  t.svc.props.SHARE_WITH_STUDENTS = 'off';
  const second = t.add('TOKEN-BOTH').student;
  const after = t.update(second.id);
  t.update(first.id);
  assert.strictEqual(t.svc.shares.length, 1, 'nothing new shared');
  assert.strictEqual(after.shared, 'Not shared with the student: automatic sharing is off. Share the Doc by hand.');
  assert.strictEqual(t.rowOf(first.id).shared, 'Shared with ' + STUDENT_A, 'access already given stays');
  assert.deepStrictEqual(t.svc.files[t.record(first.id).docId].editors, [STUDENT_A]);
  assert.strictEqual(t.svc.files[t.record(second.id).docId].shareableByEditors, undefined);
  t.svc.setActive(OWNER);
  t.ctx.checkSetup();
  assert.match(t.sb.logs.join('\n'), /SHARE_WITH_STUDENTS: off\. New Docs are not shared with their students; access already given stays\./);
  delete t.svc.props.SHARE_WITH_STUDENTS; // missing means on
  assert.strictEqual(t.rowOf(second.id).shared, 'Not shared with the student yet: AutoPlanner shares the Doc at its next update.');
  assert.strictEqual(t.update(second.id).shared, 'Shared with student.d@pomfret.org');
  assert.strictEqual(t.svc.shares.length, 2);
});

test('a sharing error never stops the update: the Doc is written, the row says what went wrong in plain words, and the next update tries again', () => {
  const t = setup();
  const { student } = t.add('TOKEN-A');
  t.svc.shareFailure = { code: 403, reason: 'sharingRateLimitExceeded' };
  const after = t.update(student.id);
  assert.strictEqual(after.last.ok, true);
  assert.match(after.last.message, /Updated: 3 assignments/);
  assert.strictEqual(t.writes.length, 1, 'the Doc was written');
  assert.strictEqual(after.shared, 'Not shared with the student yet: Google is limiting how many people can be shared with right now. ' +
    'AutoPlanner tries again at the next update. If it keeps happening, contact Cayden Auyang or Luke Ryan (Civic AI Club).');
  // The log names the student by a masked email only.
  assert.ok(t.warnings.length > 0);
  assert.ok(t.warnings.every((w) => !w.includes(STUDENT_A)), t.warnings.join('\n'));
  assert.match(t.warnings.join('\n'), /s…@pomfret\.org: Drive permissions\.create answered 403 sharingRateLimitExceeded/);
  // Any other refusal, and a DriveApp failure, are plain too.
  t.svc.shareFailure = { code: 400, reason: 'invalidSharingRequest' };
  assert.match(t.update(student.id).shared, /^Not shared with the student yet: Google Drive didn't accept the share\. AutoPlanner tries again/);
  t.svc.shareFailure = null;
  t.svc.driveAppFailure = 'Exception: Service error: Drive';
  const drive = t.update(student.id);
  assert.strictEqual(drive.last.ok, true);
  assert.match(drive.shared, /^Not shared with the student yet: Google Drive had a problem\. AutoPlanner tries again/);
  t.svc.driveAppFailure = null;
  assert.strictEqual(t.update(student.id).shared, 'Shared with ' + STUDENT_A, 'shared at the next update');
  assert.deepStrictEqual(t.svc.files[t.record(student.id).docId].editors, [STUDENT_A]);
});

test('the page gets the line under the Doc link; Index.html shows it, escaped', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'apps_script', 'Index.html'), 'utf8');
  assert.match(html, /\(s\.shared \? '<div class="s-shared">' \+ esc\(s\.shared\) \+ '<\/div>' : ''\)/);
});

test('selfTest checks your own row: skipped with no error and no Drive call, and the row line; it never shares with anyone else', () => {
  for (const [emails, want] of [
    [[OWNER], /PASS Sharing with the student: your own row is skipped \(you own the Doc\), with no error, and the row says so: your row says "Not shared: owner@pomfret\.org owns this Doc\."/],
    [[STUDENT_A], /SKIP Sharing with the student[^\n]*: the Pomfret email on your Canvas profile is not this account, so selfTest shares nothing/],
    [[], /SKIP Sharing with the student[^\n]*: Canvas has no Pomfret email on your profile/],
  ]) {
    const t = setup({ TEST_CANVAS_TOKEN: 'TOKEN-OWNER' });
    t.canvas['TOKEN-OWNER'].emails = emails;
    const { student } = t.add('TOKEN-OWNER');
    t.update(student.id);
    const before = t.svc.props['student.' + student.id];
    t.svc.shares.length = 0;
    t.ctx.writeDocWithRecovery_ = () => t.record(student.id).docId;
    t.ctx.assertDocIsInFolder_ = () => {};
    t.ctx.docsGet_ = () => ({ tabs: [{ tabProperties: { tabId: 't.0', title: 'CLC Planner' }, childTabs: [] }] });
    t.svc.setActive(OWNER);
    t.ctx.selfTestKeepToken();
    assert.match(t.sb.logs.join('\n'), want);
    assert.strictEqual(t.svc.shares.length, 0, 'selfTest shared nothing');
    assert.strictEqual(t.svc.props['student.' + student.id], before, 'your saved row is unchanged');
  }
});
