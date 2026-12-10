'use strict';
// Cấp key GumballZ TikTok Shop Manager: node issue-key.cjs <Machine ID> [Tên khách] [số ngày] [số giờ] [số phút]
// 4 gói chung cho cả 3 app (theo mẫu hộp thoại nhập key):
// - Dùng thử 7 ngày (miễn phí, 1 lần/máy): node issue-key.cjs GBZ-WIN-XXXX-XXXX-XXXX-XXXX "Tên khách" 7
//   Máy đã nhận key dùng thử rồi thì script từ chối (ghi trong trials.json).
// - Gói 30 ngày 199.000đ: ... "Tên khách" 30
// - Gói 1 năm 399.000đ:    ... "Tên khách" 365
// - Gói vĩnh viễn 799.000đ: ... "Tên khách" 0
// - Key test không cần Machine ID (dùng '*' làm machine, phải có hạn):
//   node issue-key.cjs "*" "Khách dùng thử" 0 2        (2 giờ, mọi máy)
//   node issue-key.cjs "*" "Admin test" 0 0 10          (10 phút, mọi máy)
// Chỉ dùng MỘT trong ba: ngày / giờ / phút. 0 ngày = vĩnh viễn (chỉ cho key gắn máy).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const PREFIX = 'GumballZ-TT-';
const machineId = String(process.argv[2] || '').trim().toUpperCase();
const customer = String(process.argv[3] || 'TikTok Shop Manager customer').trim();
const days = Number(process.argv[4] ?? 0);
const hours = Number(process.argv[5] ?? 0);
const minutes = Number(process.argv[6] ?? 0);
// Key dùng thử/test không cần Machine ID: dùng '*' làm machine, bỏ dấu băm h
// (verifier chấp nhận m='*' khi không có h). Key này dùng được trên mọi
// máy nhưng vẫn tự hết hạn theo thời gian đã cấp.
const machineFree = machineId === '*';
if (!machineFree && !/^GBZ-[A-Z0-9]+(?:-[A-Z0-9]+){4}$/.test(machineId)) throw new Error('Provide the exact GBZ machine ID shown in the app, or * for a machine-free trial/test key.');
if (!Number.isInteger(days) || days < 0 || days > 36500) throw new Error('days must be an integer from 0 to 36500 (0 means lifetime).');
if (!Number.isInteger(hours) || hours < 0 || hours > 8760) throw new Error('hours must be an integer from 0 to 8760 (0 means no hour limit).');
if (!Number.isInteger(minutes) || minutes < 0 || minutes > 43200) throw new Error('minutes must be an integer from 0 to 43200 (0 means no minute limit).');
if ((days > 0 ? 1 : 0) + (hours > 0 ? 1 : 0) + (minutes > 0 ? 1 : 0) > 1) throw new Error('Use only one of days, hours, or minutes.');
if (machineFree && days > 0) throw new Error('Machine-free keys are trial/test only: use hours or minutes, not days.');
if (machineFree && days === 0 && hours === 0 && minutes === 0) throw new Error('Machine-free keys are trial/test only and must expire: give hours or minutes.');
// Dùng thử 7 ngày chỉ 1 lần/máy: ghi Machine ID vào trials.json, máy đã có
// trong danh sách thì từ chối cấp thêm.
const trialsPath = path.join(__dirname, 'trials.json');
if (!machineFree && days === 7) {
  let trials = [];
  try { trials = JSON.parse(fs.readFileSync(trialsPath, 'utf8')); } catch { trials = []; }
  if (!Array.isArray(trials)) trials = [];
  if (trials.some((t) => String(t.machineId || '').toUpperCase() === machineId)) {
    throw new Error(`May ${machineId} da nhan key dung thu 7 ngay roi (xem trials.json).`);
  }
  trials.push({ machineId, customer, issuedAt: Date.now() });
  fs.writeFileSync(trialsPath, JSON.stringify(trials, null, 2), 'utf8');
}
const privatePath = path.join(__dirname, 'private-key.pem');
if (!fs.existsSync(privatePath)) throw new Error('TikTok Manager issuer key is missing. Keep and restore its original private-key.pem.');
const issuedAt = Date.now();
const fingerprint = machineFree ? '' : crypto.createHash('md5').update(`GumballZ-${issuedAt}-${machineId}`).digest('hex').slice(0,16);
const expiresAt = days > 0 ? issuedAt + days * 86400000 : hours > 0 ? issuedAt + hours * 3600000 : minutes > 0 ? issuedAt + minutes * 60000 : 0;
const plan = days > 0 ? `${days} days` : hours > 0 ? `Trial ${hours} hour${hours === 1 ? '' : 's'}` : minutes > 0 ? `Test ${minutes} minute${minutes === 1 ? '' : 's'}` : 'Perpetual';
const payload = machineFree
  ? { m: '*', e: expiresAt, c: customer, p: plan, i: issuedAt }
  : { m: machineId, e: expiresAt, c: customer, p: plan, i: issuedAt, h: fingerprint };
const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
const privateKey = fs.readFileSync(privatePath, 'utf8');
const signature = crypto.sign(null, Buffer.from(encoded), privateKey).toString('base64url');
const key = `${PREFIX}${encoded}.${signature}`;
process.stdout.write(key);
