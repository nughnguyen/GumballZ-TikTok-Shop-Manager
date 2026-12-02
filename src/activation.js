'use strict';
(async () => {
  const bridge = window.shopManager;
  const machineBox = document.querySelector('#machineId');
  const status = document.querySelector('#status');
  const show = (message, ok = false) => { status.textContent = message; status.className = `status${ok ? ' ok' : ''}`; };
  try { const info = await bridge.getMachineId(); machineBox.textContent = info.machineId || 'Không xác định'; }
  catch (error) { machineBox.textContent = 'Không đọc được Machine ID'; show(error.message); }
  document.querySelector('#copyMachine').onclick = async () => { try { await bridge.copyMachineId(machineBox.textContent); show('Đã sao chép Machine ID.', true); } catch (error) { show(error.message); } };
  document.querySelector('#copyBank').onclick = async () => { try { await bridge.copyMachineId('0388205003'); show('Đã sao chép số tài khoản OCB.', true); } catch (error) { show(error.message); } };
  document.querySelectorAll('[data-open]').forEach(button => button.onclick = () => bridge.openExternal(button.dataset.open));
  document.querySelector('#activate').onclick = async () => {
    const key = document.querySelector('#licenseKey').value.trim();
    if (!key) return show('Nhập key GumballZ-TT- để tiếp tục.');
    try { const result = await bridge.activateLicense(key); show(result.valid ? 'Kích hoạt thành công, đang mở ứng dụng.' : (result.reason || 'Key không hợp lệ.'), Boolean(result.valid)); }
    catch (error) { show(`Kích hoạt thất bại: ${error.message}`); }
  };
  document.querySelector('#buyLicense').onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    show('Đang mở trang thanh toán. Sau khi ngân hàng xác nhận, app sẽ tự kích hoạt; vui lòng giữ app đang mở.');
    try { const result = await bridge.purchaseLicense(); show(result.valid ? 'Thanh toán đã xác nhận, app đã kích hoạt.' : 'Chưa xác nhận được giao dịch.', Boolean(result.valid)); }
    catch (error) { show(error.message || 'Không thể tạo hoặc xác nhận đơn thanh toán.'); }
    finally { button.disabled = false; }
  };
})();
