'use strict';
// Chỉ chạy lúc build (npm run dist -> predist): tạo src/assets/icon.ico
// từ logo PNG để electron-builder dùng làm icon cho file .exe và installer.
// File .ico được tạo ra lúc build, không commit (đã cho vào .gitignore).
const fs = require('node:fs');
const path = require('node:path');
const pngToIcoModule = require('png-to-ico');
const pngToIco = pngToIcoModule.default || pngToIcoModule;
const pngPath = path.join(__dirname, '..', 'src', 'assets', 'gumballz-ai-logo.png');
const icoPath = path.join(__dirname, '..', 'src', 'assets', 'icon.ico');
(async () => {
  if (!fs.existsSync(pngPath)) { console.log('build-icon: không thấy logo PNG, bỏ qua bước tạo icon.'); return; }
  const buffer = await pngToIco(fs.readFileSync(pngPath));
  fs.writeFileSync(icoPath, buffer);
  console.log(`build-icon: đã tạo ${icoPath} (${buffer.length} bytes).`);
})().catch(error => { console.error(`build-icon thất bại: ${error.message}`); process.exit(1); });
