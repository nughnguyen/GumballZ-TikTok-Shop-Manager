'use strict';
(async () => {
  const bridge = window.shopManager;
  const machineBox = document.querySelector('#machineId');
  const status = document.querySelector('#status');
  const show = (message, ok = false) => { status.textContent = message; status.className = `status${ok ? ' ok' : ''}`; };
  // Mã nội dung chuyển khoản mua key 299k: tạo 1 lần trên máy này, lưu lại,
  // tắt app mở lại vẫn giữ nguyên mã đó để admin đối soát bill.
  try {
    const purchase = await bridge.getPurchaseCode();
    const code = String(purchase.code || '').trim();
    document.querySelector('#payCode').textContent = code || 'Không tạo được mã';
    if (code) {
      document.querySelector('#payQr').src = `https://img.vietqr.io/image/OCB-0388205003-payos.svg?amount=299000&addInfo=${encodeURIComponent(code)}&accountName=NGUYEN+QUOC+HUNG`;
      document.querySelector('#copyPayCode').onclick = async () => { try { await bridge.copyMachineId(code); show('Đã sao chép nội dung chuyển khoản.', true); } catch (error) { show(error.message); } };
    }
  } catch (error) {
    document.querySelector('#payCode').textContent = 'Không tạo được mã — mở lại app để thử lại';
    show(`Không tạo được mã chuyển khoản: ${error.message}`);
  }
  try { const info = await bridge.getMachineId(); machineBox.textContent = info.machineId || 'Không xác định'; }
  catch (error) { machineBox.textContent = 'Không đọc được Machine ID'; show(error.message); }
  document.querySelector('#copyMachine').onclick = async () => { try { await bridge.copyMachineId(machineBox.textContent); show('Đã sao chép Machine ID.', true); } catch (error) { show(error.message); } };
  document.querySelector('#copyPayAccount').onclick = async () => { try { await bridge.copyMachineId('0388205003'); show('Đã sao chép số tài khoản OCB.', true); } catch (error) { show(error.message); } };
  document.querySelectorAll('[data-open]').forEach(button => button.onclick = () => bridge.openExternal(button.dataset.open));
  document.querySelector('#trialBtn').onclick = async () => {
    try { await bridge.openExternal('https://zalo.me/0388205003'); show('Đang mở Zalo — nhắn Admin để nhận key dùng thử 2 giờ (không cần gửi Machine ID).', true); }
    catch (error) { show(error.message); }
  };
  document.querySelector('#activate').onclick = async () => {
    const key = document.querySelector('#licenseKey').value.trim();
    if (!key) return show('Nhập key GumballZ-TT- để tiếp tục.');
    try { const result = await bridge.activateLicense(key); if (result.valid) { const extra = result.expiresAt ? ` Dùng thử đến ${new Date(Number(result.expiresAt)).toLocaleString('vi-VN')}.` : ''; show(`Kích hoạt thành công.${extra} Đang mở ứng dụng.`, true); } else show(result.reason || 'Key không hợp lệ.'); }
    catch (error) { show(`Kích hoạt thất bại: ${error.message}`); }
  };
})();
