'use strict';
// Nhập loạt bằng CSV: parse + chuẩn hoá tiêu đề cột + giờ đăng + file mẫu.
// Module thuần, không phụ thuộc Electron để test được bằng node thuần.
const HEADER_ALIASES = {
  video: ['video', 'videopath', 'file', 'duongdan', 'duongdanvideo'],
  account: ['account', 'taikhoan', 'kenh', 'creator', 'taikhoancreator'],
  title: ['title', 'caption', 'tieude', 'mota', 'noidung'],
  product: ['product', 'productid', 'sanpham', 'masanpham'],
  anchor: ['anchor', 'anchortitle', 'tengiohang', 'giohang', 'tengio'],
  schedule: ['schedule', 'thoigian', 'lich', 'time', 'ngaygio', 'giodang'],
  ai: ['ai', 'aigenerated', 'aicreate']
};
const REQUIRED = ['video', 'account', 'title', 'product', 'anchor'];
const OPTIONAL = ['schedule', 'ai'];
function normalizeHeader(raw) {
  return String(raw || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[\s_]+/g, '');
}
function parseCsv(text) {
  const input = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], field = '', inQuotes = false, i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') { field += '"'; i += 2; }
        else { inQuotes = false; i++; }
      } else { field += ch; i++; }
    } else if (ch === '"') {
      if (field.length === 0) { inQuotes = true; i++; }
      else { field += ch; i++; }
    } else if (ch === ',') { row.push(field); field = ''; i++; }
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(value => value.trim() !== '')) rows.push(row);
      row = []; i++;
    } else { field += ch; i++; }
  }
  if (field !== '' || row.length) { row.push(field); if (row.some(value => value.trim() !== '')) rows.push(row); }
  return rows;
}
function parseCsvTable(text) {
  const rows = parseCsv(text);
  if (!rows.length) throw new Error('File CSV trống.');
  const keyByIndex = rows[0].map(normalizeHeader).map(header => {
    for (const [key, aliases] of Object.entries(HEADER_ALIASES)) if (aliases.includes(header)) return key;
    return null;
  });
  const missing = REQUIRED.filter(key => !keyByIndex.includes(key));
  if (missing.length) throw new Error(`Thiếu cột bắt buộc: ${missing.join(', ')} (cột cần có: video, account, title, product, anchor; cột tùy chọn: schedule, ai).`);
  const data = [];
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i];
    const values = {};
    keyByIndex.forEach((key, idx) => { if (key) values[key] = (cells[idx] || '').trim(); });
    data.push({ line: i + 1, values });
  }
  if (!data.length) throw new Error('File CSV chỉ có tiêu đề, chưa có dòng dữ liệu nào.');
  return { rows: data };
}
// Giờ đăng: "2026-12-03 09:00", "2026-12-03 09:00:30", ISO "2026-12-03T09:00:00"
// hoặc chỉ ngày "2026-12-03" (mặc định 09:00 giờ địa phương). Trống -> null.
function parseSchedule(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  let normalized = raw;
  const dateTime = raw.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (dateTime) normalized = `${dateTime[1]}-${dateTime[2]}-${dateTime[3]}T${dateTime[4]}:${dateTime[5]}:${dateTime[6] || '00'}`;
  else if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) normalized = `${raw}T09:00:00`;
  const ms = new Date(normalized).getTime();
  return Number.isFinite(ms) ? ms : null;
}
function buildCsvTemplate() {
  return [
    'video,account,title,product,anchor,schedule,ai',
    'videos/video1.mp4,OPEN_ID_KENH_1,Giảm giá hôm nay,1234567890,Deal hôm nay,2026-12-03 09:00,0',
    'videos/video2.mp4,OPEN_ID_KENH_2,Siêu phẩm mới về,1234567890,Deal hôm nay,2026-12-03 09:10,0'
  ].join('\r\n') + '\r\n';
}
module.exports = { HEADER_ALIASES, REQUIRED, OPTIONAL, normalizeHeader, parseCsv, parseCsvTable, parseSchedule, buildCsvTemplate };
