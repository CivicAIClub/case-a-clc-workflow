'use strict';
/**
 * gas-services.js: pretend versions of the Google services App.gs uses, for tests.
 *
 *   const svc = fakeServices({ owner: 'owner@pomfret.org', active: 'owner@pomfret.org' });
 *   const sb = createSandbox({ files: [...], globals: svc.globals });
 *   svc.setActive('staff@pomfret.org');   // who is "signed in" for the next call
 *
 * Provides PropertiesService (in memory), LockService, Session, ScriptApp (triggers),
 * HtmlService, DriveApp (one shared folder plus files), and Utilities with getUuid.
 *
 * Sharing: each file has an owner (the script owner unless `owner` is given), `editors` and
 * `viewers` (email lists) and `shareableByEditors`. `svc.driveFetch` answers the Drive API's
 * permissions.create the way Google does (pass it to createSandbox as the fetch handler): it adds
 * the person and records the request in `svc.shares`. Set `svc.shareFailure = { code, reason }`
 * to make it refuse, and `svc.driveAppFailure = 'message'` to make DriveApp's sharing calls throw.
 */
const { formatDate } = require('./gas-sandbox');

function fakeServices(options) {
  const opts = options || {};
  const props = Object.assign({}, opts.props || {});
  let active = opts.active === undefined ? opts.owner : opts.active;
  const owner = opts.owner || 'owner@pomfret.org';
  const triggers = [];
  let uidCounter = 0;
  let uuidCounter = 0;
  const sleepCalls = [];

  const PropertiesService = {
    getScriptProperties: () => ({
      getProperty: (k) => (Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null),
      setProperty: (k, v) => { props[k] = String(v); },
      deleteProperty: (k) => { delete props[k]; },
      getProperties: () => Object.assign({}, props),
    }),
  };

  // Strict on purpose: taking the script lock while it's already held (nesting) throws, so tests
  // catch code that would wait on itself in Apps Script.
  let lockHeld = false;
  const LockService = {
    getScriptLock: () => ({
      tryLock: () => {
        if (lockHeld) throw new Error('nested script lock');
        lockHeld = true;
        return true;
      },
      waitLock: () => {
        if (lockHeld) throw new Error('nested script lock');
        lockHeld = true;
      },
      releaseLock: () => { lockHeld = false; },
    }),
  };

  const Session = {
    getActiveUser: () => ({ getEmail: () => active || '' }),
    getEffectiveUser: () => ({ getEmail: () => owner }),
  };

  function makeTrigger(handler, config) {
    const uid = 'trigger-' + (++uidCounter);
    const t = { uid, handler, config, getUniqueId: () => uid, getHandlerFunction: () => handler };
    triggers.push(t);
    return t;
  }
  const ScriptApp = {
    getProjectTriggers: () => triggers.slice(),
    deleteTrigger: (t) => {
      const i = triggers.indexOf(t);
      if (i !== -1) triggers.splice(i, 1);
    },
    newTrigger: (handler) => {
      const config = {};
      const builder = {
        timeBased: () => builder,
        atHour: (h) => { config.atHour = h; return builder; },
        nearMinute: (m) => { config.nearMinute = m; return builder; },
        everyDays: (n) => { config.everyDays = n; return builder; },
        everyWeeks: (n) => { config.everyWeeks = n; return builder; },
        onWeekDay: (d) => { config.weekDay = d; return builder; },
        inTimezone: (tz) => { config.timeZone = tz; return builder; },
        after: (ms) => { config.after = ms; return builder; },
        at: (d) => { config.at = d; return builder; },
        create: () => makeTrigger(handler, config),
      };
      return builder;
    },
    WeekDay: { MONDAY: 'MONDAY', TUESDAY: 'TUESDAY', WEDNESDAY: 'WEDNESDAY', THURSDAY: 'THURSDAY', FRIDAY: 'FRIDAY', SATURDAY: 'SATURDAY', SUNDAY: 'SUNDAY' },
    getService: () => ({ getUrl: () => 'https://script.google.com/a/macros/pomfret.org/s/FAKE/exec' }),
    getOAuthToken: () => 'fake-oauth-token',
  };
  // Mail AutoPlanner sends (the weekly health check): recorded, never sent.
  const mail = [];
  const MailApp = { sendEmail: (msg) => { mail.push(JSON.parse(JSON.stringify(msg))); } };

  function output(kind, value) {
    const o = { kind, value, title: '', setTitle: (t) => { o.title = t; return o; }, addMetaTag: () => o, getContent: () => value };
    return o;
  }
  const HtmlService = {
    createHtmlOutputFromFile: (name) => output('file', name),
    createHtmlOutput: (html) => output('html', html),
  };

  // Drive: the shared folder (id FOLDER123) and any folders created inside it, holding `files`;
  // other files live elsewhere (a parent that isn't a known folder). Like DriveApp, lookups by
  // name include trashed items; moving a file changes its parent.
  const files = {};
  const folderState = { trashed: false };
  const folders = { FOLDER123: { id: 'FOLDER123', name: 'AutoPlanner – CLC Student Planners', parent: 'ROOT', state: folderState } };
  let folderCounter = 0;
  const iter = (list, wrap) => { let i = 0; return { hasNext: () => i < list.length, next: () => wrap(list[i++]) }; };
  function wrapFolder(fd) {
    const trashed = () => !!(fd.state ? fd.state.trashed : fd.trashed);
    return {
      getId: () => fd.id,
      getName: () => fd.name,
      setName: (n) => { fd.name = n; },
      isTrashed: trashed,
      setTrashed: (v) => { if (fd.state) fd.state.trashed = !!v; else fd.trashed = !!v; },
      getParents: () => iter(folders[fd.parent] ? [folders[fd.parent]] : [], wrapFolder),
      createFolder: (name) => {
        const id = 'FOLDER-' + (++folderCounter);
        folders[id] = { id, name, parent: fd.id, trashed: false };
        return wrapFolder(folders[id]);
      },
      getFoldersByName: (name) => iter(Object.values(folders).filter((x) => x.parent === fd.id && x.name === name), wrapFolder),
      getFolders: () => iter(Object.values(folders).filter((x) => x.parent === fd.id), wrapFolder),
      getFilesByType: () => iter(Object.values(files).filter((f) => f.parent === fd.id && !f.trashed), wrapFile),
      getFiles: () => iter(Object.values(files).filter((f) => f.parent === fd.id && !f.trashed), wrapFile),
      searchFiles: (query) => {
        const m = /title = '((?:[^'\\]|\\.)*)'/.exec(query);
        const title = m ? m[1].replace(/\\(.)/g, '$1') : null;
        return iter(Object.values(files).filter((f) => f.parent === fd.id && !f.trashed && f.name === title), wrapFile);
      },
    };
  }
  const folder = wrapFolder(folders.FOLDER123);
  // Like Drive, a file in a trashed folder (at any level) is in the trash too.
  const inTrashedFolder = (id) => { const fd = folders[id]; return !!fd && (!!(fd.state ? fd.state.trashed : fd.trashed) || inTrashedFolder(fd.parent)); };
  const user = (email) => ({ getEmail: () => email });
  const sharing = { shares: [], shareFailure: null, driveAppFailure: null };
  const driveAppCall = () => { if (sharing.driveAppFailure) throw new Error(sharing.driveAppFailure); };
  function wrapFile(f) {
    return {
      getOwner: () => { driveAppCall(); return f.owner === null ? null : user(f.owner || owner); },
      getEditors: () => { driveAppCall(); return (f.editors || []).map(user); },
      getViewers: () => { driveAppCall(); return (f.viewers || []).map(user); },
      isShareableByEditors: () => f.shareableByEditors !== false,
      setShareableByEditors: (v) => { driveAppCall(); f.shareableByEditors = !!v; },
      getId: () => f.id,
      getName: () => f.name,
      getLastUpdated: () => f.updated || new Date(0),
      isTrashed: () => !!f.trashed || inTrashedFolder(f.parent),
      setTrashed: (v) => { f.trashed = !!v; },
      getParents: () => iter(f.parent ? [f.parent] : [], (pid) => (folders[pid] ? wrapFolder(folders[pid]) : { getId: () => pid, getName: () => pid, getParents: () => iter([], (x) => x) })),
      moveTo: (dest) => { f.parent = dest.getId(); },
    };
  }
  const DriveApp = {
    getFolderById: (id) => {
      if (!folders[id]) throw new Error('No item with the given ID could be found');
      return wrapFolder(folders[id]);
    },
    getFileById: (id) => {
      if (!files[id]) throw new Error('No item with the given ID could be found');
      return wrapFile(files[id]);
    },
  };
  const MimeType = { GOOGLE_DOCS: 'application/vnd.google-apps.document' };

  // The Drive API's permissions.create (POST .../drive/v3/files/<id>/permissions?...), as a fetch
  // handler. Anything else gets an empty 200.
  function driveFetch(url, params) {
    const m = /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^/?]+)\/permissions\?(.*)$/.exec(url);
    if (!m || !params || String(params.method).toLowerCase() !== 'post') return { code: 200, body: '' };
    const fileId = decodeURIComponent(m[1]);
    const query = Object.fromEntries(new URLSearchParams(m[2]));
    const body = JSON.parse(params.payload);
    sharing.shares.push({
      fileId, type: body.type, role: body.role, email: body.emailAddress, auth: params.headers && params.headers.Authorization,
      sendNotificationEmail: query.sendNotificationEmail, emailMessage: query.emailMessage,
    });
    if (sharing.shareFailure) {
      const { code, reason } = sharing.shareFailure;
      return { code, body: { error: { code, message: 'Refused for ' + body.emailAddress, errors: [{ reason, message: 'Refused for ' + body.emailAddress }] } } };
    }
    const f = files[fileId];
    if (!f) return { code: 404, body: { error: { code: 404, errors: [{ reason: 'notFound' }] } } };
    f.editors = (f.editors || []).filter((e) => e !== body.emailAddress).concat([body.emailAddress]);
    f.viewers = (f.viewers || []).filter((e) => e !== body.emailAddress);
    return { code: 200, body: { id: 'perm-' + sharing.shares.length } };
  }

  const Utilities = {
    formatDate,
    sleep: (ms) => { sleepCalls.push(ms); },
    getUuid: () => 'uuid-' + (++uuidCounter),
  };

  return {
    globals: { PropertiesService, LockService, Session, ScriptApp, HtmlService, DriveApp, Utilities, MimeType, MailApp },
    props,
    triggers,
    files,
    sleepCalls,
    mail,
    driveFetch,
    get shares() { return sharing.shares; },
    set shareFailure(v) { sharing.shareFailure = v; },
    set driveAppFailure(v) { sharing.driveAppFailure = v; },
    setActive: (email) => { active = email; },
    addFile: (id, name, parent, extra) => { files[id] = Object.assign({ id, name, parent }, extra || {}); },
    folderState,
    folders,
  };
}

module.exports = { fakeServices };
