"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const {
  execFileSync
} = require("child_process");
const PUBLIC_KEY_PEM = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEArsWCfuZhon19hf6gdHm4Inp86QsHnMU7ZG/YU+7kGZI=\n-----END PUBLIC KEY-----\n";
function getActivationFingerprint(machineId, issuedAt) {
  const normalizedMachineId = String(machineId || "").trim().toUpperCase();
  const timestamp = Number(issuedAt);
  return crypto.createHash("md5")
    .update(`GumballZ-${timestamp}-${normalizedMachineId}`, "utf8")
    .digest("hex")
    .slice(0, 16);
}
let _cachedMachineId = null;
function readWindowsMachineFingerprint() {
  let _0x4a5e9a = "";
  try {
    const _0x28caf6 = execFileSync("reg.exe", ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 2500
    });
    const _0x34fe33 = _0x28caf6.match(/MachineGuid\s+REG_SZ\s+([A-Za-z0-9-]+)/i);
    if (_0x34fe33) {
      _0x4a5e9a = _0x34fe33[1].trim();
    }
  } catch (_0x76126e) {}
  let _0x1382ab = "";
  try {
    const _0x57ed89 = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", "(Get-CimInstance Win32_ComputerSystemProduct).UUID"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 3500
    });
    const _0xec5110 = String(_0x57ed89 || "").trim();
    if (_0xec5110 && !/FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF/i.test(_0xec5110)) {
      _0x1382ab = _0xec5110;
    }
  } catch (_0x430a3b) {}
  if (!_0x4a5e9a && !_0x1382ab) {
    return `fallback|${os.hostname()}|${os.arch()}|${(os.cpus()[0] || {}).model || ""}`;
  }
  return `win32|${_0x4a5e9a}|${_0x1382ab}`;
}
function readMacMachineFingerprint() {
  let _0x5da466 = "";
  try {
    const _0xd2c825 = execFileSync("ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], {
      encoding: "utf8",
      timeout: 2500
    });
    const _0x27f397 = _0xd2c825.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/i);
    if (_0x27f397) {
      _0x5da466 = _0x27f397[1].trim();
    }
  } catch (_0x417e26) {}
  if (!_0x5da466) {
    try {
      const _0x57ac30 = execFileSync("system_profiler", ["SPHardwareDataType"], {
        encoding: "utf8",
        timeout: 3500
      });
      const _0x46b125 = _0x57ac30.match(/Hardware UUID:\s*([A-Za-z0-9-]+)/i);
      if (_0x46b125) {
        _0x5da466 = _0x46b125[1].trim();
      }
    } catch (_0x1f19df) {}
  }
  if (!_0x5da466) {
    return `fallback|${os.hostname()}|${os.arch()}|${(os.cpus()[0] || {}).model || ""}`;
  }
  return `darwin|${_0x5da466}|${os.arch()}`;
}
function readLinuxMachineFingerprint() {
  for (const _0x182e94 of ["/etc/machine-id", "/var/lib/dbus/machine-id"]) {
    try {
      if (fs.existsSync(_0x182e94)) {
        const _0x39d475 = fs.readFileSync(_0x182e94, "utf8").trim();
        if (_0x39d475) {
          return `linux|${_0x39d475}`;
        }
      }
    } catch (_0x1bdb15) {}
  }
  return `fallback|${os.hostname()}|${os.arch()}`;
}
function getMachineId() {
  if (_cachedMachineId) {
    return _cachedMachineId;
  }
  let _0x5b6ce6 = "";
  let _0x28625d = "SYS";
  if (process.platform === "win32") {
    _0x28625d = "WIN";
    _0x5b6ce6 = readWindowsMachineFingerprint();
  } else if (process.platform === "darwin") {
    _0x28625d = "MAC";
    _0x5b6ce6 = readMacMachineFingerprint();
  } else {
    _0x28625d = "LNX";
    _0x5b6ce6 = readLinuxMachineFingerprint();
  }
  const _0x5348f9 = crypto.createHash("sha256").update(_0x5b6ce6).digest("hex").toUpperCase().slice(0, 16);
  _cachedMachineId = `GBZ-${_0x28625d}-${_0x5348f9.slice(0, 4)}-${_0x5348f9.slice(4, 8)}-${_0x5348f9.slice(8, 12)}-${_0x5348f9.slice(12, 16)}`;
  return _cachedMachineId;
}
function verifyActivationKey(_0x3584fe, _0x3391fe = getMachineId()) {
  const _0x3f99da = String(_0x3584fe || "").replace(/\s+/g, "").trim();
  if (!_0x3f99da) {
    return {
      valid: false,
      reason: "Vui lòng nhập Mã Kích Hoạt!"
    };
  }
  const keyPrefix = "GumballZ-TT-";
  if (!_0x3f99da.startsWith(keyPrefix)) {
    return { valid: false, reason: "Invalid activation key prefix." };
  }
  const _0x542d57 = _0x3f99da.slice(keyPrefix.length);
  const _0x59e4eb = _0x542d57.indexOf(".");
  if (_0x59e4eb <= 0 || _0x59e4eb === _0x542d57.length - 1) {
    return {
      valid: false,
      reason: "Mã kích hoạt bị thiếu dữ liệu hoặc chữ ký."
    };
  }
  const _0x5dca24 = _0x542d57.slice(0, _0x59e4eb);
  const _0x145f9d = _0x542d57.slice(_0x59e4eb + 1);
  try {
    const _0x4c4162 = Buffer.from(_0x145f9d, "base64url");
    if (_0x4c4162.length !== 64) {
      return {
        valid: false,
        reason: "Chữ ký mã kích hoạt không đúng độ dài."
      };
    }
    const _0x32d700 = crypto.verify(null, Buffer.from(_0x5dca24, "utf8"), PUBLIC_KEY_PEM, _0x4c4162);
    if (!_0x32d700) {
      return {
        valid: false,
        reason: "Mã kích hoạt giả mạo hoặc không đúng chữ ký chính chủ!"
      };
    }
  } catch (_0x2e1ce6) {
    return {
      valid: false,
      reason: "Không thể xác thực chữ ký của mã kích hoạt."
    };
  }
  let _0x5d6870 = null;
  try {
    const _0xede677 = Buffer.from(_0x5dca24, "base64url").toString("utf8");
    _0x5d6870 = JSON.parse(_0xede677);
  } catch (_0x249cb0) {
    return {
      valid: false,
      reason: "Dữ liệu bên trong mã kích hoạt bị lỗi."
    };
  }
  if (!_0x5d6870 || typeof _0x5d6870 !== "object") {
    return {
      valid: false,
      reason: "Cấu trúc mã kích hoạt không hợp lệ."
    };
  }
  const _0x403030 = String(_0x5d6870.m || "").trim().toUpperCase();
  if (_0x403030 !== "*" && _0x403030 !== String(_0x3391fe || "").toUpperCase()) {
    return {
      valid: false,
      reason: `Mã kích hoạt này thuộc về máy khác (${_0x403030}), không dùng được trên máy này (${_0x3391fe})!`
    };
  }
  const issuedAt = Number(_0x5d6870.i || 0);
  if (_0x5d6870.h !== undefined) {
    const suppliedFingerprint = String(_0x5d6870.h || "").toLowerCase();
    if (_0x403030 === "*" || !Number.isSafeInteger(issuedAt) || issuedAt <= 0 || !/^[a-f0-9]{16}$/.test(suppliedFingerprint)) {
      return { valid: false, reason: "Dấu băm MD5 hoặc timestamp trong key không hợp lệ." };
    }
    const expectedFingerprint = getActivationFingerprint(_0x403030, issuedAt);
    const suppliedBytes = Buffer.from(suppliedFingerprint, "ascii");
    const expectedBytes = Buffer.from(expectedFingerprint, "ascii");
    if (!crypto.timingSafeEqual(suppliedBytes, expectedBytes)) {
      return { valid: false, reason: "Dấu băm MD5 không khớp Machine ID hoặc timestamp." };
    }
  }
  const _0x4a4634 = Number(_0x5d6870.e || 0);
  if (_0x4a4634 > 0 && Date.now() > _0x4a4634) {
    const _0x5022f1 = new Date(_0x4a4634).toLocaleDateString("vi-VN");
    return {
      valid: false,
      reason: `Mã kích hoạt đã hết hạn vào ngày ${_0x5022f1}. Vui lòng gia hạn với Admin!`
    };
  }
  return {
    valid: true,
    machineId: _0x3391fe,
    boundMachine: _0x403030,
    customer: String(_0x5d6870.c || "Khách hàng"),
    plan: String(_0x5d6870.p || (_0x4a4634 === 0 ? "Vĩnh viễn" : "Có thời hạn")),
    expiresAt: _0x4a4634,
    issuedAt: issuedAt,
    rawKey: _0x3f99da
  };
}
function getLicenseFilePath(_0x1d85ce) {
  return path.join(_0x1d85ce, "license.key");
}
function checkSavedLicense(_0x139c94) {
  const _0x14f8ef = getMachineId();
  const _0x4c4fe2 = getLicenseFilePath(_0x139c94);
  if (!fs.existsSync(_0x4c4fe2)) {
    return {
      valid: false,
      machineId: _0x14f8ef,
      reason: "Chưa kích hoạt bản quyền trên máy này."
    };
  }
  try {
    const _0xfe8547 = fs.readFileSync(_0x4c4fe2, "utf8").trim();
    const _0x33ec0a = verifyActivationKey(_0xfe8547, _0x14f8ef);
    return {
      ..._0x33ec0a,
      machineId: _0x14f8ef
    };
  } catch (_0x22a54d) {
    return {
      valid: false,
      machineId: _0x14f8ef,
      reason: _0x22a54d.message || "Lỗi đọc file bản quyền."
    };
  }
}
function activateAndSaveLicense(_0x1a6145, _0x413d93) {
  const _0x23adeb = getMachineId();
  const _0x343c92 = verifyActivationKey(_0x413d93, _0x23adeb);
  if (!_0x343c92.valid) {
    return _0x343c92;
  }
  fs.mkdirSync(_0x1a6145, {
    recursive: true
  });
  fs.writeFileSync(getLicenseFilePath(_0x1a6145), _0x343c92.rawKey, "utf8");
  return _0x343c92;
}
function clearSavedLicense(_0x20274b) {
  const _0x408553 = getLicenseFilePath(_0x20274b);
  if (fs.existsSync(_0x408553)) {
    fs.unlinkSync(_0x408553);
  }
}
// Mã nội dung chuyển khoản mua key vĩnh viễn (299.000đ).
// Tạo ngẫu nhiên 1 lần trên máy này rồi lưu vào purchase-code.json trong
// thư mục userData của app: tắt app mở lại vẫn giữ nguyên mã đó để admin
// đối soát bill. File hỏng/mất thì tạo mã mới, không làm ảnh hưởng key đã kích hoạt.
const PURCHASE_PRICE_VND = 299000;
const PURCHASE_BANK = { bank: "OCB", accountNumber: "0388205003", accountName: "NGUYEN QUOC HUNG" };
const PURCHASE_CODE_RE = /^GZTT-[A-HJ-NP-Z2-9]{6}$/;
function generatePurchaseCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.randomBytes(6);
  let suffix = "";
  for (const byte of bytes) suffix += alphabet[byte % alphabet.length];
  return `GZTT-${suffix}`;
}
function getOrCreatePurchaseCode(userDataDir) {
  const dir = String(userDataDir || "");
  const filePath = path.join(dir, "purchase-code.json");
  try {
    const stored = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const code = String((stored && stored.code) || "").trim().toUpperCase();
    if (PURCHASE_CODE_RE.test(code)) {
      return { code, amount: PURCHASE_PRICE_VND, ...PURCHASE_BANK, zalo: "0388205003" };
    }
  } catch (_e) { /* file chưa có hoặc hỏng -> tạo mã mới bên dưới */ }
  const code = generatePurchaseCode();
  try {
    fs.mkdirSync(dir, { recursive: true });
    const temp = `${filePath}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ code, machineId: getMachineId(), createdAt: Date.now() }, null, 2), "utf8");
    fs.renameSync(temp, filePath);
  } catch (_e) { /* vẫn trả mã cho phiên này; lần mở sau sẽ tạo lại nếu ghi file thất bại */ }
  return { code, amount: PURCHASE_PRICE_VND, ...PURCHASE_BANK, zalo: "0388205003" };
}
module.exports = {
  getMachineId: getMachineId,
  getActivationFingerprint: getActivationFingerprint,
  verifyActivationKey: verifyActivationKey,
  checkSavedLicense: checkSavedLicense,
  activateAndSaveLicense: activateAndSaveLicense,
  clearSavedLicense: clearSavedLicense,
  getOrCreatePurchaseCode: getOrCreatePurchaseCode,
  PURCHASE_PRICE_VND: PURCHASE_PRICE_VND
};
