'use strict';
const { app, BrowserWindow, ipcMain, safeStorage, shell, dialog, clipboard, Tray, Menu, Notification, screen } = require('electron');
const http = require('http');
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { spawn, execFileSync } = require('child_process');
const fsSync = require('fs');
const { TikTokShopClient } = require('./tiktok-shop-api.cjs');
const license = require('./gumballz-license.cjs');
const updateCheck = require('./update-check.cjs');
const csvImport = require('./csv-import.cjs');
const aiCaption = require('./ai-caption.cjs');
const { normalizeProxyUri, configureProxy } = require('./proxy-dispatcher.cjs');

const CALLBACK_PORT = 42879;
const GLOBAL_WORKERS = 10;
const TICK_MS = 3000;
let win, activationWindow, callbackServer, db, dbPath;
let tray = null;
let appQuitting = false;
const oauthStates = new Map();
const allocatedChromeSlots = new Set();
const loginWatchers = new Map(); // slot -> timer: theo dõi đăng nhập TikTok qua CDP
let schedulerTimer = null;

// Chỉ cho chạy 1 bản app cùng lúc: bản thứ 2 tự thoát để không tranh cổng
// ủy quyền 42879 và file dữ liệu với bản đang chạy (bản cũ còn nằm dưới
// khay hệ thống mà mở thêm bản mới là trường hợp hay gặp nhất).
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) { app.quit(); }
app.on('second-instance', () => {
  if (activationWindow && !activationWindow.isDestroyed()) { activationWindow.show(); activationWindow.focus(); return; }
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
});
let licenseTimer = null;
let licenseExpiredNotified = false;
let managerStarted = false;
let saveChain = Promise.resolve();
const activeJobs = new Set();
const activeAccounts = new Set();

function protect(value) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows credential encryption is unavailable; refusing to save TikTok credentials.');
  return safeStorage.encryptString(JSON.stringify(value)).toString('base64');
}
function unprotect(value) {
  if (!value || !safeStorage.isEncryptionAvailable()) return null;
  return JSON.parse(safeStorage.decryptString(Buffer.from(value, 'base64')));
}
async function saveDb() {
  const snapshot = JSON.stringify(db, null, 2);
  saveChain = saveChain.then(async () => {
    const temp = dbPath + '.tmp';
    await fs.writeFile(temp, snapshot, 'utf8');
    await fs.rename(temp, dbPath);
  });
  return saveChain;
}
async function loadDb() {
  try { db = JSON.parse(await fs.readFile(dbPath, 'utf8')); }
  catch { db = { settings: {}, accounts: [], jobs: [] }; }
  db.settings ||= {}; db.accounts ||= []; db.jobs ||= []; db.prechecks ||= [];
  for (const job of db.jobs) if (['uploading','prechecking','publishing'].includes(job.status)) { job.status = job.publishAttempted ? 'needs_review' : 'paused'; job.message = 'App closed while this task was running; inspect TikTok Shop before retrying.'; }
  await saveDb();
}
function safeAccount(account) { return { id: account.id, openId: account.openId, name: account.name || account.openId, scopes: account.scopes || [], connectedAt: account.connectedAt, status: account.status || 'connected', chromeProfile: account.chromeProfile || '' }; }
function apiFor(account) {
  const settings = db.settings;
  const token = unprotect(account.tokenCipher);
  const secret = unprotect(settings.secretCipher);
  if (!settings.appKey || !secret?.appSecret || !token?.access_token) throw new Error('Set the TikTok Shop App Key/Secret and connect a creator account first.');
  return { client: new TikTokShopClient({ appKey: settings.appKey, appSecret: secret.appSecret, accessToken: token.access_token }), token };
}
async function persistToken(account, token) { account.tokenCipher = protect(token); account.scopes = token.granted_scopes || account.scopes || []; account.tokenExpiresAt = Date.now() + Number(token.access_token_expire_in || 86400) * 1000; await saveDb(); }
async function ensureFreshToken(account) {
  const { token } = apiFor(account);
  if (account.tokenExpiresAt && Date.now() < account.tokenExpiresAt - 60000) return;
  const secret = unprotect(db.settings.secretCipher)?.appSecret;
  const refreshed = await TikTokShopClient.refreshToken(db.settings.appKey, secret, token.refresh_token);
  await persistToken(account, { ...token, ...refreshed });
}
function client(account) { return apiFor(account).client; }
function updateJob(id, values) { const job = db.jobs.find(item => item.id === id); if (!job) return; Object.assign(job, values, { updatedAt: Date.now() }); saveDb().catch(console.error); sendSnapshot(); }
function sendSnapshot() { if (win && !win.isDestroyed()) win.webContents.send('data:changed', snapshot()); }
function pushToast(message) { if (win && !win.isDestroyed()) win.webContents.send('toast:push', message); }
function snapshot() { const lic = license.checkSavedLicense(app.getPath('userData')); return { settings: { appKey: db.settings.appKey || '', configured: Boolean(db.settings.appKey && db.settings.secretCipher), proxyConfigured: Boolean(db.settings.proxyEnabled), autoStart: db.settings.autoStart !== false, aiProvider: db.settings.aiProvider || 'gemini', aiModel: db.settings.aiModel || 'gemini-2.0-flash', aiBaseUrl: db.settings.aiBaseUrl || '', aiConfigured: Boolean(db.settings.aiKeyCipher), pendingChromeProfiles: normalizePending(db.settings.pendingChromeProfiles), browser: getBrowserExe(), callbackOk: !callbackServerError, callbackError: callbackServerError || '' }, accounts: db.accounts.map(safeAccount), jobs: [...db.jobs].sort((a,b)=>Number(b.createdAt)-Number(a.createdAt)), license: { valid: Boolean(lic.valid), plan: lic.plan || '', expiresAt: lic.expiresAt || 0 } }; }
function notify(title, body) {
  try { if (Notification.isSupported()) new Notification({ title, body }).show(); } catch (_e) { /* thông báo là phụ, không được làm hỏng lịch đăng */ }
}
// Key dùng thử tự hết hạn ngay cả khi app đang chạy: kiểm tra lại mỗi
// 30 giây, hết hạn thì dừng lịch đăng, khóa cửa sổ chính và quay về màn
// nhập key. Key nhập lại được thì manager chạy tiếp bình thường.
function enforceLicense() {
  const status = license.checkSavedLicense(app.getPath('userData'));
  if (status.valid) return true;
  if (licenseExpiredNotified) return false;
  licenseExpiredNotified = true;
  if (schedulerTimer) { clearInterval(schedulerTimer); schedulerTimer = null; }
  if (licenseTimer) { clearInterval(licenseTimer); licenseTimer = null; }
  managerStarted = false;
  if (callbackServer) { try { callbackServer.close(); } catch (_e) { /* bỏ qua */ } callbackServer = null; }
  notify('Cần kích hoạt lại', status.reason || 'Key đã hết hạn.');
  (async () => {
    if (win && !win.isDestroyed()) {
      try { await dialog.showMessageBox(win, { type: 'warning', title: 'Key đã hết hạn', message: status.reason || 'Key đã hết hạn. Nhập key mới để tiếp tục dùng app.', buttons: ['Nhập key'] }); } catch (_e) { /* bỏ qua */ }
      if (win && !win.isDestroyed()) { const old = win; win = null; old.destroy(); }
    }
    createActivationWindow();
  })().catch(console.error);
  return false;
}
// Icon khay hệ thống + menu chuột phải. Bấm icon thì mở lại cửa sổ chính.
function createTray() {
  if (tray && !tray.isDestroyed()) return;
  const iconPath = path.join(__dirname, 'assets', 'gumballz-ai-logo.png');
  if (!fsSync.existsSync(iconPath)) return;
  tray = new Tray(iconPath);
  tray.setToolTip('GumballZ TikTok Shop Manager — đang chạy ẩn để đăng đúng lịch');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Mở GumballZ TikTok Shop Manager', click: () => { if (win && !win.isDestroyed()) { win.show(); win.focus(); } } },
    { label: 'Kiểm tra cập nhật', click: () => promptForUpdate(true).catch(console.error) },
    { type: 'separator' },
    { label: 'Thoát', click: () => { appQuitting = true; app.quit(); } }
  ]));
  tray.on('click', () => { if (win && !win.isDestroyed()) { win.show(); win.focus(); } });
}
async function createQuotaLimitedPrecheck(api, accountId, job) {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  db.prechecks = db.prechecks.filter(record => Number(record.at) >= cutoff);
  const used = db.prechecks.filter(record => record.accountId === accountId).length;
  if (used >= 50) throw new Error('Creator reached the app safety cap of 50 prechecks in the last 24 hours. Retry after quota refresh.');
  const result = await api.createPrecheck(job.fileId, job.productId, job.anchorTitle);
  db.prechecks.push({ accountId, jobId: job.id, at: Date.now() });
  await saveDb();
  return result;
}async function listProductsFor(account) {
  await ensureFreshToken(account);
  const result = await client(account).listShowcaseProducts();
  return Array.isArray(result) ? result : (result.products || []);
}
// Kiểm tra + dựng 1 job từ dữ liệu đã có (dùng chung cho xếp tay và nhập CSV).
async function buildJob(item) {
  if (!item.consentToPublish) throw new Error('Each scheduled publish requires explicit consent.');
  const connectedAccount = db.accounts.find(account => account.id === item.accountId);
  if (!connectedAccount) throw new Error('Select a connected creator account for each job.');
  if (!(connectedAccount.scopes || []).some(scope => /creator\.video\.write/i.test(scope))) throw new Error('Creator video posting scope creator.video.write is required for scheduled publishing.');
  if (!item.filePath || !item.productId || !item.anchorTitle || !String(item.caption || '').trim()) throw new Error('Video, eligible product, anchor title, and caption are required.');
  const videoStat = await fs.stat(String(item.filePath)).catch(() => null);
  if (!videoStat?.isFile() || videoStat.size <= 0 || videoStat.size > 100 * 1024 * 1024) throw new Error('Each video must exist and be no larger than 100 MB.');
  if ([...item.anchorTitle].length > 29 || /[^\p{L}\p{N}\s]/u.test(item.anchorTitle)) throw new Error('Anchor title must be 29 characters or fewer and contain only letters, numbers, or spaces.');
  const when = Number(item.scheduledAt);
  if (!Number.isFinite(when) || when < Date.now() - 10000) throw new Error('Choose a future schedule time.');
  return { id: crypto.randomUUID(), accountId: item.accountId, filePath: item.filePath, filename: path.basename(item.filePath), productId: String(item.productId), productName: String(item.productName || ''), anchorTitle: String(item.anchorTitle).trim(), caption: String(item.caption).slice(0,4000), aiGenerated: Boolean(item.aiGenerated), scheduledAt: when, consentToPublish: true, status: 'scheduled', createdAt: Date.now(), updatedAt: Date.now(), message: 'Scheduled locally; keep this app open at publish time.' };
}
// Tài khoản trong CSV: khớp theo id nội bộ, Open ID, hoặc tên hiển thị trong app.
function findAccount(value) {
  const needle = String(value || '').trim();
  if (!needle) return null;
  const exact = db.accounts.find(account => account.id === needle || account.openId === needle);
  if (exact) return exact;
  const lowered = needle.toLowerCase();
  const matches = db.accounts.filter(account => String(account.name || '').toLowerCase() === lowered || String(account.openId || '').toLowerCase() === lowered);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw new Error(`Có nhiều tài khoản trùng tên "${needle}", dùng Open ID trong app để phân biệt.`);
  return null;
}
function productDisplayName(product) { return product.name || product.product_name || product.title || String(product.id); }
// Sản phẩm trong CSV: khớp mã sản phẩm trước, rồi khớp tên trong Showcase.
function findProduct(products, value) {
  const needle = String(value || '').trim();
  if (!needle) return null;
  const byId = products.find(product => String(product.id) === needle);
  if (byId) return byId;
  const lowered = needle.toLowerCase();
  const matches = products.filter(product => String(productDisplayName(product)).toLowerCase() === lowered);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw new Error(`Có nhiều sản phẩm trùng tên "${needle}", dùng mã sản phẩm (product id) để phân biệt.`);
  return null;
}
// Chuyển 1 dòng CSV thành dữ liệu job: đường dẫn tương đối tính từ thư mục
// chứa file CSV; giờ đăng trống thì đăng sau 1 phút; cột ai nhận 1/true/có.
async function resolveCsvRow(values, ctx) {
  const account = findAccount(values.account);
  if (!account) throw new Error(`Không tìm thấy tài khoản "${values.account || ''}" (dùng tên hiển thị hoặc Open ID trong app).`);
  if (!(account.scopes || []).some(scope => /creator\.video\.write/i.test(scope))) throw new Error(`Tài khoản "${account.name || account.openId}" chưa có quyền đăng video (creator.video.write).`);
  const videoRaw = String(values.video || '').trim();
  if (!videoRaw) throw new Error('Thiếu đường dẫn video.');
  const filePath = path.isAbsolute(videoRaw) ? videoRaw : path.resolve(ctx.baseDir, videoRaw);
  if (!values.title || !String(values.title).trim()) throw new Error('Thiếu caption.');
  const anchorTitle = String(values.anchor || '').trim();
  if (!anchorTitle) throw new Error('Thiếu tên giỏ hàng.');
  let products = ctx.productCache.get(account.id);
  if (!products) { products = await listProductsFor(account); ctx.productCache.set(account.id, products); }
  const product = findProduct(products, values.product);
  if (!product) throw new Error(`Không tìm thấy sản phẩm "${values.product || ''}" trong Showcase của tài khoản "${account.name || account.openId}".`);
  let scheduledAt = csvImport.parseSchedule(values.schedule);
  if (values.schedule && String(values.schedule).trim() && !scheduledAt) throw new Error(`Giờ đăng không hợp lệ: "${values.schedule}" (dùng dạng 2026-12-03 09:00).`);
  if (!scheduledAt) scheduledAt = Date.now() + 60000;
  if (scheduledAt < Date.now() - 10000) throw new Error(`Giờ đăng "${values.schedule}" đã qua, chọn giờ trong tương lai.`);
  return { accountId: account.id, filePath, productId: String(product.id), productName: productDisplayName(product), anchorTitle, caption: String(values.title).trim(), scheduledAt, aiGenerated: ['1', 'true', 'co', 'có', 'yes'].includes(String(values.ai || '').trim().toLowerCase()), consentToPublish: true };
}
async function pollPrecheck(api, taskId) {
  for (let i=0; i<40; i++) {
    await new Promise(resolve => setTimeout(resolve, 2500));
    const result = await api.getPrecheck(taskId);
    const task = result.precheck_task || result.task || {};
    if (task.result === 'SUCCESS') return task;
    if (task.result === 'FAIL') throw new Error((task.issues || []).map(issue => `${issue.risk || 'Policy'}: ${issue.suggestions || ''}`).join('\n') || 'TikTok Shop precheck rejected the video.');
  }
  throw new Error('Precheck is still processing; check the job later before retrying.');
}
async function publishJob(job) {
  const account = db.accounts.find(item => item.id === job.accountId);
  if (!account) throw new Error('Creator account is disconnected.');
  await ensureFreshToken(account);
  const api = client(account);
  updateJob(job.id, { status: 'uploading', message: 'Uploading video through TikTok Shop API…' });
  const fileId = await api.uploadVideo(job.filePath);
  updateJob(job.id, { status: 'prechecking', fileId, message: 'Checking shoppable video and product anchor…' });
  job.fileId = fileId;
  const precheck = await createQuotaLimitedPrecheck(api, account.id, job);
  const taskId = precheck.precheck?.task_id || precheck.task_id;
  if (!taskId) throw new Error('Precheck response did not contain a task ID.');
  await pollPrecheck(api, taskId);
  updateJob(job.id, { status: 'publishing', precheckTaskId: taskId, publishAttempted: true, message: 'Publishing after successful precheck…' });
  const result = await api.publish(fileId, job.caption, job.productId, job.anchorTitle, job.aiGenerated);
  const videoId = result.video?.id || result.id;
  if (!videoId) throw new Error('Publish response did not contain a video ID; inspect the TikTok Shop account before retrying.');
  updateJob(job.id, { status: 'processing', videoId, quota: result.video?.quota || '', message: 'Submitted. Waiting for TikTok Shop status…' });
}
async function tick() {
  // Status checks are read-only; never resubmit a publish request on timeout.
  for (const job of db.jobs.filter(item => item.status === 'processing' && item.videoId && Date.now() - Number(item.lastStatusAt || 0) > 15000)) {
    const account = db.accounts.find(item => item.id === job.accountId);
    if (!account) continue;
    try {
      await ensureFreshToken(account);
      const result = await client(account).getVideoStatus(job.videoId);
      const video = result.video || {};
      const status = String(video.post_status || '').toUpperCase();
      if (status === 'SUCCESS') { updateJob(job.id, { status: 'published', message: 'Published successfully.', lastStatusAt: Date.now(), postedAt: video.post_time ? Number(video.post_time) * 1000 : Date.now() }); notify('Đã đăng video', `${job.filename} đã đăng lên TikTok Shop.`); }
      else if (status === 'FAIL') { updateJob(job.id, { status: 'failed', message: 'TikTok Shop reports a publish failure. Create a new job after reviewing the reason in Partner Center.', lastStatusAt: Date.now() }); notify('Đăng video thất bại', `${job.filename}: TikTok Shop báo đăng thất bại, mở app để xem lý do.`); }
      else updateJob(job.id, { lastStatusAt: Date.now(), message: 'TikTok Shop is still processing.' });
    } catch (error) { updateJob(job.id, { lastStatusAt: Date.now(), message: error.message }); }
  }
  const due = db.jobs.filter(job => job.status === 'scheduled' && Number(job.scheduledAt) <= Date.now() && job.consentToPublish === true).sort((a,b)=>Number(a.scheduledAt)-Number(b.scheduledAt));
  if (due.length && !enforceLicense()) return;
  for (const job of due) {
    if (activeJobs.size >= GLOBAL_WORKERS) break;
    if (activeAccounts.has(job.accountId)) continue;
    activeJobs.add(job.id); activeAccounts.add(job.accountId);
    publishJob(job).catch(error => updateJob(job.id, { status: job.publishAttempted ? 'needs_review' : 'failed', message: error.message })).finally(() => { activeJobs.delete(job.id); activeAccounts.delete(job.accountId); });
  }
}
let callbackServerError = '';
function startCallbackServer() {
  callbackServer = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${CALLBACK_PORT}`);
    if (url.pathname !== '/oauth/callback') { res.writeHead(404); return res.end('Not found'); }
    const state = url.searchParams.get('state') || '';
    const entry = oauthStates.get(state);
    if (!entry || Date.now() - entry.issuedAt > 10 * 60 * 1000) { oauthStates.delete(state); res.writeHead(400, { 'content-type':'text/plain; charset=utf-8' }); return res.end('Invalid or expired authorization state. You may close this page and try again.'); }
    oauthStates.delete(state);
    const code = url.searchParams.get('code');
    try {
      const secret = unprotect(db.settings.secretCipher)?.appSecret;
      if (!db.settings.appKey || !secret || !code) throw new Error(url.searchParams.get('error_description') || 'Authorization callback did not include a code.');
      const token = await TikTokShopClient.exchangeCode(db.settings.appKey, secret, code);
      const scopes = Array.isArray(token.granted_scopes) ? token.granted_scopes : String(token.granted_scopes || '').split(/[ ,]+/).filter(Boolean);
      if (!scopes.some(scope => /creator\.(?:video\.write|showcase\.read)/i.test(scope))) throw new Error('Creator authorization is missing creator.video.write or creator.showcase.read. Reauthorize with the required Partner Center scopes.');
      token.granted_scopes = scopes;
      const id = String(token.open_id || crypto.randomUUID());
      let account = db.accounts.find(item => item.openId === id);
      if (!account) { account = { id: crypto.randomUUID(), openId: id, name: id, connectedAt: Date.now(), status: 'connected' }; db.accounts.push(account); }
      if (entry.chromeProfile) account.chromeProfile = entry.chromeProfile;
      await persistToken(account, token);
      res.writeHead(200, { 'content-type':'text/html; charset=utf-8' }); res.end('<h2>Tài khoản TikTok Shop đã kết nối.</h2><p>Thông tin đăng nhập đã được lưu an toàn trong GumballZ TikTok Shop Manager. Bạn có thể quay lại ứng dụng.</p>');
      sendSnapshot();
    } catch (error) { res.writeHead(400, { 'content-type':'text/html; charset=utf-8' }); res.end(`<h2>Authorization failed</h2><p>${String(error.message).replace(/[<>]/g,'')}</p>`); }
  });
  // Cổng bị chiếm (thường do 1 bản app khác còn chạy) thì KHÔNG được crash
  // app: ghi lại lỗi để giao diện cảnh báo, ủy quyền sẽ không nhận callback.
  callbackServer.on('error', error => {
    callbackServerError = error.code === 'EADDRINUSE'
      ? `Cổng ${CALLBACK_PORT} đang bị 1 bản app khác (hoặc chương trình khác) chiếm. Tắt bản app kia rồi mở lại app này thì ủy quyền mới chạy được.`
      : `Không mở được máy chủ ủy quyền trên cổng ${CALLBACK_PORT}: ${error.message}`;
    console.error('[callback-server]', callbackServerError);
  });
  callbackServer.listen(CALLBACK_PORT, '127.0.0.1');
}
// Danh sách đường dẫn trình duyệt theo hệ điều hành (hàm thuần để test được).
function browserCandidates(platform, env) {
  if (platform !== 'win32') return { chrome: [], coccoc: [] };
  const pf = env.PROGRAMFILES || 'C:\\Program Files';
  const pf86 = env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
  const la = env.LOCALAPPDATA || '';
  return {
    chrome: [
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(la, 'Google', 'Chrome', 'Application', 'chrome.exe')
    ],
    coccoc: [
      path.join(pf, 'CocCoc', 'Browser', 'Application', 'browser.exe'),
      path.join(pf86, 'CocCoc', 'Browser', 'Application', 'browser.exe'),
      path.join(la, 'CocCoc', 'Browser', 'Application', 'browser.exe')
    ]
  };
}
function runQuiet(cmd, args) {
  try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim(); } catch { return ''; }
}
function findFirstExisting(candidates, exists) {
  for (const c of candidates) { if (c && exists(c)) return c; }
  return null;
}
// Tìm trình duyệt Chromium để mở cửa sổ đăng nhập/ủy quyền.
// Thứ tự: biến môi trường GZTT_CHROME_EXE (để test / dùng trình duyệt khác)
// → Chrome ở các đường dẫn thường gặp → `where chrome` → registry App Paths
// → Cốc Cốc (cũng là Chromium, hỗ trợ --user-data-dir như Chrome).
function findBrowserExe() {
  if (process.env.GZTT_CHROME_EXE) return { name: 'Chrome (tùy chỉnh)', path: process.env.GZTT_CHROME_EXE };
  if (process.platform !== 'win32') return null;
  const candidates = browserCandidates(process.platform, process.env);
  let found = findFirstExisting(candidates.chrome, fsSync.existsSync);
  if (found) return { name: 'Google Chrome', path: found };
  const wherePath = runQuiet('where.exe', ['chrome.exe']).split(/\r?\n/).map(s => s.trim()).find(Boolean);
  if (wherePath && fsSync.existsSync(wherePath)) return { name: 'Google Chrome', path: wherePath };
  for (const hive of ['HKLM', 'HKCU']) {
    const reg = runQuiet('reg.exe', ['query', `${hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe`, '/ve']);
    const m = reg.match(/REG_SZ\s+(.+)/);
    if (m && fsSync.existsSync(m[1].trim())) return { name: 'Google Chrome', path: m[1].trim() };
  }
  found = findFirstExisting(candidates.coccoc, fsSync.existsSync);
  if (found) return { name: 'Cốc Cốc', path: found };
  return null;
}
let browserCache = { done: false, value: null };
function getBrowserExe() { if (!browserCache.done) { browserCache.done = true; browserCache.value = findBrowserExe(); } return browserCache.value; }
function browserProcessName() { const b = getBrowserExe(); if (!b) return 'chrome.exe'; return b.path.toLowerCase().endsWith('browser.exe') ? 'browser.exe' : 'chrome.exe'; }
function findChromeExe() { const b = getBrowserExe(); return b ? b.path : null; }
// Mỗi tài khoản đăng nhập nhiều tab dùng 1 hồ sơ Chrome riêng (thư mục
// user-data riêng dưới userData của app) để phiên TikTok không lẫn nhau.
// Slot được cấp phát trong bộ nhớ để 2 cửa sổ mở cùng lúc không trùng nhau.
function allocateChromeSlot() {
  const base = path.join(app.getPath('userData'), 'chrome-profiles');
  let n = 1;
  while (allocatedChromeSlots.has(`slot-${n}`) || fsSync.existsSync(path.join(base, `slot-${n}`))) n++;
  allocatedChromeSlots.add(`slot-${n}`);
  return `slot-${n}`;
}
function chromeUserDataDir(slot) { return path.join(app.getPath('userData'), 'chrome-profiles', slot); }
// Cửa sổ Chrome của app luôn mở nhỏ và xếp gọn thành lưới vừa màn hình:
// mỗi ô tối đa 480x600, tự thu nhỏ lại khi nhiều cửa sổ.
function computeTile(count) {
  const workArea = screen.getPrimaryDisplay().workArea;
  if (count <= 0) return [];
  const cols = Math.max(1, Math.min(count, Math.floor(workArea.width / 480) || 1));
  const rows = Math.ceil(count / cols);
  const w = Math.min(480, Math.floor(workArea.width / cols));
  const h = Math.min(600, Math.floor(workArea.height / rows));
  const rects = [];
  for (let i = 0; i < count; i++) {
    const col = i % cols, row = Math.floor(i / cols);
    rects.push({ x: workArea.x + col * w, y: workArea.y + row * h, w, h });
  }
  return rects;
}
function singleWindowRect() {
  const workArea = screen.getPrimaryDisplay().workArea;
  const w = Math.min(520, workArea.width), h = Math.min(640, workArea.height);
  return { x: workArea.x + Math.max(0, Math.floor((workArea.width - w) / 2)), y: workArea.y + Math.max(0, Math.floor((workArea.height - h) / 2)), w, h };
}
// Mở 1 cửa sổ trình duyệt. Không báo thành công giả: chờ tối đa ~1,2 giây
// để chắc trình duyệt còn sống; nếu nó thoát ngay (lỗi profile, thiếu file,
// bị chặn...) thì báo lỗi kèm mã thoát và đường dẫn exe để biết đường sửa.
function spawnBrowser(exe, args) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: true });
    const timer = setTimeout(() => {
      if (settled) return; settled = true;
      child.unref();
      resolve();
    }, 1200);
    child.once('error', error => { if (settled) return; settled = true; clearTimeout(timer); reject(new Error(`Không mở được trình duyệt (${exe}): ${error.message}`)); });
    child.once('exit', (code, signal) => {
      if (settled) return; settled = true; clearTimeout(timer);
      reject(new Error(`Trình duyệt đã thoát ngay sau khi mở (mã ${code ?? signal}). Đường dẫn: ${exe}. Thử tắt hết cửa sổ trình duyệt đang chạy rồi mở lại, hoặc cài đặt lại trình duyệt.`));
    });
  });
}
// --- Chrome riêng từng tài khoản, rút từ GumballZ Muse Studio ---
// Mỗi hồ sơ Chrome (slot-N) chạy 1 cổng CDP riêng: slot-1 → 9350,
// slot-2 → 9351... để app nối vào Chrome đang mở kiểm tra xem user đã
// đăng nhập TikTok chưa, thay vì đoán mò.
function slotCdpPort(slot) {
  const n = Number(String(slot || '').replace(/^slot-/, ''));
  return 9350 + (Number.isFinite(n) && n >= 1 ? n - 1 : 0);
}
// Danh sách hồ sơ chờ ủy quyền: từ v0.1.20 lưu dạng object để giữ trạng
// thái đăng nhập do watcher phát hiện ({slot, loggedIn, handle, nickname}).
// Chuỗi cũ ("slot-1") tự chuyển đổi khi đọc.
function normalizePending(list) {
  const arr = Array.isArray(list) ? list : [];
  return arr.map(item => {
    if (typeof item === 'string') return { slot: item, loggedIn: false, handle: '', nickname: '' };
    if (item && typeof item.slot === 'string') return { slot: item.slot, loggedIn: Boolean(item.loggedIn), handle: String(item.handle || ''), nickname: String(item.nickname || '') };
    return null;
  }).filter(Boolean);
}
function pendingSlots(list) { return normalizePending(list).map(e => e.slot); }
function cdpGetJson(port, pathName, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: pathName, timeout: timeoutMs }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) { reject(new Error(`HTTP ${res.statusCode}`)); return; }
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('CDP request timeout')); });
    req.on('error', reject);
  });
}
async function isCdpAlive(port) {
  try { await cdpGetJson(port, '/json/version', 1500); return true; }
  catch { return false; }
}
// Client CDP tối thiểu qua WebSocket (Node có sẵn global WebSocket):
// nối vào tab đang mở, đọc cookie + chạy JS trong trang.
class MiniCdp {
  constructor(wsUrl) { this.wsUrl = wsUrl; this.ws = null; this.msgId = 0; this.pending = new Map(); }
  connect(timeoutMs = 8000) {
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; try { this.ws?.close(); } catch {} reject(new Error('CDP connect timeout')); } }, timeoutMs);
      try {
        const ws = new WebSocket(this.wsUrl);
        this.ws = ws;
        ws.addEventListener('open', () => { if (!done) { done = true; clearTimeout(timer); resolve(); } });
        ws.addEventListener('message', ev => {
          let msg; try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString()); } catch { return; }
          if (typeof msg.id === 'number') {
            const p = this.pending.get(msg.id);
            if (p) { this.pending.delete(msg.id); clearTimeout(p.timer); if (msg.error) p.reject(new Error(msg.error.message || 'CDP error')); else p.resolve(msg.result || {}); }
          }
        });
        ws.addEventListener('close', () => {
          for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('CDP WebSocket closed')); }
          this.pending.clear();
        });
        ws.addEventListener('error', () => { if (!done) { done = true; clearTimeout(timer); reject(new Error('CDP WebSocket error')); } });
      } catch (e) { clearTimeout(timer); reject(e); }
    });
  }
  send(method, params = {}, timeoutMs = 10000) {
    if (!this.ws) throw new Error('CDP client is not connected');
    const id = ++this.msgId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP timeout on ${method}`)); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { this.ws.send(JSON.stringify({ id, method, params })); }
      catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    });
  }
  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r?.exceptionDetails) throw new Error('JS Error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text || ''));
    return r?.result?.value;
  }
  close() { try { this.ws?.close(); } catch {} this.ws = null; }
}
const TIKTOK_SESSION_COOKIES = ['sessionid', 'sessionid_ss', 'sid_tt', 'sid_guard', 'uid_tt', 'uid_tt_ss'];
// Kiểm tra 1 cổng CDP: Chrome có sống không, tab TikTok đã đăng nhập chưa.
// Không bao giờ throw — trả về trạng thái để watcher tự quyết định.
async function checkTiktokLogin(port) {
  try {
    const targets = await cdpGetJson(port, '/json', 4000);
    const list = Array.isArray(targets) ? targets : [];
    const tab = list.find(t => t.type === 'page' && (t.url || '').includes('tiktok.com') && t.webSocketDebuggerUrl)
      || list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!tab) return { alive: true, loggedIn: false };
    if (typeof WebSocket === 'undefined') return { alive: true, loggedIn: false, noWs: true };
    const cdp = new MiniCdp(tab.webSocketDebuggerUrl);
    try {
      await cdp.connect(8000);
      const cookies = await cdp.send('Network.getAllCookies').catch(() => ({ cookies: [] }));
      const session = (cookies.cookies || []).some(c => /tiktok/i.test(c.domain || '') && TIKTOK_SESSION_COOKIES.includes(c.name) && String(c.value || '').trim());
      if (!session) return { alive: true, loggedIn: false };
      const profile = await cdp.evaluate(`(async () => {
        const out = { handle: '', nickname: '', avatar: '', hasLoginModal: /\\/login/i.test(location.href) || Boolean(document.querySelector('[data-e2e="login-modal"]')), url: location.href || '' };
        try {
          const r = await fetch('https://www.tiktok.com/passport/web/account/info/', { credentials: 'include' });
          if (r.ok) { const j = await r.json().catch(() => null); const d = j && j.data ? j.data : null;
            if (d) { out.handle = (d.username || d.unique_id || '').replace(/^@+/, ''); out.nickname = d.nickname || d.screen_name || ''; out.avatar = d.avatar_url || ''; } }
        } catch (_) {}
        return out;
      })()`).catch(() => null);
      const loggedIn = Boolean(profile && !profile.hasLoginModal && (profile.handle || profile.nickname || /tiktokstudio/i.test(profile.url || '')));
      return { alive: true, loggedIn, handle: profile?.handle ? '@' + profile.handle : '', nickname: profile?.nickname || '', avatar: profile?.avatar || '' };
    } finally { cdp.close(); }
  } catch { return { alive: false, loggedIn: false }; }
}
// Theo dõi đăng nhập TikTok (rút từ Muse Studio): quét cổng CDP của slot
// mỗi 3 giây, tối đa ~3 phút; thấy cookie phiên + tên kênh thì ghi lại
// vào hồ sơ chờ để giao diện hiện "đã đăng nhập @handle".
function startLoginWatcher(slot) {
  if (loginWatchers.has(slot)) return;
  let attempts = 0, deadTicks = 0;
  const timer = setInterval(async () => {
    attempts++;
    try {
      const status = await checkTiktokLogin(slotCdpPort(slot));
      if (status.noWs) { stopLoginWatcher(slot); return; }
      if (!status.alive) { deadTicks++; if (deadTicks >= 3 || attempts >= 60) stopLoginWatcher(slot); return; }
      deadTicks = 0;
      if (status.loggedIn) {
        const pending = normalizePending(db.settings.pendingChromeProfiles);
        const entry = pending.find(e => e.slot === slot);
        if (entry) {
          entry.loggedIn = true; entry.handle = status.handle || entry.handle; entry.nickname = status.nickname || entry.nickname;
          db.settings.pendingChromeProfiles = pending; await saveDb(); sendSnapshot();
        }
        stopLoginWatcher(slot);
        pushToast(`🎉 Đã đăng nhập TikTok ${status.handle || status.nickname || slot} trên ${slot} — lưu App Key/Secret ở tab ⑤ Cài đặt rồi bấm “Hoàn tất ủy quyền” nhé.`);
        return;
      }
      if (attempts >= 60) stopLoginWatcher(slot);
    } catch { if (attempts >= 60) stopLoginWatcher(slot); }
  }, 3000);
  loginWatchers.set(slot, timer);
}
function stopLoginWatcher(slot) {
  const timer = loginWatchers.get(slot);
  if (timer) { clearInterval(timer); loginWatchers.delete(slot); }
}
async function launchChromeProfile({ slot, url, rect }) {
  const browser = getBrowserExe();
  if (!browser) { await shell.openExternal(url); return 'Không tìm thấy Chrome/Cốc Cốc trên máy, đã mở trang ủy quyền trên trình duyệt mặc định.'; }
  // Xóa file khóa cũ trước khi mở (rút từ Muse Studio) để không dính
  // "Profile error occurred" vì lần mở trước đóng đột ngột.
  const dir = chromeUserDataDir(slot);
  fsSync.mkdirSync(dir, { recursive: true });
  for (const lock of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
    try { const p = path.join(dir, lock); if (fsSync.existsSync(p)) fsSync.unlinkSync(p); } catch {}
  }
  const port = slotCdpPort(slot);
  const args = [`--remote-debugging-port=${port}`, '--remote-allow-origins=*', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--disable-blink-features=AutomationControlled', '--disable-dev-shm-usage'];
  if (rect) args.push(`--window-size=${rect.w},${rect.h}`, `--window-position=${rect.x},${rect.y}`);
  args.push('--new-window', url);
  const child = spawn(browser.path, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  let exited = null;
  child.once('error', error => { exited = error; });
  child.once('exit', (code, signal) => { exited = new Error(`mã ${code ?? signal}`); });
  // Chờ cổng CDP trả lời tối đa ~15s (thay vì báo thành công sau 1,2s cố
  // định): Chrome sống thật mới tính là mở được. Kiểm tra CDP trước khi
  // kiểm tra thoát — Chrome chuyển tab sang tiến trình đang chạy thì tiến
  // trình mới thoát ngay nhưng CDP vẫn sống, đó không phải lỗi.
  const started = Date.now();
  while (Date.now() - started < 15000) {
    if (await isCdpAlive(port)) return `Đã mở ${browser.name} (hồ sơ ${slot}, cổng CDP ${port}).`;
    if (exited) throw new Error(`Trình duyệt đã thoát ngay sau khi mở (${exited.message}). Đường dẫn: ${browser.path}. Thử tắt hết cửa sổ trình duyệt đang chạy rồi mở lại, hoặc cài đặt lại trình duyệt.`);
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error(`Chrome đã mở nhưng không trả lời qua cổng CDP ${port} sau 15 giây (hồ sơ ${slot}). Thử tắt hết cửa sổ trình duyệt đang chạy rồi mở lại.`);
}
// Sắp xếp lại các cửa sổ Chrome đang mở của app: tìm tiến trình chrome.exe
// có dòng lệnh chứa đúng thư mục hồ sơ của app, rồi dời cửa sổ chính của nó
// về vị trí trong lưới bằng Win32 API (qua PowerShell).
const ARRANGE_CHROME_PS = (procName) => `
param([string]$JsonPath)
$items = Get-Content -Raw $JsonPath | ConvertFrom-Json
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Win32 {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
$results = @()
foreach ($item in $items) {
  $moved = $false
  $procs = Get-CimInstance Win32_Process -Filter "Name='${procName}'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($item.dir) }
  foreach ($p in $procs) {
    $gp = Get-Process -Id $p.ProcessId -ErrorAction SilentlyContinue
    if ($gp -and $gp.MainWindowHandle -ne 0) {
      [Win32]::ShowWindow($gp.MainWindowHandle, 9) | Out-Null
      [Win32]::SetWindowPos($gp.MainWindowHandle, [IntPtr]::Zero, $item.x, $item.y, $item.w, $item.h, 0x0040) | Out-Null
      $moved = $true
      break
    }
  }
  $results += [pscustomobject]@{ slot = $item.slot; moved = $moved }
}
$results | ConvertTo-Json -Compress
`;
async function arrangeChromeWindows(items) {
  const tag = `gztt-arrange-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const jsonPath = path.join(os.tmpdir(), `${tag}.json`);
  const psPath = path.join(os.tmpdir(), `${tag}.ps1`);
  fsSync.writeFileSync(jsonPath, JSON.stringify(items), 'utf8');
  fsSync.writeFileSync(psPath, ARRANGE_CHROME_PS(browserProcessName()), 'utf8');
  try {
    const stdout = await new Promise((resolve, reject) => {
      let out = '', err = '';
      const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psPath, '-JsonPath', jsonPath], { windowsHide: true });
      child.stdout.on('data', d => { out += d; });
      child.stderr.on('data', d => { err += d; });
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve(out) : reject(new Error(err || `PowerShell exited with code ${code}`)));
    });
    const parsed = JSON.parse(stdout);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list.filter(r => r.moved).length;
  } finally {
    try { fsSync.unlinkSync(jsonPath); } catch {}
    try { fsSync.unlinkSync(psPath); } catch {}
  }
}
async function openAuthorizationTab(url) {
  const browser = getBrowserExe();
  if (browser) {
    await spawnBrowser(browser.path, ['--new-tab', url]);
    return `Đã mở tab đăng nhập/ủy quyền TikTok Shop trong ${browser.name}. Sau khi xác nhận quyền, tài khoản sẽ tự lưu vào app.`;
  }
  await shell.openExternal(url);
  return 'Đã mở trang đăng nhập/ủy quyền TikTok Shop trong trình duyệt mặc định. Sau khi xác nhận quyền, tài khoản sẽ tự lưu vào app.';
}
function createActivationWindow() {
  if (activationWindow && !activationWindow.isDestroyed()) { activationWindow.focus(); return; }
  activationWindow = new BrowserWindow({ width: 620, height: 900, minWidth: 520, minHeight: 720, resizable: true, backgroundColor: '#f1f6f9', show: false, icon: path.join(__dirname, 'assets', 'gumballz-ai-logo.png'), webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  activationWindow.loadFile(path.join(__dirname, 'activation.html'));
  activationWindow.once('ready-to-show', () => activationWindow.show());
  activationWindow.on('closed', () => { activationWindow = null; });
}
async function startManager() {
  if (managerStarted) return;
  managerStarted = true;
  try {
    dbPath = path.join(app.getPath('userData'), 'manager-data.json');
    await loadDb();
    // Mở lại app thì tiếp tục theo dõi các hồ sơ chờ chưa đăng nhập xong.
    for (const entry of normalizePending(db.settings.pendingChromeProfiles)) {
      if (!entry.loggedIn) startLoginWatcher(entry.slot);
    }
    configureProxy(unprotect(db.settings.secretCipher)?.proxyUrl || '');
    startCallbackServer();
    createWindow();
    createTray();
    // Chạy nền: tự mở cùng Windows để đăng đúng giờ mà không cần mở app.
    // Tắt được ở ô "Tự mở cùng Windows" trong phần Thiết lập TikTok Shop.
    app.setLoginItemSettings({ openAtLogin: db.settings.autoStart !== false });
    schedulerTimer = setInterval(() => tick().catch(console.error), TICK_MS);
    // Key dùng thử tự hết hạn: kiểm tra lại mỗi 30 giây, hết hạn thì khóa app.
    licenseTimer = setInterval(() => enforceLicense(), 30000);
    // Kiểm tra cập nhật 1 lần sau khi mở app; chỉ hiện hộp thoại khi có bản mới
    // và user chưa bỏ qua bản đó.
    setTimeout(() => promptForUpdate(false).catch(console.error), 8000);
  } catch (error) { managerStarted = false; throw error; }
}function createWindow() {
  win = new BrowserWindow({ width: 1360, height: 900, minWidth: 1020, minHeight: 700, backgroundColor: '#f1f6f9', show: false, icon: path.join(__dirname, 'assets', 'gumballz-ai-logo.png'), webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  win.on('closed', () => { if (updatePromptResolver) { const resolve = updatePromptResolver; updatePromptResolver = null; resolve('later'); } });
  win.loadFile(path.join(__dirname, 'index.html'));
  // Bấm dấu X thì ẩn xuống khay hệ thống thay vì tắt hẳn, để lịch đăng vẫn chạy.
  // Chỉ thoát thật khi chọn Thoát trong menu khay hệ thống.
  win.on('close', event => { if (!appQuitting) { event.preventDefault(); win.hide(); } });
  win.once('ready-to-show', () => {
    // Mở cùng Windows thì chạy ẩn luôn, không bật cửa sổ lên làm phiền.
    if (app.getLoginItemSettings().wasOpenedAtLogin) {
      if (tray && !tray.isDestroyed()) tray.displayBalloon({ title: 'GumballZ TikTok Shop Manager', content: 'App đang chạy ẩn để đăng video đúng lịch. Bấm icon dưới khay hệ thống để mở lại.' });
      return;
    }
    win.show();
  });
}

// Hộp thoại update trong app: main gửi sự kiện cho renderer hiện modal,
// renderer trả lựa chọn qua IPC 'update:respond'. Cửa sổ đang ẩn (chạy
// nền dưới khay) thì dùng dialog hệ thống như trước để user vẫn thấy.
let updatePromptResolver = null;
function askUpdateInApp(data) {
  return new Promise(resolve => {
    updatePromptResolver = resolve;
    if (win && !win.isDestroyed()) win.webContents.send('update:available', data);
    else { updatePromptResolver = null; resolve('later'); }
  });
}
ipcMain.handle('update:respond', (_event, choice) => {
  if (updatePromptResolver) { const resolve = updatePromptResolver; updatePromptResolver = null; resolve(['update', 'skip', 'later'].includes(choice) ? choice : 'later'); }
  return true;
});

async function promptForUpdate(manual = false) {
  if (!win || win.isDestroyed()) return { checked: false };
  const result = await updateCheck.checkForUpdate({ currentVersion: app.getVersion(), userDataDir: app.getPath('userData') });
  if (result.error) {
    if (manual) await dialog.showMessageBox(win, { type: 'warning', title: 'Kiểm tra cập nhật', message: `Không kiểm tra được cập nhật: ${result.error}`, buttons: ['Đóng'] });
    return { ...result, action: 'error' };
  }
  if (!result.updateAvailable) return { ...result, action: result.skipped ? 'skipped-version' : 'up-to-date' };
  let response = 'later';
  if (win.isVisible()) {
    response = await askUpdateInApp({ currentVersion: result.currentVersion, latestVersion: result.latestVersion, releaseNotes: result.releaseNotes || '' });
  } else {
    const choice = await dialog.showMessageBox(win, {
      type: 'info',
      title: 'Có bản cập nhật mới',
      message: `GumballZ TikTok Shop Manager ${result.latestVersion} đã có (bạn đang dùng ${result.currentVersion}).`,
      detail: 'Bấm Cập nhật ngay để tải bản cài đặt mới, hoặc Bỏ qua phiên bản này để app không hỏi lại cho bản này nữa.',
      buttons: ['Cập nhật ngay', 'Bỏ qua phiên bản này', 'Để sau'],
      defaultId: 0,
      cancelId: 2
    });
    response = choice.response === 0 ? 'update' : choice.response === 1 ? 'skip' : 'later';
  }
  if (response === 'update') {
    // Tự tải file cài đặt về, không cần user vào repo tải tay. Chỉ chấp nhận
    // link tải release của GitHub; không có file .exe thì mở trang release.
    if (!result.downloadUrl) {
      if (result.releaseUrl) await shell.openExternal(result.releaseUrl);
      return { ...result, action: 'update' };
    }
    let downloadHost = '';
    try { downloadHost = new URL(result.downloadUrl).hostname; } catch (_e) { downloadHost = ''; }
    if (!/(^|\.)github\.com$/.test(downloadHost)) {
      if (manual) await dialog.showMessageBox(win, { type: 'warning', title: 'Kiểm tra cập nhật', message: 'Link tải bản cập nhật không hợp lệ.', buttons: ['Đóng'] });
      return { ...result, action: 'error', error: 'Link tải bản cập nhật không hợp lệ.' };
    }
    if (win && !win.isDestroyed()) win.webContents.send('update:progress', { phase: 'started', version: result.latestVersion });
    try {
      // Hỏi user chọn nơi lưu file cài đặt thay vì tự ghi vào Downloads.
      const fileName = `GumballZ-TikTok-Shop-Manager-Setup-${result.latestVersion}.exe`;
      const save = await dialog.showSaveDialog(win, { title: 'Chọn nơi lưu file cài đặt', defaultPath: path.join(app.getPath('downloads'), fileName), filters: [{ name: 'Windows Installer', extensions: ['exe'] }] });
      if (save.canceled || !save.filePath) return { ...result, action: 'later' };
      const { filePath } = await updateCheck.downloadUpdateFile({
        url: result.downloadUrl,
        destDir: path.dirname(save.filePath),
        fileName: path.basename(save.filePath),
        onProgress: ({ received, total }) => { if (win && !win.isDestroyed()) win.setProgressBar(total > 0 ? received / total : 0); }
      });
      if (win && !win.isDestroyed()) win.setProgressBar(-1);
      if (!win || win.isDestroyed()) return { ...result, action: 'downloaded', filePath };
      const installChoice = await dialog.showMessageBox(win, {
        type: 'info',
        title: 'Đã tải xong bản cập nhật',
        message: `Đã tải xong GumballZ TikTok Shop Manager ${result.latestVersion}.`,
        detail: `File cài đặt đã lưu ở ${filePath}. Bấm Cài đặt để cập nhật ngay — app sẽ tự đóng và cài đặt ngầm.`,
        buttons: ['Cài đặt ngay', 'Để sau'],
        defaultId: 0,
        cancelId: 1
      });
      if (installChoice.response === 0) {
        // Chạy installer ngầm rồi thoát app để installer ghi đè file cũ.
        const child = spawn(filePath, ['/S'], { detached: true, stdio: 'ignore', windowsHide: true });
        child.unref();
        app.quit();
        return { ...result, action: 'installing', filePath };
      }
      return { ...result, action: 'downloaded', filePath };
    } catch (error) {
      if (win && !win.isDestroyed()) win.setProgressBar(-1);
      if (manual && win && !win.isDestroyed()) await dialog.showMessageBox(win, { type: 'error', title: 'Tải cập nhật thất bại', message: `Không tải được bản cập nhật: ${error.message}`, buttons: ['Đóng'] });
      return { ...result, action: 'error', error: error.message };
    }
  }
  if (response === 'skip') {
    updateCheck.saveSkippedVersion(app.getPath('userData'), result.latestVersion);
    return { ...result, action: 'skipped' };
  }
  return { ...result, action: 'later' };
}

ipcMain.handle('update:check', async () => {
  const result = await promptForUpdate(true);
  return { action: result.action || '', latestVersion: result.latestVersion || '', currentVersion: result.currentVersion || app.getVersion(), error: result.error || '', skipped: Boolean(result.skipped), filePath: result.filePath || '' };
});

ipcMain.handle('snapshot:get', () => snapshot());
ipcMain.handle('settings:save', async (_e, input) => {
  const appKey = String(input?.appKey || '').trim();
  const appSecret = String(input?.appSecret || '').trim();
  if (!appKey) throw new Error('App Key is required.');
  const existing = unprotect(db.settings.secretCipher) || {};
  const inputProxy = String(input?.proxyUrl || '').trim();
  const proxyUrl = input?.clearProxy ? '' : (inputProxy ? normalizeProxyUri(inputProxy) : (existing.proxyUrl || ''));
  const savedSecret = appSecret || existing.appSecret || '';
  if (proxyUrl && !savedSecret) throw new Error('Enter and save the Partner Center App Secret before saving proxy settings.');
  db.settings.appKey = appKey;
  if (savedSecret && (appSecret || inputProxy || input?.clearProxy)) db.settings.secretCipher = protect({ appSecret: savedSecret, proxyUrl });
  if (input?.clearProxy && !savedSecret) db.settings.secretCipher = '';
  db.settings.proxyEnabled = Boolean(proxyUrl);
  configureProxy(proxyUrl);
  if (typeof input?.autoStart === 'boolean') {
    db.settings.autoStart = input.autoStart;
    app.setLoginItemSettings({ openAtLogin: input.autoStart });
  }
  await saveDb(); sendSnapshot(); return snapshot().settings;
});
ipcMain.handle('creator:connect', async () => {
  if (!db.settings.appKey || !db.settings.secretCipher) {
    // Chưa có App Key/Secret thì không chặn: mở Chrome với 1 hồ sơ riêng
    // vào trang đăng nhập TikTok để đăng nhập trước (app theo dõi qua CDP
    // và tự nhận ra khi đăng nhập xong); lưu key xong bấm kết nối lại để
    // ủy quyền API (lúc đó Chrome đã đăng nhập sẵn nên chỉ cần bấm đồng ý).
    const slot = allocateChromeSlot();
    try { await launchChromeProfile({ slot, url: 'https://www.tiktok.com/login', rect: singleWindowRect() }); }
    catch (error) { throw new Error(`Could not open Chrome for ${slot}: ${error.message}`); }
    const pending = normalizePending(db.settings.pendingChromeProfiles);
    pending.push({ slot, loggedIn: false, handle: '', nickname: '' });
    db.settings.pendingChromeProfiles = pending; await saveDb(); sendSnapshot();
    startLoginWatcher(slot);
    return 'Đã mở Chrome vào trang đăng nhập TikTok. Đăng nhập tài khoản xong, app sẽ tự nhận ra; lưu App Key/Secret ở tab ⑤ Cài đặt rồi bấm kết nối lại để ủy quyền API.';
  }
  const state = crypto.randomBytes(24).toString('hex');
  oauthStates.set(state, { issuedAt: Date.now(), chromeProfile: null });
  const auth = new URL('https://shop.tiktok.com/alliance/creator/auth');
  auth.searchParams.set('app_key', db.settings.appKey); auth.searchParams.set('state', state);
  try { return await openAuthorizationTab(auth.toString()); }
  catch (error) { oauthStates.delete(state); throw new Error(`Could not open Chrome or the default browser: ${error.message}`); }
});
// Mở trang ủy quyền TikTok Shop trong 1 hồ sơ Chrome riêng; state mã hoá slot
// để lúc callback về, app gắn đúng hồ sơ Chrome cho tài khoản.
async function openAuthInProfile(slot) {
  const state = `${slot}:${crypto.randomBytes(24).toString('hex')}`;
  oauthStates.set(state, { issuedAt: Date.now(), chromeProfile: slot });
  const auth = new URL('https://shop.tiktok.com/alliance/creator/auth');
  auth.searchParams.set('app_key', db.settings.appKey); auth.searchParams.set('state', state);
  try { await launchChromeProfile({ slot, url: auth.toString() }); }
  catch (error) { oauthStates.delete(state); throw new Error(`Could not open Chrome for ${slot}: ${error.message}`); }
}
// Kết nối nhiều kênh cùng lúc: mỗi kênh mở 1 cửa sổ Chrome với hồ sơ riêng
// (slot-1, slot-2, ...) để đăng nhập nhiều tài khoản TikTok không lẫn phiên.
// Chưa lưu App Key/Secret thì KHÔNG báo lỗi chặn nữa: vẫn mở các tab Chrome
// vào trang đăng nhập TikTok để đăng nhập trước, slot được lưu lại chờ ủy
// quyền sau (lúc có key, app mở trang ủy quyền ngay trên các hồ sơ đã đăng
// nhập này nên chỉ cần bấm đồng ý).
ipcMain.handle('creator:connectMany', async (_e, count) => {
  const n = Math.max(1, Math.min(10, Number(count) || 1));
  const pending = normalizePending(db.settings.pendingChromeProfiles);
  const opened = [];
  const rects = computeTile(n);
  if (!db.settings.appKey || !db.settings.secretCipher) {
    const added = [];
    // Đã có hồ sơ chờ thì mở lại các hồ sơ đó trước (không cấp slot mới
    // vô tội vạ — trước đây mỗi lần bấm lại cấp thêm slot mới nên user
    // tích cả chục hồ sơ lỗi mà tab vẫn không hiện).
    const reuse = pending.slice(0, n);
    for (const entry of reuse) {
      try { await launchChromeProfile({ slot: entry.slot, url: 'https://www.tiktok.com/login', rect: rects[opened.length] }); opened.push(entry.slot); startLoginWatcher(entry.slot); }
      catch (error) { throw new Error(`Could not open Chrome for ${entry.slot}: ${error.message}`); }
    }
    for (let i = opened.length; i < n; i++) {
      const slot = allocateChromeSlot();
      try { await launchChromeProfile({ slot, url: 'https://www.tiktok.com/login', rect: rects[i] }); opened.push(slot); added.push({ slot, loggedIn: false, handle: '', nickname: '' }); startLoginWatcher(slot); }
      catch (error) {
        // Chỉ lưu các slot đã mở thành công; slot lỗi không được ghi vào
        // danh sách chờ (trước đây push trước khi mở nên slot lỗi vẫn hiện).
        if (added.length) { db.settings.pendingChromeProfiles = [...pending, ...added]; await saveDb(); sendSnapshot(); }
        throw new Error(`Could not open Chrome for ${slot}: ${error.message}`);
      }
    }
    db.settings.pendingChromeProfiles = [...pending, ...added]; await saveDb(); sendSnapshot();
    return `Đã mở ${opened.length} cửa sổ Chrome nhỏ xếp gọn vào trang đăng nhập TikTok (${opened.join(', ')}). Đăng nhập từng tài khoản xong, app sẽ tự nhận ra tài khoản nào đã đăng nhập; lưu App Key/Secret ở tab ⑤ Cài đặt rồi bấm “Hoàn tất ủy quyền” để app lấy token cho các tài khoản này.`;
  }
  // Có key: dùng lại các hồ sơ đã đăng nhập trước, còn thiếu thì mở hồ sơ mới.
  // Chỉ trừ các slot khỏi danh sách chờ SAU khi mở xong (lỗi giữa chừng thì
  // danh sách giữ nguyên để bấm lại được, không mất slot).
  const reuse = pending.slice(0, n);
  for (const entry of reuse) { await openAuthInProfile(entry.slot); opened.push(entry.slot); }
  for (let i = opened.length; i < n; i++) { const slot = allocateChromeSlot(); await openAuthInProfile(slot); opened.push(slot); }
  db.settings.pendingChromeProfiles = pending.slice(n); await saveDb(); sendSnapshot();
  return `Đã mở ${opened.length} cửa sổ Chrome nhỏ xếp gọn, mỗi cửa sổ 1 hồ sơ riêng (${opened.join(', ')}). Bấm ủy quyền trên từng tab; tài khoản sẽ tự lưu vào app kèm hồ sơ Chrome của nó.`;
});
// Hoàn tất ủy quyền cho các hồ sơ Chrome đã đăng nhập TikTok trước đó.
// Chưa lưu key thì KHÔNG báo lỗi đỏ nữa: trả về needsSetup để giao diện
// tự chuyển sang tab Cài đặt và chỉ chỗ nhập key.
ipcMain.handle('creator:completePendingAuth', async () => {
  if (!db.settings.appKey || !db.settings.secretCipher) return { needsSetup: true };
  const pending = normalizePending(db.settings.pendingChromeProfiles);
  if (!pending.length) return 'Không có hồ sơ Chrome nào đang chờ ủy quyền.';
  const slots = pending.map(e => e.slot);
  for (const slot of slots) await openAuthInProfile(slot);
  // Chỉ xóa danh sách chờ sau khi mở xong tất cả (lỗi giữa chừng thì giữ
  // nguyên để bấm lại được).
  db.settings.pendingChromeProfiles = []; await saveDb(); sendSnapshot();
  return `Đã mở trang ủy quyền TikTok Shop trên ${slots.length} hồ sơ Chrome (${slots.join(', ')}). Bấm ủy quyền trên từng tab; tài khoản sẽ tự lưu vào app.`;
});
// Kiểm tra ngay xem các hồ sơ Chrome đang chờ đã đăng nhập TikTok chưa
// (nối CDP từng slot, đọc cookie phiên + tên kênh). Không cần chờ watcher.
ipcMain.handle('tiktok:checkLogin', async () => {
  const pending = normalizePending(db.settings.pendingChromeProfiles);
  if (!pending.length) return 'Chưa có hồ sơ Chrome nào đang chờ. Bấm “Kết nối nhiều kênh” trước.';
  const loggedIn = [], waiting = [];
  for (const entry of pending) {
    const status = await checkTiktokLogin(slotCdpPort(entry.slot));
    if (status.noWs) return 'Bản app này không kiểm tra được đăng nhập qua Chrome (thiếu WebSocket). Cập nhật app rồi thử lại.';
    if (status.loggedIn) {
      entry.loggedIn = true; entry.handle = status.handle || entry.handle; entry.nickname = status.nickname || entry.nickname;
      loggedIn.push(status.handle || status.nickname || entry.slot);
    } else waiting.push(entry.slot + (status.alive ? ' (Chrome đang mở, chưa đăng nhập)' : ' (Chrome chưa mở)'));
  }
  db.settings.pendingChromeProfiles = pending; await saveDb(); sendSnapshot();
  let msg = '';
  if (loggedIn.length) msg += `Đã đăng nhập: ${loggedIn.join(', ')}. `;
  if (waiting.length) msg += `Chưa đăng nhập: ${waiting.join('; ')}.`;
  return msg || 'Không kiểm tra được.';
});
// Dọn dẹp hồ sơ Chrome lỗi: Chrome báo "Profile error occurred" hay mở
// lên không hiện tab thường do hồ sơ slot bị hỏng/kẹt khóa (đóng cửa sổ
// đột ngột, mở quá nhiều slot). Hồ sơ chờ chỉ chứa phiên đăng nhập TikTok
// chưa ủy quyền nên xóa an toàn — đăng nhập lại là xong. Hồ sơ của tài
// khoản đã kết nối thì chỉ xóa file khóa, giữ nguyên thư mục.
ipcMain.handle('chrome:cleanupProfiles', async () => {
  const pending = normalizePending(db.settings.pendingChromeProfiles);
  let removedDirs = 0, stuckDirs = 0, removedLocks = 0;
  for (const entry of pending) {
    stopLoginWatcher(entry.slot);
    try { fsSync.rmSync(chromeUserDataDir(entry.slot), { recursive: true, force: true }); removedDirs++; allocatedChromeSlots.delete(entry.slot); }
    catch { stuckDirs++; }
  }
  const lockNames = ['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'lockfile'];
  for (const account of db.accounts) {
    if (!account.chromeProfile) continue;
    const dir = chromeUserDataDir(account.chromeProfile);
    for (const name of lockNames) {
      try { if (fsSync.existsSync(path.join(dir, name))) { fsSync.unlinkSync(path.join(dir, name)); removedLocks++; } } catch {}
    }
  }
  db.settings.pendingChromeProfiles = []; await saveDb(); sendSnapshot();
  let msg = `Đã dọn ${removedDirs} hồ sơ Chrome chờ ủy quyền và ${removedLocks} file khóa cũ.`;
  if (stuckDirs) msg += ` Còn ${stuckDirs} hồ sơ chưa xóa được vì Chrome đang giữ — tắt hết cửa sổ Chrome rồi bấm dọn dẹp lại.`;
  msg += ' Bấm “Kết nối nhiều kênh” lại với 1–2 tab để đăng nhập lại từ đầu.';
  return msg;
});
// Sắp xếp lại các cửa sổ Chrome đang mở của app thành lưới nhỏ gọn.
ipcMain.handle('chrome:arrange', async () => {
  if (process.platform !== 'win32') throw new Error('Chỉ hỗ trợ sắp xếp cửa sổ Chrome trên Windows.');
  const slots = [...new Set([...pendingSlots(db.settings.pendingChromeProfiles), ...db.accounts.map(a => a.chromeProfile).filter(Boolean)])];
  if (!slots.length) return 'Chưa có hồ sơ Chrome nào để sắp xếp. Bấm “Kết nối nhiều kênh” trước.';
  const rects = computeTile(slots.length);
  const items = slots.map((slot, i) => ({ slot, dir: chromeUserDataDir(slot), ...rects[i] }));
  const moved = await arrangeChromeWindows(items);
  return moved > 0 ? `Đã sắp xếp lại ${moved}/${items.length} cửa sổ Chrome.` : 'Không tìm thấy cửa sổ Chrome nào đang mở cho các hồ sơ này. Mở Chrome bằng app trước rồi bấm sắp xếp lại.';
});
// Mở Chrome đúng tài khoản đã chọn: dùng lại hồ sơ Chrome đã gắn lúc ủy quyền
// nên TikTok mở lên đã đăng nhập đúng tài khoản đó.
ipcMain.handle('creator:openChrome', async (_e, id) => {
  const account = db.accounts.find(item => item.id === id);
  if (!account) throw new Error('Creator account not found.');
  if (account.chromeProfile) {
    await launchChromeProfile({ slot: account.chromeProfile, url: 'https://www.tiktok.com/', rect: singleWindowRect() });
    return `Đã mở Chrome với hồ sơ của tài khoản ${account.name || account.openId}.`;
  }
  await shell.openExternal('https://www.tiktok.com/');
  return 'Tài khoản này kết nối từ trước nên chưa gắn hồ sơ Chrome riêng; đã mở TikTok trên trình duyệt mặc định. Kết nối lại bằng “Kết nối nhiều kênh” để gắn hồ sơ riêng.';
});
ipcMain.handle('creator:disconnect', async (_e, id) => { db.accounts = db.accounts.filter(account => account.id !== id); await saveDb(); sendSnapshot(); return true; });
ipcMain.handle('products:list', async (_e, id) => {
  const account = db.accounts.find(item => item.id === id); if (!account) throw new Error('Creator account not found.');
  return listProductsFor(account);
});
ipcMain.handle('files:pick', async () => {
  const result = await dialog.showOpenDialog(win, { title: 'Choose short videos', properties: ['openFile','multiSelections'], filters: [{ name:'Videos', extensions:['mp4','mov','mkv','webm','avi','3gp','flv','mpeg'] }] });
  return result.canceled ? [] : result.filePaths;
});
ipcMain.handle('jobs:add', async (_e, input) => {
  const jobs = Array.isArray(input) ? input : [];
  if (!jobs.length) throw new Error('Add at least one video job.');
  const created = [];
  for (const item of jobs) { const job = await buildJob(item); db.jobs.push(job); created.push(job); }
  await saveDb(); sendSnapshot(); return created;
});
// Nhập loạt bằng CSV: mỗi dòng là 1 job, dòng lỗi thì báo lại chứ không dừng
// cả file; job tạo thành công được lưu chung 1 lần rồi mới trả kết quả.
ipcMain.handle('import:csvTemplate', () => csvImport.buildCsvTemplate());
ipcMain.handle('import:csv', async () => {
  const picked = await dialog.showOpenDialog(win, { title: 'Chọn file CSV nhập loạt', properties: ['openFile'], filters: [{ name: 'Tập tin CSV', extensions: ['csv'] }] });
  if (picked.canceled || !picked.filePaths[0]) return { canceled: true };
  const filePath = picked.filePaths[0];
  const text = await fs.readFile(filePath, 'utf8');
  const table = csvImport.parseCsvTable(text);
  const ctx = { baseDir: path.dirname(filePath), productCache: new Map() };
  const created = [];
  const failed = [];
  for (const row of table.rows) {
    try {
      const resolved = await resolveCsvRow(row.values, ctx);
      const job = await buildJob(resolved);
      db.jobs.push(job); created.push(job);
    } catch (error) { failed.push({ row: row.line, reason: error.message }); }
  }
  await saveDb(); sendSnapshot();
  return { canceled: false, total: table.rows.length, created: created.length, failed };
});
ipcMain.handle('jobs:cancel', async (_e, id) => { const job=db.jobs.find(item=>item.id===id); if (!job) return false; if (activeJobs.has(id) || job.publishAttempted) throw new Error('This job is already running or submitted and cannot be cancelled here.'); job.status='cancelled'; job.message='Cancelled by user.'; await saveDb(); sendSnapshot(); return true; });
// Sửa video đã lên lịch (chưa đăng): caption, sản phẩm, tên giỏ hàng, giờ đăng.
ipcMain.handle('jobs:update', async (_e, id, changes) => {
  const job = db.jobs.find(item => item.id === id);
  if (!job) throw new Error('Job not found.');
  if (!['scheduled', 'paused'].includes(job.status)) throw new Error('Chỉ sửa được video đang chờ lịch, chưa đăng.');
  if (changes.caption !== undefined) {
    if (!String(changes.caption).trim()) throw new Error('Caption is required.');
    job.caption = String(changes.caption).slice(0, 4000);
  }
  if (changes.productId !== undefined) {
    if (!String(changes.productId).trim()) throw new Error('Product is required.');
    job.productId = String(changes.productId);
    if (changes.productName !== undefined) job.productName = String(changes.productName);
  }
  if (changes.anchorTitle !== undefined) {
    if ([...changes.anchorTitle].length > 29 || /[^\p{L}\p{N}\s]/u.test(changes.anchorTitle)) throw new Error('Anchor title must be 29 characters or fewer and contain only letters, numbers, or spaces.');
    job.anchorTitle = String(changes.anchorTitle).trim();
  }
  if (changes.scheduledAt !== undefined) {
    const when = Number(changes.scheduledAt);
    if (!Number.isFinite(when) || when < Date.now() - 10000) throw new Error('Choose a future schedule time.');
    job.scheduledAt = when;
  }
  if (changes.aiGenerated !== undefined) job.aiGenerated = Boolean(changes.aiGenerated);
  job.updatedAt = Date.now();
  await saveDb(); sendSnapshot(); return job;
});
// Xoá video khỏi hàng đợi (chỉ xoá được video chưa chạy hoặc đã thất bại/huỷ).
ipcMain.handle('jobs:delete', async (_e, ids) => {
  const list = Array.isArray(ids) ? ids : [ids];
  let removed = 0;
  for (const id of list) {
    const job = db.jobs.find(item => item.id === id);
    if (!job) continue;
    if (activeJobs.has(id) || ['uploading', 'prechecking', 'publishing', 'processing'].includes(job.status) || job.publishAttempted) throw new Error(`Không xoá được video "${job.filename}" vì đang chạy hoặc đã gửi đăng.`);
    db.jobs = db.jobs.filter(item => item.id !== id); removed++;
  }
  await saveDb(); sendSnapshot(); return removed;
});
// Cấu hình AI viết caption: Gemini miễn phí hoặc API tương thích OpenAI.
// API key lưu mã hóa bằng Windows credential encryption, không lưu dạng text.
ipcMain.handle('ai:save', async (_e, input) => {
  const provider = String(input?.provider || 'gemini');
  if (!['gemini', 'openai'].includes(provider)) throw new Error('AI provider must be gemini or openai.');
  db.settings.aiProvider = provider;
  db.settings.aiModel = String(input?.model || '').trim() || (provider === 'gemini' ? 'gemini-2.0-flash' : 'gpt-4o-mini');
  db.settings.aiBaseUrl = String(input?.baseUrl || '').trim();
  const apiKey = String(input?.apiKey || '').trim();
  if (apiKey) db.settings.aiKeyCipher = protect({ apiKey });
  await saveDb(); sendSnapshot();
  return { aiProvider: db.settings.aiProvider, aiModel: db.settings.aiModel, aiBaseUrl: db.settings.aiBaseUrl, aiConfigured: Boolean(db.settings.aiKeyCipher) };
});
ipcMain.handle('ai:generate', async (_e, input) => {
  const saved = unprotect(db.settings.aiKeyCipher) || {};
  if (!saved.apiKey) throw new Error('Chưa lưu API key AI. Nhập key ở tab ② Thêm video & Lịch đăng, mục Giỏ hàng & AI rồi bấm Lưu cấu hình AI.');
  return { caption: await aiCaption.generateCaption({ provider: db.settings.aiProvider || 'gemini', model: db.settings.aiModel || 'gemini-2.0-flash', baseUrl: db.settings.aiBaseUrl || '', apiKey: saved.apiKey, productName: String(input?.productName || ''), videoName: String(input?.videoName || ''), style: String(input?.style || 'review'), hashtags: String(input?.hashtags || '') }) };
});
ipcMain.handle('app:connectivity', () => ({ callbackUrl:`http://127.0.0.1:${CALLBACK_PORT}/oauth/callback`, workers:GLOBAL_WORKERS }));
ipcMain.handle('license:machine-id', () => ({ machineId: license.getMachineId() }));
ipcMain.handle('license:purchase-code', () => license.getOrCreatePurchaseCode(app.getPath('userData')));
ipcMain.handle('license:status', () => license.checkSavedLicense(app.getPath('userData')));
ipcMain.handle('license:activate', async (_event, key) => {
  const result = license.activateAndSaveLicense(app.getPath('userData'), String(key || '').trim());
  if (result.valid) {
    licenseExpiredNotified = false;
    try { await startManager(); if (activationWindow && !activationWindow.isDestroyed()) activationWindow.close(); }
    catch (error) { return { valid: false, reason: `License accepted, but the manager could not start: ${error.message}` }; }
  }
  return { valid: Boolean(result.valid), reason: result.reason || '', plan: result.plan || '', expiresAt: result.expiresAt || 0 };
});
ipcMain.handle('license:copy-machine-id', (_event, value) => { clipboard.writeText(String(value || license.getMachineId())); return true; });
ipcMain.handle('external:open', async (_event, value) => {
  const allowed = new Set(['https://zalo.me/0388205003','https://dsc.gg/gumballz','https://t.me/+EkTeXM7l96hiNjI1']);
  if (!allowed.has(String(value))) throw new Error('External link is not on the support allowlist.');
  await shell.openExternal(String(value)); return true;
});
app.whenReady().then(async () => {
  if (license.checkSavedLicense(app.getPath('userData')).valid) await startManager();
  else createActivationWindow();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !tray) app.quit(); });
app.on('before-quit', () => { if (schedulerTimer) clearInterval(schedulerTimer); if (licenseTimer) clearInterval(licenseTimer); if (callbackServer) callbackServer.close(); });
