import crypto from 'node:crypto';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORTAL_DIR = path.resolve(__dirname, 'portal');
const DATA_DIR = path.resolve(PORTAL_DIR, 'data');
const UPLOADS_DIR = path.resolve(PORTAL_DIR, 'uploads');
const ALLOWED_APPS = new Map([
  ['ovaai', 'OvaAI'],
  ['minimids', 'Minimids'],
]);
const MAX_APK_BYTES = 100 * 1024 * 1024;
const ALLOWED_EVENTS = new Set([
  'page_view',
  'director_share',
  'enquiry_whatsapp',
  'enquiry_email',
  'product_click',
]);
const ALLOWED_DEVICES = new Set(['Desktop', 'Mobile', 'Tablet']);
const ALLOWED_ROLES = new Set(['admin', 'editor', 'viewer']);
const USERNAME_RE = /^[a-zA-Z0-9._-]{2,40}$/;
const VERSION_RE = /^[a-zA-Z0-9._+-]{1,32}$/;
const SESSION_SECRET = process.env.ANALYTICS_SESSION_SECRET && process.env.ANALYTICS_SESSION_SECRET.trim()
  ? process.env.ANALYTICS_SESSION_SECRET.trim()
  : crypto.randomBytes(32).toString('hex');

const loginAttempts = new Map();

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function ensureUploadsDir() {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function resolveDataFile(name) {
  const target = path.resolve(DATA_DIR, name);
  if (!target.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid data file path');
  }
  return target;
}

function resolveApkFile(appId) {
  if (!ALLOWED_APPS.has(appId)) {
    return null;
  }
  const target = path.resolve(UPLOADS_DIR, `${appId}.apk`);
  if (!target.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return target;
}

function hasZipApkSignatureBuffer(buf) {
  return Buffer.isBuffer(buf)
    && buf.length >= 4
    && buf.length <= MAX_APK_BYTES
    && buf[0] === 0x50
    && buf[1] === 0x4b
    && buf[2] === 0x03
    && buf[3] === 0x04;
}

function validApkFileOnDisk(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) {
      return false;
    }
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 4 || stat.size > MAX_APK_BYTES) {
      return false;
    }
    const fd = fs.openSync(filePath, 'r');
    const head = Buffer.alloc(4);
    const bytesRead = fs.readSync(fd, head, 0, 4, 0);
    fs.closeSync(fd);
    return bytesRead === 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
  } catch {
    return false;
  }
}

function readApksMetadata() {
  const data = readJsonFile('apks.json', {});
  const rawApps = data && typeof data.apps === 'object' && data.apps ? data.apps : {};
  const result = {};
  for (const [appId, appName] of ALLOWED_APPS.entries()) {
    const entry = rawApps[appId];
    const apkPath = resolveApkFile(appId);
    if (entry && typeof entry === 'object' && apkPath && validApkFileOnDisk(apkPath)) {
      const stat = fs.statSync(apkPath);
      result[appId] = {
        id: appId,
        name: appName,
        version: cleanText(entry.version || '1.0.0', 32) || '1.0.0',
        notes: cleanMultiline(entry.notes || '', 300),
        sizeBytes: stat.size,
        originalName: cleanText(entry.originalName || `${appId}.apk`, 100),
        uploadedBy: cleanText(entry.uploadedBy || 'Admin', 80),
        updatedAt: String(entry.updatedAt || new Date().toISOString()),
      };
    } else {
      result[appId] = null;
    }
  }
  return result;
}

function saveApksMetadata(apps) {
  writeJsonFile('apks.json', { apps });
}

function buildPublicApksPayload() {
  const stored = readApksMetadata();
  const publicApps = {};
  for (const [appId, appName] of ALLOWED_APPS.entries()) {
    const item = stored[appId];
    if (item) {
      const safeVer = String(item.version || '').replace(/[^A-Za-z0-9._-]/g, '');
      publicApps[appId] = {
        id: appId,
        name: appName,
        version: item.version,
        notes: item.notes,
        sizeBytes: item.sizeBytes,
        updatedAt: item.updatedAt,
        downloadUrl: `/portal/download.php?app=${appId}`,
        downloadFilename: `silabs-${appId}${safeVer ? `-v${safeVer}` : ''}.apk`,
      };
    } else {
      publicApps[appId] = null;
    }
  }
  return { apps: publicApps };
}

function cleanText(value, maxLen = 120) {
  return String(value ?? '')
    .replace(/[\x00-\x1F\x7F]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanMultiline(value, maxLen = 600) {
  return String(value ?? '')
    .replace(/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function defaultAnalytics() {
  return {
    totals: {
      page_view: 0,
      director_share: 0,
      enquiry_whatsapp: 0,
      enquiry_email: 0,
      product_click: 0,
    },
    daily: {},
    directors: {},
    products: {},
    services: {},
    referrers: {},
    devices: {},
    paths: {},
    recent: [],
    updatedAt: new Date().toISOString(),
  };
}

function readJsonFile(filename, fallback) {
  try {
    const filePath = resolveDataFile(filename);
    if (!fs.existsSync(filePath)) {
      return fallback;
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonFile(filename, data) {
  ensureDataDir();
  const filePath = resolveDataFile(filename);
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

function getEnvPassword() {
  return typeof process.env.ANALYTICS_ADMIN_PASSWORD === 'string'
    ? process.env.ANALYTICS_ADMIN_PASSWORD.trim()
    : '';
}

function getEnvUsername() {
  const raw = typeof process.env.ANALYTICS_ADMIN_USER === 'string'
    ? cleanText(process.env.ANALYTICS_ADMIN_USER, 60)
    : '';
  return raw || 'admin';
}

function readUsers() {
  const data = readJsonFile('users.json', {});
  let users = Array.isArray(data.users) ? data.users : [];
  if (users.length === 0) {
    const legacy = readJsonFile('admin.json', null);
    if (legacy && typeof legacy.username === 'string' && typeof legacy.passwordHash === 'string') {
      users = [{
        id: `usr_${crypto.randomBytes(6).toString('hex')}`,
        username: cleanText(legacy.username, 40),
        displayName: cleanText(legacy.username, 80),
        role: 'admin',
        active: true,
        passwordHash: legacy.passwordHash,
        createdAt: legacy.createdAt || new Date().toISOString(),
      }];
      writeJsonFile('users.json', { users });
    }
  }
  return users;
}

function saveUsers(users) {
  writeJsonFile('users.json', { users });
}

function sanitizePublicUser(u) {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName || u.username,
    role: ALLOWED_ROLES.has(u.role) ? u.role : 'viewer',
    active: Boolean(u.active),
    createdAt: u.createdAt || '',
  };
}

function isPortalConfigured() {
  return Boolean(getEnvPassword()) || readUsers().length > 0;
}

function hashPassword(password) {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(`${salt}:${derived.toString('hex')}`);
    });
  });
}

function verifyScryptHash(password, stored) {
  return new Promise((resolve) => {
    const parts = String(stored || '').split(':');
    if (parts.length !== 2) {
      resolve(false);
      return;
    }
    const [salt, expectedHex] = parts;
    const expected = Buffer.from(expectedHex, 'hex');
    crypto.scrypt(password, salt, 64, (err, derived) => {
      if (err || derived.length !== expected.length) {
        resolve(false);
        return;
      }
      resolve(crypto.timingSafeEqual(derived, expected));
    });
  });
}

function constantTimeStringMatch(a, b) {
  const digestA = crypto.createHash('sha256').update(String(a)).digest();
  const digestB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

async function authenticateUser(username, password) {
  const cleanUser = cleanText(username, 60);
  const envPass = getEnvPassword();
  if (envPass) {
    const expectedUser = getEnvUsername();
    if (
      constantTimeStringMatch(cleanUser.toLowerCase(), expectedUser.toLowerCase()) &&
      constantTimeStringMatch(password, envPass)
    ) {
      return {
        id: 'env-admin',
        username: expectedUser,
        displayName: 'Workspace Administrator',
        role: 'admin',
        active: true,
        envManaged: true,
      };
    }
  }

  for (const user of readUsers()) {
    if (!user.active) {
      continue;
    }
    if (constantTimeStringMatch(cleanUser.toLowerCase(), String(user.username || '').toLowerCase())) {
      const ok = await verifyScryptHash(password, user.passwordHash);
      if (ok) {
        return {
          ...sanitizePublicUser(user),
          envManaged: false,
        };
      }
    }
  }
  return null;
}

function signToken(user) {
  const payload = Buffer.from(JSON.stringify({
    uid: user.id,
    sub: user.username,
    role: user.role,
    exp: Date.now() + 8 * 3600 * 1000,
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyBearerUser(req) {
  const header = req.get('authorization') || '';
  if (!header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
  if (!constantTimeStringMatch(sigB64, expectedSig)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.uid !== 'string' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    if (parsed.uid === 'env-admin' && getEnvPassword()) {
      return {
        id: 'env-admin',
        username: getEnvUsername(),
        displayName: 'Workspace Administrator',
        role: 'admin',
        active: true,
        envManaged: true,
      };
    }
    const found = readUsers().find((u) => u.id === parsed.uid && Boolean(u.active));
    if (!found) {
      return null;
    }
    return {
      ...sanitizePublicUser(found),
      envManaged: false,
    };
  } catch {
    return null;
  }
}

function readNotices() {
  const data = readJsonFile('notices.json', null);
  if (data && Array.isArray(data.notices)) {
    return data.notices;
  }
  return [{
    id: 'ntc_welcome',
    title: 'Silabs Workspace & Board Portal Live',
    body: 'Shareable director cards point to https://silabs.com.ng/#director-* and first-party analytics record visits, shares, and enquiries automatically.',
    category: 'Governance',
    author: 'System',
    createdAt: new Date().toISOString(),
  }];
}

function saveNotices(notices) {
  writeJsonFile('notices.json', { notices: notices.slice(0, 50) });
}

function recordAnalyticsEvent(payload) {
  if (!payload || typeof payload !== 'object') {
    return;
  }
  const type = typeof payload.type === 'string' ? payload.type : '';
  if (!ALLOWED_EVENTS.has(type)) {
    return;
  }

  const label = cleanText(payload.label, 120);
  const evtPath = cleanText(payload.path, 120) || '/';
  const referrer = cleanText(payload.referrer, 120) || 'Direct';
  const rawDevice = cleanText(payload.device, 24);
  const device = ALLOWED_DEVICES.has(rawDevice) ? rawDevice : 'Desktop';

  const data = readJsonFile('analytics.json', defaultAnalytics());
  if (!data.totals || typeof data.totals !== 'object') {
    data.totals = defaultAnalytics().totals;
  }
  for (const key of ALLOWED_EVENTS) {
    data.totals[key] = Number(data.totals[key] || 0);
  }

  const today = new Date().toISOString().slice(0, 10);
  data.daily = data.daily && typeof data.daily === 'object' ? data.daily : {};
  if (!data.daily[today] || typeof data.daily[today] !== 'object') {
    data.daily[today] = { page_view: 0, director_share: 0, enquiries: 0, product_click: 0 };
  }

  data.totals[type] += 1;

  if (type === 'page_view') {
    data.daily[today].page_view += 1;
    data.paths = data.paths || {};
    data.referrers = data.referrers || {};
    data.devices = data.devices || {};
    data.paths[evtPath] = Number(data.paths[evtPath] || 0) + 1;
    data.referrers[referrer] = Number(data.referrers[referrer] || 0) + 1;
    data.devices[device] = Number(data.devices[device] || 0) + 1;
  } else if (type === 'director_share') {
    data.daily[today].director_share += 1;
    if (label) {
      data.directors = data.directors || {};
      data.directors[label] = Number(data.directors[label] || 0) + 1;
    }
  } else if (type === 'product_click') {
    data.daily[today].product_click += 1;
    if (label) {
      data.products = data.products || {};
      data.products[label] = Number(data.products[label] || 0) + 1;
    }
  } else if (type === 'enquiry_whatsapp' || type === 'enquiry_email') {
    data.daily[today].enquiries += 1;
    if (label) {
      data.services = data.services || {};
      data.services[label] = Number(data.services[label] || 0) + 1;
    }
  }

  const dayKeys = Object.keys(data.daily).sort();
  if (dayKeys.length > 60) {
    for (const staleKey of dayKeys.slice(0, dayKeys.length - 60)) {
      delete data.daily[staleKey];
    }
  }

  const recent = Array.isArray(data.recent) ? data.recent : [];
  recent.unshift({
    type,
    label: label || evtPath,
    device,
    referrer,
    timestamp: new Date().toISOString(),
  });
  data.recent = recent.slice(0, 40);
  data.updatedAt = new Date().toISOString();

  writeJsonFile('analytics.json', data);
}

function buildDashboardPayload(data) {
  const days14 = [];
  let views7 = 0;
  const now = Date.now();
  for (let i = 13; i >= 0; i -= 1) {
    const date = new Date(now - i * 86400000).toISOString().slice(0, 10);
    const bucket = (data.daily && data.daily[date]) || {};
    const views = Number(bucket.page_view || 0);
    if (i < 7) {
      views7 += views;
    }
    days14.push({
      date,
      views,
      shares: Number(bucket.director_share || 0),
      enquiries: Number(bucket.enquiries || 0),
      products: Number(bucket.product_click || 0),
    });
  }
  return {
    totals: data.totals || defaultAnalytics().totals,
    views7,
    days14,
    directors: data.directors || {},
    products: data.products || {},
    services: data.services || {},
    referrers: data.referrers || {},
    devices: data.devices || {},
    recent: Array.isArray(data.recent) ? data.recent : [],
    updatedAt: data.updatedAt || new Date().toISOString(),
  };
}

function isRateLimited(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now - entry.windowStart > 900000) {
    return false;
  }
  return entry.count >= 10;
}

function recordFailedAttempt(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now - entry.windowStart > 900000) {
    loginAttempts.set(ip, { count: 1, windowStart: now });
  } else {
    entry.count += 1;
  }
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '16kb' }));
app.use(express.text({ limit: '16kb', type: 'text/plain' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  if (req.path.startsWith('/assets/')) {
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
  }
  next();
});

app.get(['/portal', '/portal/', '/portal/index.php'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(PORTAL_DIR, 'portal.html'));
});

app.post(['/portal/track.php', '/api/analytics/track'], (req, res) => {
  let payload = req.body;
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload);
    } catch {
      return res.status(400).end();
    }
  }
  if (!payload || typeof payload !== 'object') {
    return res.status(400).end();
  }
  recordAnalyticsEvent(payload);
  return res.status(204).end();
});

app.get('/api/portal/status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    configured: isPortalConfigured(),
    envManaged: Boolean(getEnvPassword()),
    defaultUser: getEnvPassword() ? getEnvUsername() : 'admin',
    domain: 'https://silabs.com.ng',
  });
});

app.post('/api/portal/setup', async (req, res) => {
  if (isPortalConfigured()) {
    return res.status(409).json({ error: 'Workspace administrator is already configured.' });
  }
  const displayName = cleanText(req.body?.displayName, 80);
  const username = cleanText(req.body?.username, 40);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const confirm = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '';

  if (!USERNAME_RE.test(username)) {
    return res.status(400).json({ error: 'Username must be 2–40 characters (letters, numbers, ., _, -).' });
  }
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: 'Choose a password between 8 and 128 characters.' });
  }
  if (!constantTimeStringMatch(password, confirm)) {
    return res.status(400).json({ error: 'Passwords do not match.' });
  }

  const passwordHash = await hashPassword(password);
  const newUser = {
    id: `usr_${crypto.randomBytes(6).toString('hex')}`,
    username,
    displayName: displayName || username,
    role: 'admin',
    active: true,
    passwordHash,
    createdAt: new Date().toISOString(),
  };
  saveUsers([newUser]);

  const publicUser = { ...sanitizePublicUser(newUser), envManaged: false };
  return res.status(201).json({
    token: signToken(publicUser),
    user: publicUser,
  });
});

app.post('/api/portal/login', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (isRateLimited(ip)) {
    return res.status(429).json({ error: 'Too many sign-in attempts. Please wait a few minutes.' });
  }
  if (!isPortalConfigured()) {
    return res.status(400).json({ error: 'Workspace admin account has not been set up yet.' });
  }

  const username = cleanText(req.body?.username, 60);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const user = await authenticateUser(username, password);
  if (!user) {
    recordFailedAttempt(ip);
    return res.status(401).json({ error: 'Invalid credentials or disabled account.' });
  }

  loginAttempts.delete(ip);
  return res.json({
    token: signToken(user),
    user,
  });
});

app.get('/api/portal/analytics', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = verifyBearerUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  const data = readJsonFile('analytics.json', defaultAnalytics());
  return res.json(buildDashboardPayload(data));
});

app.post('/api/portal/analytics/reset', (req, res) => {
  const user = verifyBearerUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (user.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator permission required.' });
  }
  writeJsonFile('analytics.json', defaultAnalytics());
  return res.json({ ok: true });
});

app.get('/api/portal/notices', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = verifyBearerUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  return res.json({ notices: readNotices() });
});

app.post('/api/portal/notices', (req, res) => {
  const user = verifyBearerUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (user.role !== 'admin' && user.role !== 'editor') {
    return res.status(403).json({ error: 'Editor or Administrator permission required.' });
  }
  const title = cleanText(req.body?.title, 100);
  const body = cleanMultiline(req.body?.body, 600);
  const category = cleanText(req.body?.category, 30) || 'General';
  if (title.length < 3 || body.length < 5) {
    return res.status(400).json({ error: 'Provide a notice title and message.' });
  }
  const notices = readNotices();
  notices.unshift({
    id: `ntc_${crypto.randomBytes(5).toString('hex')}`,
    title,
    body,
    category,
    author: user.displayName || user.username,
    createdAt: new Date().toISOString(),
  });
  saveNotices(notices);
  return res.status(201).json({ ok: true });
});

app.delete('/api/portal/notices/:id', (req, res) => {
  const user = verifyBearerUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (user.role !== 'admin' && user.role !== 'editor') {
    return res.status(403).json({ error: 'Editor or Administrator permission required.' });
  }
  const targetId = cleanText(req.params.id, 40);
  const nextNotices = readNotices().filter((n) => n.id !== targetId);
  saveNotices(nextNotices);
  return res.json({ ok: true });
});

app.get('/api/portal/users', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const user = verifyBearerUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (user.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator permission required.' });
  }
  return res.json({ users: readUsers().map(sanitizePublicUser) });
});

app.post('/api/portal/users', async (req, res) => {
  const currentUser = verifyBearerUser(req);
  if (!currentUser) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (currentUser.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator permission required.' });
  }

  const displayName = cleanText(req.body?.displayName, 80);
  const username = cleanText(req.body?.username, 40);
  const role = typeof req.body?.role === 'string' ? req.body.role : 'viewer';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!USERNAME_RE.test(username)) {
    return res.status(400).json({ error: 'Username must be 2–40 characters (letters, numbers, ., _, -).' });
  }
  if (displayName.length < 2) {
    return res.status(400).json({ error: 'Display name must be at least 2 characters.' });
  }
  if (!ALLOWED_ROLES.has(role)) {
    return res.status(400).json({ error: 'Invalid role selected.' });
  }
  if (password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: 'Password must be 8–128 characters.' });
  }

  const users = readUsers();
  const collision = users.some((u) => String(u.username || '').toLowerCase() === username.toLowerCase()) ||
    (Boolean(getEnvPassword()) && getEnvUsername().toLowerCase() === username.toLowerCase());
  if (collision) {
    return res.status(409).json({ error: 'A user with that username already exists.' });
  }

  const passwordHash = await hashPassword(password);
  const newUser = {
    id: `usr_${crypto.randomBytes(6).toString('hex')}`,
    username,
    displayName,
    role,
    active: true,
    passwordHash,
    createdAt: new Date().toISOString(),
  };
  users.push(newUser);
  saveUsers(users);
  return res.status(201).json({ user: sanitizePublicUser(newUser) });
});

app.patch('/api/portal/users/:id', async (req, res) => {
  const currentUser = verifyBearerUser(req);
  if (!currentUser) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (currentUser.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator permission required.' });
  }

  const targetId = cleanText(req.params.id, 40);
  const users = readUsers();
  const idx = users.findIndex((u) => u.id === targetId);
  if (idx === -1) {
    return res.status(404).json({ error: 'User not found.' });
  }

  const target = users[idx];
  const nextRole = typeof req.body?.role === 'string' ? req.body.role : target.role;
  const nextActive = typeof req.body?.active === 'boolean' ? req.body.active : Boolean(target.active);
  const nextPassword = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!ALLOWED_ROLES.has(nextRole)) {
    return res.status(400).json({ error: 'Invalid role selected.' });
  }
  if (targetId === currentUser.id && (!nextActive || nextRole !== 'admin')) {
    return res.status(400).json({ error: 'You cannot disable or demote your own active admin account.' });
  }

  const activeAdmins = users.filter((u) => u.role === 'admin' && Boolean(u.active)).length;
  const wasActiveAdmin = target.role === 'admin' && Boolean(target.active);
  if (wasActiveAdmin && (!nextActive || nextRole !== 'admin') && activeAdmins <= 1 && !getEnvPassword()) {
    return res.status(400).json({ error: 'At least one active administrator account is required.' });
  }

  if (nextPassword !== '') {
    if (nextPassword.length < 8 || nextPassword.length > 128) {
      return res.status(400).json({ error: 'New password must be 8–128 characters.' });
    }
    target.passwordHash = await hashPassword(nextPassword);
  }

  target.role = nextRole;
  target.active = nextActive;
  users[idx] = target;
  saveUsers(users);
  return res.json({ user: sanitizePublicUser(target) });
});

app.delete('/api/portal/users/:id', (req, res) => {
  const currentUser = verifyBearerUser(req);
  if (!currentUser) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (currentUser.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator permission required.' });
  }

  const targetId = cleanText(req.params.id, 40);
  if (targetId === currentUser.id) {
    return res.status(400).json({ error: 'You cannot delete your own account while signed in.' });
  }

  const users = readUsers();
  const target = users.find((u) => u.id === targetId);
  if (!target) {
    return res.status(404).json({ error: 'User not found.' });
  }

  const activeAdmins = users.filter((u) => u.role === 'admin' && Boolean(u.active)).length;
  if (target.role === 'admin' && Boolean(target.active) && activeAdmins <= 1 && !getEnvPassword()) {
    return res.status(400).json({ error: 'Cannot delete the last active administrator.' });
  }

  saveUsers(users.filter((u) => u.id !== targetId));
  return res.json({ ok: true });
});

app.get(['/portal/apks.php', '/api/portal/apks'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return res.json(buildPublicApksPayload());
});

app.get('/portal/download.php', (req, res) => {
  const appId = cleanText(String(req.query?.app || '').toLowerCase(), 24);
  const apkPath = resolveApkFile(appId);
  const stored = readApksMetadata();
  const entry = stored[appId];

  if (!apkPath || !entry || !validApkFileOnDisk(apkPath)) {
    return res.status(404).type('text/plain').send('APK package not uploaded yet.');
  }

  const safeVer = String(entry.version || '').replace(/[^A-Za-z0-9._-]/g, '');
  const downloadName = `silabs-${appId}${safeVer ? `-v${safeVer}` : ''}.apk`;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
  return res.sendFile(apkPath);
});

app.post(
  '/api/portal/apks/upload',
  express.raw({
    type: ['application/vnd.android.package-archive', 'application/octet-stream'],
    limit: '100mb',
  }),
  (req, res) => {
    const currentUser = verifyBearerUser(req);
    if (!currentUser) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (currentUser.role !== 'admin') {
      return res.status(403).json({ error: 'Administrator permission required.' });
    }

    const appId = cleanText(String(req.get('x-app-id') || '').toLowerCase(), 24);
    const rawVersion = cleanText(req.get('x-app-version') || '1.0.0', 32);
    const version = VERSION_RE.test(rawVersion) ? rawVersion : '1.0.0';
    let notes = '';
    try {
      notes = cleanMultiline(decodeURIComponent(req.get('x-app-notes') || ''), 300);
    } catch {
      notes = cleanMultiline(req.get('x-app-notes') || '', 300);
    }
    let origName = '';
    try {
      origName = cleanText(decodeURIComponent(req.get('x-original-filename') || ''), 100);
    } catch {
      origName = cleanText(req.get('x-original-filename') || '', 100);
    }

    if (!ALLOWED_APPS.has(appId)) {
      return res.status(400).json({ error: 'Select either OvaAI or Minimids.' });
    }
    if (!origName.toLowerCase().endsWith('.apk')) {
      return res.status(400).json({ error: 'Only .apk Android installer packages are permitted.' });
    }
    if (!hasZipApkSignatureBuffer(req.body)) {
      return res.status(400).json({ error: 'Invalid APK archive signature or file exceeds 100 MB.' });
    }

    ensureUploadsDir();
    const destPath = resolveApkFile(appId);
    const tmpPath = `${destPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, req.body, { mode: 0o640 });
    fs.renameSync(tmpPath, destPath);

    const apks = readApksMetadata();
    apks[appId] = {
      id: appId,
      name: ALLOWED_APPS.get(appId),
      version,
      notes,
      sizeBytes: req.body.length,
      originalName: origName,
      uploadedBy: currentUser.displayName || currentUser.username,
      updatedAt: new Date().toISOString(),
    };
    saveApksMetadata(apks);

    return res.status(201).json({
      app: apks[appId],
      public: buildPublicApksPayload().apps[appId],
    });
  },
);

app.delete('/api/portal/apks/:app', (req, res) => {
  const currentUser = verifyBearerUser(req);
  if (!currentUser) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (currentUser.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator permission required.' });
  }

  const appId = cleanText(String(req.params.app || '').toLowerCase(), 24);
  const apkPath = resolveApkFile(appId);
  if (!apkPath) {
    return res.status(404).json({ error: 'Unknown application.' });
  }
  if (fs.existsSync(apkPath)) {
    fs.unlinkSync(apkPath);
  }
  const apks = readApksMetadata();
  apks[appId] = null;
  saveApksMetadata(apks);
  return res.json({ ok: true });
});

app.use((req, res, next) => {
  const blockedPrefixes = [
    '/node_modules',
    '/tests',
    '/portal/data',
    '/portal/uploads',
    '/server.js',
    '/package.json',
    '/package-lock.json',
    '/bun.lock',
    '/.env',
    '/.htaccess',
  ];
  if (
    req.path.endsWith('.php') ||
    blockedPrefixes.some((prefix) => req.path === prefix || req.path.startsWith(`${prefix}/`))
  ) {
    return res.status(404).send('Not found');
  }
  next();
});

app.use(express.static(__dirname, {
  dotfiles: 'ignore',
  extensions: ['html'],
}));

app.use(express.static(path.join(__dirname, 'public'), {
  dotfiles: 'ignore',
}));

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Silabs static server listening on http://${HOST}:${PORT}`);
});
