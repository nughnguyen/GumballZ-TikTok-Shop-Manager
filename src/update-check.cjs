'use strict';
// Kiểm tra cập nhật qua GitHub Releases, không dùng electron-updater.
// Module thuần Node để có thể kiểm thử trực tiếp bằng node.
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const REPO = 'nughnguyen/GumballZ-TikTok-Shop-Manager';
const RELEASES_API = `https://api.github.com/repos/${REPO}/releases/latest`;

// So sánh 2 số phiên bản dạng x.y.z (có hoặc không có tiền tố v). Trả về
// -1 nếu a < b, 0 nếu bằng nhau, 1 nếu a > b.
function compareVersions(a, b) {
  const parse = value => String(value || '').replace(/^[vV]/, '').split('.').map(part => {
    const n = Number.parseInt(part, 10);
    return Number.isFinite(n) ? n : 0;
  });
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const l = left[i] || 0;
    const r = right[i] || 0;
    if (l < r) return -1;
    if (l > r) return 1;
  }
  return 0;
}

function getSkipFilePath(userDataDir) {
  return path.join(String(userDataDir || ''), 'update-skip.json');
}

function getSkippedVersion(userDataDir) {
  try {
    const stored = JSON.parse(fs.readFileSync(getSkipFilePath(userDataDir), 'utf8'));
    const version = String((stored && stored.version) || '').trim().replace(/^[vV]/, '');
    return /^\d+\.\d+\.\d+$/.test(version) ? version : '';
  } catch (_e) { return ''; }
}

function saveSkippedVersion(userDataDir, version) {
  const clean = String(version || '').trim().replace(/^[vV]/, '');
  if (!/^\d+\.\d+\.\d+$/.test(clean)) return false;
  try {
    const dir = String(userDataDir || '');
    fs.mkdirSync(dir, { recursive: true });
    const filePath = getSkipFilePath(dir);
    const temp = `${filePath}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ version: clean, skippedAt: Date.now() }, null, 2), 'utf8');
    fs.renameSync(temp, filePath);
    return true;
  } catch (_e) { return false; }
}

// Trả về { updateAvailable, latestVersion, currentVersion, downloadUrl, releaseUrl }
// hoặc { updateAvailable: false, error } khi không lấy được thông tin release,
// hoặc { updateAvailable: false, skipped: true, ... } khi user đã bỏ qua bản đó.
async function checkForUpdate({ currentVersion, userDataDir, apiUrl = process.env.GUMBALLZ_UPDATE_API_URL || RELEASES_API }) {
  const skipped = getSkippedVersion(userDataDir);
  let response;
  try {
    response = await fetch(apiUrl, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'GumballZ-TikTok-Shop-Manager' },
      signal: AbortSignal.timeout(15000)
    });
  } catch (error) {
    return { updateAvailable: false, error: `Không kết nối được máy chủ cập nhật: ${error.message}` };
  }
  if (!response.ok) {
    let detail = '';
    try { const body = await response.json(); detail = String(body.message || ''); } catch (_e) { /* bỏ qua */ }
    if (response.status === 403 && /rate limit/i.test(detail)) {
      const reset = Number(response.headers.get('x-ratelimit-reset') || 0) * 1000;
      const when = reset > Date.now() ? new Date(reset).toLocaleTimeString('vi-VN') : '';
      return { updateAvailable: false, error: `GitHub giới hạn kiểm tra cập nhật ẩn danh (60 lần/giờ cho mỗi mạng). Thử lại sau${when ? ` ${when}` : ''}. Công khai repo thì app kiểm tra được bình thường.` };
    }
    if (response.status === 404) return { updateAvailable: false, error: 'Không thấy bản release — repo đang để riêng tư nên app không kiểm tra được cập nhật. Cần công khai repo (hoặc ít nhất phần Releases) thì tính năng này mới chạy.' };
    return { updateAvailable: false, error: `Máy chủ cập nhật trả về mã ${response.status}.` };
  }
  const release = await response.json().catch(() => null);
  const latestVersion = String((release && release.tag_name) || '').replace(/^[vV]/, '');
  if (!/^\d+\.\d+\.\d+$/.test(latestVersion)) return { updateAvailable: false, error: 'Bản release mới nhất không có số phiên bản hợp lệ.' };
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const exe = assets.find(asset => /\.exe$/i.test(String(asset.name || '')));
  const downloadUrl = (exe && exe.browser_download_url) || release.html_url || '';
  const cleanCurrent = String(currentVersion || '').replace(/^[vV]/, '');
  if (compareVersions(latestVersion, cleanCurrent) <= 0) return { updateAvailable: false, latestVersion, currentVersion: cleanCurrent, downloadUrl };
  if (skipped && compareVersions(latestVersion, skipped) === 0) return { updateAvailable: false, skipped: true, latestVersion, currentVersion: cleanCurrent, downloadUrl };
  return { updateAvailable: true, latestVersion, currentVersion: cleanCurrent, downloadUrl, releaseUrl: release.html_url || '', releaseNotes: String(release.body || '').slice(0, 800) };
}

// Tải file cài đặt .exe về máy (luồng stream, không giữ cả file trong RAM).
// onProgress({ received, total }) được gọi theo từng chunk tải về.
// Lỗi giữa chừng thì xóa file dở. Trả về { filePath, size }.
async function downloadUpdateFile({ url, destDir, fileName, onProgress }) {
  const response = await fetch(url, {
    headers: { accept: 'application/octet-stream', 'user-agent': 'GumballZ-TikTok-Shop-Manager' },
    signal: AbortSignal.timeout(10 * 60 * 1000)
  });
  if (!response.ok || !response.body) throw new Error(`Không tải được bản cập nhật (mã ${response.status}).`);
  fs.mkdirSync(String(destDir || ''), { recursive: true });
  const filePath = path.join(String(destDir || ''), fileName);
  const total = Number(response.headers.get('content-length') || 0);
  let received = 0;
  const source = Readable.fromWeb(response.body);
  source.on('data', chunk => {
    received += chunk.length;
    if (onProgress) onProgress({ received, total });
  });
  try {
    await pipeline(source, fs.createWriteStream(filePath));
  } catch (error) {
    try { fs.unlinkSync(filePath); } catch (_e) { /* file chưa kịp tạo */ }
    throw error;
  }
  const size = fs.statSync(filePath).size;
  if (size < 1024) {
    try { fs.unlinkSync(filePath); } catch (_e) { /* bỏ qua */ }
    throw new Error('File tải về quá nhỏ, có thể tải lỗi.');
  }
  return { filePath, size };
}

module.exports = { compareVersions, getSkippedVersion, saveSkippedVersion, checkForUpdate, downloadUpdateFile };
