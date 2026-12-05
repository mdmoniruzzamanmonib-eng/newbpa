/*
 * Bank Posting Analyzer - central backend (Google Apps Script, Web App)
 * ---------------------------------------------------------------------------
 * Deploy: Apps Script project -> paste this file -> Deploy > New deployment
 *         > Web app > Execute as: Me, Who has access: Anyone > copy the /exec URL.
 *
 * Data (Google Drive folder "BPA_Central"):
 *   auth.json            organizations + users (password hashed with salt, never plain)
 *   org_<orgId>.json     one org's data: entries, banks, concerns, heads, uploads, rules
 *
 * Every write goes through pushOps(): ops are applied one by one, under one script lock,
 * on the latest server copy. Two users' changes are merged, never overwritten.
 *
 * Requests: POST JSON  { action, token?, ...fields }   -> JSON reply
 */

const ROOT_FOLDER = 'BPA_Central';
const SESSION_SECONDS = 6 * 60 * 60;   // CacheService max is 6 hours
const RESET_SECONDS = 30 * 60;
const HASH_ROUNDS = 2000;
const ALL_VIEWS = ['home', 'entry', 'posting', 'bank', 'banks', 'recon', 'reports', 'summary', 'custom', 'settings'];
const VIEW_PRESET = {
  ADMIN: ALL_VIEWS,
  OPERATOR: ['home', 'entry', 'posting', 'bank', 'banks', 'reports', 'summary', 'custom', 'recon', 'settings'],
  VIEWER: ['home', 'reports', 'summary', 'custom', 'recon']
};

/* ---------- HTTP ---------- */
function doGet() { return out({ ok: true, service: 'bank-posting-analyzer' }); }

function doPost(e) {
  let body = {};
  try { body = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (_) { return out({ error: 'Bad JSON' }); }
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
    return out(route(body));
  } catch (err) {
    return out({ error: String((err && err.message) || err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function route(b) {
  switch (b.action) {
    case 'publicOrgs':     return publicOrgs();
    case 'setup':          return setupFirstAdmin(b);
    case 'register':       return register(b);
    case 'login':          return login(b);
    case 'logout':         return logout(b);
    case 'me':             return { ok: true, user: publicUser(sessionUser(b.token)) };
    case 'changePassword': return changePassword(b);
    case 'requestReset':   return requestReset(b);
    case 'resetPassword':  return resetPassword(b);
    case 'pendingUsers':   return pendingUsers(b);
    case 'listUsers':      return listUsers(b);
    case 'approveUser':    return approveUser(b);
    case 'rejectUser':     return setUserStatus(b, 'rejected');
    case 'updateUser':     return updateUser(b);
    case 'deleteUser':     return deleteUser(b);
    case 'createOrg':      return createOrg(b);
    case 'pull':           return pullOrg(b);
    case 'push':           return pushOps(b);
    default:               return { error: 'Unknown action: ' + b.action };
  }
}

/* ---------- Drive storage ---------- */
function rootFolder() {
  const it = DriveApp.getFoldersByName(ROOT_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(ROOT_FOLDER);
}
function readJson(name, fallback) {
  const it = rootFolder().getFilesByName(name);
  if (!it.hasNext()) return fallback;
  return JSON.parse(it.next().getBlob().getDataAsString());
}
function writeJson(name, obj) {
  const txt = JSON.stringify(obj);
  const it = rootFolder().getFilesByName(name);
  if (it.hasNext()) it.next().setContent(txt);
  else rootFolder().createFile(name, txt, 'application/json');
}
function loadAuth() { return readJson('auth.json', { orgs: [], users: [] }); }
function saveAuth(a) { writeJson('auth.json', a); }
function orgFile(orgId) { return 'org_' + orgId + '.json'; }
function loadOrg(orgId) {
  return readJson(orgFile(orgId), { rev: 0, updatedAt: '', entries: [], banks: [], concerns: [], heads: [], uploads: [], specialRules: [], reconCorr: [], settings: {} });
}
function saveOrg(orgId, data) { writeJson(orgFile(orgId), data); }

/* ---------- crypto / helpers ---------- */
function toHex(bytes) { return bytes.map((b) => ('0' + ((b & 0xff).toString(16))).slice(-2)).join(''); }
function hashPass(pass, salt) {
  let h = salt + ':' + String(pass);
  for (let i = 0; i < HASH_ROUNDS; i++) {
    h = toHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h));
  }
  return h;
}
function newSalt() { return Utilities.getUuid().replace(/-/g, ''); }
function normId(s) { return String(s || '').trim().toUpperCase(); }
function normName(s) { return String(s || '').trim().toUpperCase().replace(/\s+/g, ' '); }
function validEmail(s) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(s || '')); }
function findUser(a, key) {
  const k = normId(key);
  return a.users.find((u) => normId(u.userId) === k || (u.email && normId(u.email) === k)) || null;
}
function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, userId: u.userId, name: u.name, email: u.email, orgId: u.orgId, role: u.role, status: u.status,
    views: u.views, concerns: u.concerns, canEdit: u.canEdit, canExport: u.canExport, canAdmin: u.canAdmin,
    employeeId: u.employeeId, joinDate: u.joinDate, designation: u.designation, contact: u.contact
  };
}
function orgOf(a, id) { return a.orgs.find((o) => o.id === id) || null; }

/* ---------- sessions ---------- */
function sessionUser(token) {
  if (!token) throw new Error('Not signed in');
  const raw = CacheService.getScriptCache().get('s_' + token);
  if (!raw) throw new Error('Session expired. Please sign in again.');
  const sess = JSON.parse(raw);
  const a = loadAuth();
  const u = a.users.find((x) => x.id === sess.uid);
  if (!u || u.status !== 'approved') throw new Error('Access not active.');
  return u;
}
function startSession(u) {
  const token = Utilities.getUuid().replace(/-/g, '') + newSalt();
  CacheService.getScriptCache().put('s_' + token, JSON.stringify({ uid: u.id }), SESSION_SECONDS);
  return token;
}
function logout(b) {
  if (b.token) CacheService.getScriptCache().remove('s_' + b.token);
  return { ok: true };
}
function requireAdmin(b) {
  const u = sessionUser(b.token);
  if (!u.canAdmin) throw new Error('Only admin can do this.');
  return u;
}

/* ---------- setup / org / public ---------- */
function publicOrgs() {
  return { ok: true, orgs: loadAuth().orgs.map((o) => ({ id: o.id, name: o.name })) };
}

function setupFirstAdmin(b) {
  const a = loadAuth();
  if (a.users.length) return { error: 'Setup already done.' };
  const orgName = normName(b.orgName);
  if (!orgName) return { error: 'Organization name required.' };
  if (!normId(b.userId) || String(b.password || '').length < 6) return { error: 'Admin User ID and password (min 6) required.' };
  if (!validEmail(b.email)) return { error: 'Valid admin email required.' };
  const orgId = Utilities.getUuid().slice(0, 8);
  a.orgs.push({ id: orgId, name: orgName, createdAt: new Date().toISOString() });
  const salt = newSalt();
  const u = {
    id: 'u_' + Utilities.getUuid().slice(0, 8), orgId, userId: normId(b.userId), email: String(b.email).trim(),
    name: normName(b.name) || normId(b.userId), role: 'ADMIN', status: 'approved', salt, hash: hashPass(b.password, salt),
    views: VIEW_PRESET.ADMIN, concerns: ['ALL'], canEdit: true, canExport: true, canAdmin: true, createdAt: new Date().toISOString()
  };
  a.users.push(u);
  saveAuth(a);
  saveOrg(orgId, loadOrg(orgId));
  return { ok: true, token: startSession(u), user: publicUser(u) };
}

function createOrg(b) {
  const admin = requireAdmin(b);
  const a = loadAuth();
  const name = normName(b.name);
  if (!name) return { error: 'Organization name required.' };
  if (a.orgs.some((o) => normName(o.name) === name)) return { error: 'This organization already exists.' };
  const id = Utilities.getUuid().slice(0, 8);
  a.orgs.push({ id, name, createdBy: admin.id, createdAt: new Date().toISOString() });
  saveAuth(a);
  saveOrg(id, loadOrg(id));
  return { ok: true, org: { id, name } };
}

/* ---------- registration / login ---------- */
function register(b) {
  const a = loadAuth();
  const org = orgOf(a, b.orgId);
  if (!org) return { error: 'Organization not found. Select one from the list.' };
  const uid = normId(b.userId);
  if (!uid) return { error: 'User ID required.' };
  if (findUser(a, uid)) return { error: 'This User ID or Email is already registered.' };
  if (String(b.password || '').length < 6) return { error: 'Password must be at least 6 characters.' };
  if (!validEmail(b.email)) return { error: 'Valid email required.' };
  if (!normName(b.name)) return { error: 'Name required.' };
  const salt = newSalt();
  const u = {
    id: 'u_' + Utilities.getUuid().slice(0, 8), orgId: org.id, userId: uid, email: String(b.email).trim(),
    name: normName(b.name), employeeId: String(b.employeeId || '').trim(), joinDate: String(b.joinDate || ''),
    designation: String(b.designation || '').trim(), contact: String(b.contact || '').trim(),
    role: 'VIEWER', status: 'pending', salt, hash: hashPass(b.password, salt),
    views: VIEW_PRESET.VIEWER, concerns: [], canEdit: false, canExport: true, canAdmin: false,
    createdAt: new Date().toISOString()
  };
  a.users.push(u);
  saveAuth(a);
  // Notify the organization's approved admins
  a.users.filter((x) => x.orgId === org.id && x.canAdmin && x.status === 'approved' && x.email).forEach((ad) => {
    MailApp.sendEmail(ad.email, `[${org.name}] New registration: ${u.name}`,
      `A new user has registered and is waiting for approval.\n\n` +
      `Name: ${u.name}\nUser ID: ${u.userId}\nEmployee ID: ${u.employeeId}\nDesignation: ${u.designation}\n` +
      `Joining date: ${u.joinDate}\nContact: ${u.contact}\nEmail: ${u.email}\n\n` +
      `Open the app > Settings > User Setup > Pending approvals to approve or reject.`);
  });
  return { ok: true, status: 'pending', message: 'Registration submitted. Wait for admin approval.' };
}

function login(b) {
  const a = loadAuth();
  const u = findUser(a, b.userId);
  if (!u || u.hash !== hashPass(b.password, u.salt)) return { error: 'Invalid User ID / Email or password.' };
  if (u.status === 'pending') return { error: 'Your registration is waiting for admin approval.' };
  if (u.status !== 'approved') return { error: 'Your access was not approved. Contact the admin.' };
  return { ok: true, token: startSession(u), user: publicUser(u), org: orgOf(a, u.orgId) };
}

function changePassword(b) {
  const u = sessionUser(b.token);
  if (u.hash !== hashPass(b.oldPassword, u.salt)) return { error: 'Current password is wrong.' };
  if (String(b.newPassword || '').length < 6) return { error: 'New password must be at least 6 characters.' };
  const a = loadAuth();
  const t = a.users.find((x) => x.id === u.id);
  t.salt = newSalt();
  t.hash = hashPass(b.newPassword, t.salt);
  saveAuth(a);
  return { ok: true };
}

function requestReset(b) {
  const a = loadAuth();
  const u = findUser(a, b.userId);
  // Same reply whether or not the user exists (no account enumeration)
  if (u && u.status === 'approved' && u.email) {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    u.resetHash = hashPass(code, u.salt);
    u.resetExp = Date.now() + RESET_SECONDS * 1000;
    saveAuth(a);
    MailApp.sendEmail(u.email, 'Bank Posting Analyzer: password reset code',
      `Your password reset code is: ${code}\nIt expires in 30 minutes. If you did not ask for this, ignore this email.`);
  }
  return { ok: true, message: 'If the account exists, a reset code was emailed.' };
}

function resetPassword(b) {
  const a = loadAuth();
  const u = findUser(a, b.userId);
  if (!u || !u.resetHash || Date.now() > (u.resetExp || 0)) return { error: 'Reset code expired or invalid.' };
  if (u.resetHash !== hashPass(b.code, u.salt)) return { error: 'Reset code is wrong.' };
  if (String(b.newPassword || '').length < 6) return { error: 'New password must be at least 6 characters.' };
  u.salt = newSalt();
  u.hash = hashPass(b.newPassword, u.salt);
  delete u.resetHash; delete u.resetExp;
  saveAuth(a);
  return { ok: true };
}

/* ---------- admin: users ---------- */
function pendingUsers(b) {
  const admin = requireAdmin(b);
  return { ok: true, users: loadAuth().users.filter((u) => u.orgId === admin.orgId && u.status === 'pending').map(publicUser) };
}
function listUsers(b) {
  const admin = requireAdmin(b);
  return { ok: true, users: loadAuth().users.filter((u) => u.orgId === admin.orgId).map(publicUser) };
}

function applyAccess(u, b) {
  const role = String(b.role || u.role || 'VIEWER').toUpperCase();
  if (!['ADMIN', 'OPERATOR', 'VIEWER'].includes(role)) throw new Error('Role must be ADMIN, OPERATOR or VIEWER.');
  u.role = role;
  u.canAdmin = role === 'ADMIN';
  u.canEdit = role !== 'VIEWER';
  u.canExport = true;
  if (role === 'ADMIN') {
    u.concerns = ['ALL'];
  } else {
    const src = Array.isArray(b.concerns) ? b.concerns : (u.concerns || []);
    const list = src.map(normName).filter((c) => c && c !== 'ALL');
    if (!list.length) throw new Error('Select at least one concern for this user.');
    u.concerns = list;
  }
  u.views = VIEW_PRESET[role];
}

function approveUser(b) {
  const admin = requireAdmin(b);
  const a = loadAuth();
  const u = a.users.find((x) => x.id === b.id && x.orgId === admin.orgId);
  if (!u) return { error: 'User not found.' };
  applyAccess(u, b);
  u.status = 'approved';
  u.approvedBy = admin.id;
  saveAuth(a);
  if (u.email) {
    MailApp.sendEmail(u.email, 'Your Bank Posting Analyzer access is approved',
      `Hello ${u.name},\n\nYour access has been approved.\n\nUser ID: ${u.userId}\n` +
      `Role: ${u.role}\nConcern: ${u.concerns.join(', ')}\n\n` +
      `Sign in with your User ID (or email) and the password you set during registration.\n` +
      `If you forgot the password, use "Forgot password" on the sign-in page.`);
  }
  return { ok: true, user: publicUser(u) };
}

function setUserStatus(b, status) {
  const admin = requireAdmin(b);
  const a = loadAuth();
  const u = a.users.find((x) => x.id === b.id && x.orgId === admin.orgId);
  if (!u) return { error: 'User not found.' };
  u.status = status;
  saveAuth(a);
  return { ok: true, user: publicUser(u) };
}

function updateUser(b) {
  const admin = requireAdmin(b);
  const a = loadAuth();
  const u = a.users.find((x) => x.id === b.id && x.orgId === admin.orgId);
  if (!u) return { error: 'User not found.' };
  if (u.id === admin.id && String(b.role || 'ADMIN').toUpperCase() !== 'ADMIN') return { error: 'You cannot remove your own admin role.' };
  applyAccess(u, b);
  saveAuth(a);
  return { ok: true, user: publicUser(u) };
}

function deleteUser(b) {
  const admin = requireAdmin(b);
  if (b.id === admin.id) return { error: 'You cannot delete your own account.' };
  const a = loadAuth();
  const before = a.users.length;
  a.users = a.users.filter((x) => !(x.id === b.id && x.orgId === admin.orgId));
  if (a.users.length === before) return { error: 'User not found.' };
  saveAuth(a);
  return { ok: true };
}

/* ---------- data: pull / push ---------- */
function allowedConcern(u) { return !(u.concerns || []).includes('ALL'); }
function concernOfLedger(org, ledger) {
  const k = normName(ledger);
  const bank = org.banks.find((b) => normName(b.ledger) === k);
  return bank && bank.concern ? normName(bank.concern) : 'UNASSIGNED';
}
function inScope(u, concern) {
  if (!allowedConcern(u)) return true;
  if (concern === 'UNASSIGNED') return true;
  return u.concerns.map(normName).includes(concern);
}

function pullOrg(b) {
  const u = sessionUser(b.token);
  const org = loadOrg(u.orgId);
  const ents = allowedConcern(u)
    ? org.entries.filter((r) => inScope(u, concernOfLedger(org, r.ledger)))
    : org.entries;
  return {
    ok: true, rev: org.rev, updatedAt: org.updatedAt, me: publicUser(u),
    data: { entries: ents, banks: org.banks, concerns: org.concerns, heads: org.heads, uploads: org.uploads,
      specialRules: org.specialRules, reconCorr: org.reconCorr, settings: org.settings }
  };
}

function entryKey(r) {
  const t = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().toUpperCase();
  const n = (v) => (Number(v) || 0).toFixed(2);
  return [t(r.date), t(r.ledger), t(r.ref), t(r.part), t(r.grp), t(r.narr), n(r.dr), n(r.cr)].join('|');
}

function applyOp(u, org, op, res) {
  const canWrite = u.canEdit || u.canAdmin;
  const canDelete = !!u.canAdmin;
  const deny = (msg) => { throw new Error(msg); };
  switch (op.type) {
    case 'entry.add': {
      if (!canWrite) deny('Read-only user.');
      const r = Object.assign({}, op.entry);
      if (!r.id) r.id = Utilities.getUuid();
      const c = concernOfLedger(org, r.ledger);
      if (!inScope(u, c)) deny('Concern not allowed for this user: ' + c);
      const keys = new Set(org.entries.map(entryKey));
      if (keys.has(entryKey(r))) { res.duplicates++; return; }
      org.entries.push(r);
      res.applied++;
      return;
    }
    case 'entry.update': {
      if (!canWrite) deny('Read-only user.');
      const r = org.entries.find((x) => x.id === op.id);
      if (!r) return;
      if (!inScope(u, concernOfLedger(org, r.ledger))) deny('Concern not allowed for this user.');
      Object.assign(r, op.patch || {});
      res.applied++;
      return;
    }
    case 'entry.delete': {
      if (!canDelete) deny('Only admin can delete.');
      const set = new Set(op.ids || []);
      const before = org.entries.length;
      org.entries = org.entries.filter((x) => !set.has(x.id));
      res.applied += before - org.entries.length;
      return;
    }
    case 'entry.clearBatch': {   // upload record remove, keep data
      if (!canDelete) deny('Only admin can remove uploads.');
      org.entries.forEach((r) => { if (r.batch === op.batch) delete r.batch; });
      res.applied++;
      return;
    }
    case 'bank.upsert': {
      if (!canWrite) deny('Read-only user.');
      const bk = Object.assign({}, op.bank);
      bk.ledger = normName(bk.ledger);
      const newConc = normName(bk.concern);
      if (newConc && !inScope(u, newConc)) deny('Concern not allowed for this user: ' + newConc);
      const i = org.banks.findIndex((x) => normName(x.ledger) === bk.ledger);
      const oldConc = i >= 0 ? normName(org.banks[i].concern) : '';
      if (i >= 0 && oldConc && !inScope(u, oldConc)) deny('You cannot edit a bank of another concern.');
      if (i >= 0) org.banks[i] = bk; else org.banks.push(bk);
      if (newConc && !org.concerns.map(normName).includes(newConc)) org.concerns.push(newConc);
      res.applied++;
      return;
    }
    case 'bank.delete': {
      if (!canDelete) deny('Only admin can delete.');
      org.banks = org.banks.filter((x) => normName(x.ledger) !== normName(op.ledger));
      res.applied++;
      return;
    }
    case 'concerns.set': {
      if (!u.canAdmin) deny('Only admin can change concerns.');
      org.concerns = (op.concerns || []).map(normName).filter(Boolean);
      res.applied++;
      return;
    }
    case 'heads.set':        if (!u.canAdmin) deny('Only admin can change heads.'); org.heads = op.heads || []; res.applied++; return;
    case 'rules.set':        if (!u.canAdmin) deny('Only admin can change rules.'); org.specialRules = op.specialRules || []; res.applied++; return;
    case 'settings.set':     if (!u.canAdmin) deny('Only admin can change settings.'); org.settings = op.settings || {}; res.applied++; return;
    case 'upload.add':       if (!canWrite) deny('Read-only user.'); org.uploads.push(op.record); res.applied++; return;
    case 'upload.remove':    if (!canDelete) deny('Only admin can remove uploads.'); org.uploads = org.uploads.filter((x) => x.id !== op.id); res.applied++; return;
    default:
      res.rejected.push({ type: op.type, reason: 'Unknown op' });
  }
}

function pushOps(b) {
  const u = sessionUser(b.token);
  if (!(u.canEdit || u.canAdmin)) return { error: 'Read-only user. Viewer cannot change data.' };
  const org = loadOrg(u.orgId);
  const res = { applied: 0, duplicates: 0, rejected: [] };
  (b.ops || []).forEach((op) => {
    try { applyOp(u, org, op, res); }
    catch (err) { res.rejected.push({ type: op.type, reason: String(err.message || err) }); }
  });
  org.rev = (org.rev || 0) + 1;
  org.updatedAt = new Date().toISOString();
  saveOrg(u.orgId, org);
  return { ok: true, rev: org.rev, updatedAt: org.updatedAt, applied: res.applied, duplicates: res.duplicates, rejected: res.rejected };
}
