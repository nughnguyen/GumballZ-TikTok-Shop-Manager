'use strict';
// Hộp thoại kích hoạt GumballZ TikTok Shop Manager — giao diện theo mẫu hộp
// thoại nhập key chung của 3 app GumballZ.
//
// Trái: nhập key GumballZ-TT-, chọn gói, Machine ID. Có 4 gói như mẫu chung:
// dùng thử 7 ngày (miễn phí, 1 lần/máy), 30 ngày 199.000đ, 1 năm 399.000đ,
// vĩnh viễn 799.000đ. Phải: quét mã VietQR OCB để thanh toán (mã CK riêng của
// máy, GZTT-XXXXXX, tạo 1 lần và không đổi khi tắt app mở lại; nội dung CK
// thêm mã gói, vd "GZTT-K7M2P9 30D") rồi gửi bill qua Zalo Admin 0388205003
// để nhận key đúng gói.
(async () => {
  const bridge = window.shopManager;
  const machineBox = document.querySelector('#mid');
  const status = document.querySelector('#msg');
  const show = (message, ok = false) => {
    status.textContent = message;
    status.className = ok ? '' : 'err';
  };
  const plan = () => document.querySelector('[name=p]:checked');
  const GOI = {
    TRIAL: { gia: 0, ten: 'Dùng thử 7 ngày' },
    '30D': { gia: 199000, ten: 'Gói 30 ngày' },
    '1Y': { gia: 399000, ten: 'Gói 1 năm' },
    LIFE: { gia: 799000, ten: 'Gói vĩnh viễn' },
  };

  // Mã nội dung chuyển khoản: tạo 1 lần trên máy này, lưu lại, tắt app mở
  // lại vẫn giữ nguyên mã đó để admin đối soát bill.
  let purchaseCode = '';
  let machineId = '';
  let bankInfo = null;

  const noiDungCk = () => (purchaseCode ? `${purchaseCode} ${plan().value}` : '');

  const render = () => {
    const p = plan();
    const trial = p.value === 'TRIAL';
    document.querySelector('#pay').hidden = trial;
    document.querySelector('#trial').hidden = !trial;
    if (trial || !purchaseCode) return;
    const goi = GOI[p.value];
    document.querySelector('#amount').textContent = `${goi.gia.toLocaleString('vi-VN')}đ`;
    document.querySelector('#note').textContent = noiDungCk();
    const qr = document.querySelector('#qr');
    qr.innerHTML = '';
    const img = document.createElement('img');
    img.alt = 'Mã QR thanh toán';
    img.src = `https://img.vietqr.io/image/OCB-0388205003-payos.svg?amount=${goi.gia}&addInfo=${encodeURIComponent(noiDungCk())}&accountName=NGUYEN+QUOC+HUNG`;
    qr.appendChild(img);
  };
  document.querySelectorAll('[name=p]').forEach((r) => { r.onchange = render; });

  try {
    const purchase = await bridge.getPurchaseCode();
    purchaseCode = String(purchase.code || '').trim();
    bankInfo = purchase;
    document.querySelector('#owner').textContent = purchase.accountName
      ? `${purchase.accountName} (${purchase.bank || 'OCB'} ${purchase.accountNumber || ''})`
      : '';
    if (!purchaseCode) {
      document.querySelector('#note').textContent = 'Không tạo được mã';
      document.querySelector('#qr').innerHTML = '<span>Không tạo được mã QR — mở lại app để thử lại.</span>';
    }
  } catch (error) {
    document.querySelector('#note').textContent = 'Không tạo được mã — mở lại app để thử lại';
    show(`Không tạo được mã chuyển khoản: ${error.message}`);
  }
  render();

  try {
    const info = await bridge.getMachineId();
    machineId = info.machineId || '';
    machineBox.value = machineId || 'Không xác định';
  } catch (error) {
    machineBox.value = 'Không đọc được Machine ID';
    show(error.message);
  }

  document.querySelector('#copy').onclick = async () => {
    try { await bridge.copyMachineId(machineBox.value); show('Đã sao chép Machine ID.', true); }
    catch (error) { show(error.message); }
  };
  document.querySelectorAll('[data-open]').forEach((button) => {
    button.onclick = () => bridge.openExternal(button.dataset.open);
  });

  document.querySelector('#zalo').onclick = async () => {
    if (!purchaseCode) return show('Chưa có mã chuyển khoản, thử mở lại app.', false);
    const goi = GOI[plan().value];
    const text = `Mình đã thanh toán ${goi.ten} (${goi.gia.toLocaleString('vi-VN')}đ), nội dung CK ${noiDungCk()}. Machine ID: ${machineId}`;
    try { await bridge.copyMachineId(text); show('Đã sao chép tin nhắn. Dán vào Zalo và đính kèm ảnh bill.', true); }
    catch (error) { show(error.message); }
    bridge.openExternal('https://zalo.me/0388205003');
  };

  document.querySelector('#start').onclick = async () => {
    try {
      await bridge.openExternal('https://zalo.me/0388205003');
      show('Đang mở Zalo — nhắn Admin để nhận key dùng thử 7 ngày (không cần gửi Machine ID).', true);
    } catch (error) { show(error.message); }
  };

  document.querySelector('#activate').onclick = async () => {
    const key = document.querySelector('#key').value.trim();
    if (!key) return show('Nhập key GumballZ-TT- để tiếp tục.');
    try {
      const result = await bridge.activateLicense(key);
      if (result.valid) {
        const extra = result.expiresAt ? ` Dùng đến ${new Date(Number(result.expiresAt)).toLocaleString('vi-VN')}.` : '';
        show(`Kích hoạt thành công.${extra} Đang mở ứng dụng.`, true);
      } else show(result.reason || 'Key không hợp lệ.');
    } catch (error) { show(`Kích hoạt thất bại: ${error.message}`); }
  };
})();
