'use strict';
const api = window.shopManager;
let state = { accounts: [], jobs: [], settings: {}, license: {} };
let pickedFiles = [];
let selectedAccounts = new Set();
const productCache = new Map();
const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
let toastTimer;
function toast(message, error = false) { const el=$('#toast'); el.textContent=message; el.style.background=error?'#a23d39':'#19364b'; el.classList.add('show'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove('show'),4200); }
function localDate(value) { if(!value)return '—'; return new Intl.DateTimeFormat('vi-VN',{dateStyle:'short',timeStyle:'short'}).format(new Date(Number(value))); }
function statusName(status) { return ({ scheduled:'Đã lên lịch', uploading:'Đang tải video', prechecking:'Đang tiền kiểm', publishing:'Đang gửi đăng', processing:'Đang xử lý', published:'Đã đăng', failed:'Thất bại', needs_review:'Cần kiểm tra', paused:'Tạm dừng', cancelled:'Đã hủy' })[status] || status; }
function renderAccounts() {
  $('#accountCount').textContent=state.accounts.length;
  $('#accounts').innerHTML=state.accounts.length ? state.accounts.map(account=>`<div class="account-row"><div class="account-meta"><div class="avatar">${esc((account.name||account.openId||'?').slice(0,1).toUpperCase())}</div><div><div class="account-id">${esc(account.name||account.openId)}</div><small>Creator · ${esc((account.scopes||[]).join(', ')||'Scopes sẽ được xác minh qua API')}</small></div></div><button class="link-btn" data-disconnect="${esc(account.id)}">Ngắt kết nối</button></div>`).join(''):'<div class="empty">Chưa kết nối tài khoản creator.</div>';
  $('#accounts').querySelectorAll('[data-disconnect]').forEach(button=>button.onclick=async()=>{if(!confirm('Ngắt kết nối tài khoản này?'))return;try{await api.disconnectCreator(button.dataset.disconnect);selectedAccounts.delete(button.dataset.disconnect);await refresh();}catch(e){toast(e.message,true);}});
  selectedAccounts=new Set([...selectedAccounts].filter(id=>state.accounts.some(a=>a.id===id)));
  renderAssignments();
}
function renderAssignments() {
  const box=$('#accountAssignments');
  if(!state.accounts.length){box.innerHTML='<div class="empty">Kết nối tài khoản creator trước.</div>';return;}
  const checks=state.accounts.map(a=>`<label class="account-check"><input type="checkbox" data-account-check="${esc(a.id)}" ${selectedAccounts.has(a.id)?'checked':''}><span>${esc(a.name||a.openId)}</span></label>`).join('');
  const rows=[...selectedAccounts].map(id=>{const account=state.accounts.find(a=>a.id===id);const products=productCache.get(id)||[];const options=products.length?products.map(p=>`<option value="${esc(p.id)}" ${assignmentValues.get(id)?.productId===String(p.id)?'selected':''}>${esc(p.name||p.product_name||p.title||p.id)}</option>`).join(''):'<option value="">Bấm tải sản phẩm</option>';const value=assignmentValues.get(id)||{};return `<div class="assignment-row" data-assignment="${esc(id)}"><b>${esc(account?.name||account?.openId||id)}</b><select data-product="${esc(id)}"><option value="">Chọn sản phẩm Showcase</option>${options}</select><input data-anchor="${esc(id)}" maxlength="29" placeholder="Tên giỏ hàng" value="${esc(value.anchorTitle||'')}"><button class="secondary" data-load-products="${esc(id)}">Tải sản phẩm</button></div>`}).join('');
  box.innerHTML=`<div class="account-checks">${checks}</div>${rows||'<p class="fine">Chọn một hoặc nhiều tài khoản để gán sản phẩm.</p>'}`;
  box.querySelectorAll('[data-account-check]').forEach(input=>input.onchange=()=>{if(input.checked)selectedAccounts.add(input.dataset.accountCheck);else selectedAccounts.delete(input.dataset.accountCheck);renderAssignments();});
  box.querySelectorAll('[data-product],[data-anchor]').forEach(input=>input.onchange=input.oninput=()=>{const id=input.dataset.product||input.dataset.anchor;const value=assignmentValues.get(id)||{};if(input.dataset.product)value.productId=input.value;else value.anchorTitle=input.value;assignmentValues.set(id,value);});
  box.querySelectorAll('[data-load-products]').forEach(button=>button.onclick=async()=>{button.disabled=true;button.textContent='Đang tải…';try{const list=await api.listProducts(button.dataset.loadProducts);productCache.set(button.dataset.loadProducts,list);for(const p of list){p.name=p.product_name||p.name||p.title||p.id;}renderAssignments();toast(`Đã tải ${list.length} sản phẩm từ Showcase.`);}catch(e){toast(e.message,true);}finally{button.disabled=false;}});
}
const assignmentValues = new Map();
function renderJobs() {
  $('#jobCount').textContent=state.jobs.filter(job=>!['cancelled','failed'].includes(job.status)).length;
  const tbody=$('#jobs');
  if(!state.jobs.length){tbody.innerHTML='<tr><td colspan="5" class="empty">Chưa có lịch đăng.</td></tr>';return;}
  tbody.innerHTML=state.jobs.map(job=>{const account=state.accounts.find(a=>a.id===job.accountId);const canCancel=job.status==='scheduled'||job.status==='paused';return `<tr><td><div class="job-title">${esc(job.filename)}</div><div class="job-sub">${esc(job.productName||job.productId)} · ${esc(job.caption.slice(0,85))}</div></td><td>${esc(account?.name||account?.openId||job.accountId)}</td><td>${localDate(job.scheduledAt)}</td><td><span class="status ${esc(job.status)}">${esc(statusName(job.status))}</span><div class="job-sub">${esc(job.message||'')}</div></td><td>${canCancel?`<button class="link-btn" data-cancel="${esc(job.id)}">Hủy</button>`:''}</td></tr>`}).join('');
  tbody.querySelectorAll('[data-cancel]').forEach(button=>button.onclick=async()=>{try{await api.cancelJob(button.dataset.cancel);await refresh();}catch(e){toast(e.message,true);}});
}
function renderSettings() {
  $('#proxyState').textContent=state.settings.proxyConfigured?'Proxy saved; leave blank to keep it.':'No proxy configured; blank uses direct connection.';
  $('#configState').textContent=state.settings.configured?'Đã lưu':'Chưa cấu hình';
  $('#configState').className=`pill${state.settings.configured?' blue':''}`;
  if(state.settings.appKey)$('#appKey').value=state.settings.appKey;
  if($('#autoStart'))$('#autoStart').checked=state.settings.autoStart!==false;
}
async function refresh() { state=await api.getSnapshot();renderAccounts();renderJobs();renderSettings();renderLicense(); }
// Đếm ngược thời gian còn lại của key dùng thử, cập nhật mỗi 30 giây.
// Key vĩnh viễn thì hiện "Bản quyền vĩnh viễn".
function renderLicense(){
  const pill=$('#licensePill'); if(!pill) return;
  const lic=state.license||{};
  if(!lic.valid){pill.textContent='Chưa kích hoạt';return;}
  if(!lic.expiresAt){pill.textContent='Bản quyền vĩnh viễn';return;}
  const left=Number(lic.expiresAt)-Date.now();
  if(left<=0){pill.textContent='Key đã hết hạn';return;}
  const mins=Math.floor(left/60000);const h=Math.floor(mins/60);const m=mins%60;
  pill.textContent=h>0?`Dùng thử còn ${h}h${String(m).padStart(2,'0')}p`:`Dùng thử còn ${m}p`;
}
setInterval(renderLicense,30000);
$('#settingsForm').onsubmit=async event=>{event.preventDefault();try{await api.saveSettings({appKey:$('#appKey').value,appSecret:$('#appSecret').value});$('#appSecret').value='';await refresh();toast('Đã lưu cấu hình mã hóa trên máy này.');}catch(e){toast(e.message,true);}};
$('#connectBtn').onclick=async()=>{try{const message=await api.connectCreator();toast(message);}catch(e){toast(e.message,true);}};
$('#settingsForm').onsubmit=async event=>{event.preventDefault();try{await api.saveSettings({appKey:$('#appKey').value,appSecret:$('#appSecret').value,proxyUrl:$('#proxyUrl').value,autoStart:$('#autoStart').checked});$('#appSecret').value='';$('#proxyUrl').value='';await refresh();toast('Settings saved. Proxy settings are encrypted on this device.');}catch(e){toast(e.message,true);}};
$('#clearProxyBtn').onclick=async()=>{try{await api.saveSettings({appKey:$('#appKey').value,clearProxy:true});$('#proxyUrl').value='';await refresh();toast('Proxy removed; direct connection is active.');}catch(e){toast(e.message,true);}};
$('#copyDonateAccount').onclick=async()=>{try{await api.copyMachineId('0388205003');toast('Đã sao chép số tài khoản OCB.');}catch(e){toast(e.message,true);}};
$('#checkUpdateBtn').onclick=async()=>{try{const r=await api.checkForUpdates();if(r.error)toast(r.error,true);else if(r.action==='update')toast(`Đang mở trang tải bản ${r.latestVersion}.`);else if(r.action==='installing')toast(`Đang cài đặt bản ${r.latestVersion}, app sẽ tự mở lại.`);else if(r.action==='downloaded')toast(`Đã tải xong bản ${r.latestVersion}, file lưu ở ${r.filePath||'thư mục bạn đã chọn'}.`);else if(r.action==='skipped')toast(`Đã bỏ qua phiên bản ${r.latestVersion}.`);else if(r.skipped)toast(`Đã có bản ${r.latestVersion} nhưng bạn đã chọn bỏ qua.`);else toast(`Bạn đang dùng bản mới nhất (${r.currentVersion}).`);}catch(e){toast(e.message,true);}};
// Hộp thoại cập nhật trong app (logo + phiên bản + ghi chú release).
api.onUpdateAvailable(data=>{
  $('#updateCurrent').textContent=data.currentVersion||'';
  $('#updateLatest').textContent=data.latestVersion||'';
  const notes=$('#updateNotes');
  if(data.releaseNotes){notes.textContent=data.releaseNotes;notes.hidden=false;}else notes.hidden=true;
  $('#updateModal').hidden=false;
});
function respondUpdate(choice){$('#updateModal').hidden=true;api.respondUpdate(choice).catch(e=>toast(e.message,true));}
$('#updateNowBtn').onclick=()=>respondUpdate('update');
$('#updateSkipBtn').onclick=()=>respondUpdate('skip');
$('#updateLaterBtn').onclick=()=>respondUpdate('later');
api.onUpdateProgress(data=>{if(data.phase==='started')toast(`Đang tải bản ${data.version}, xem tiến trình trên thanh taskbar.`);});
document.querySelectorAll('[data-support-url]').forEach(button=>button.onclick=async()=>{try{await api.openExternal(button.dataset.supportUrl);}catch(e){toast(e.message,true);}});
$('#refreshBtn').onclick=$('#reloadBtn').onclick=()=>refresh().catch(e=>toast(e.message,true));
$('#pickBtn').onclick=async()=>{try{pickedFiles=await api.pickVideos();$('#fileSummary').textContent=pickedFiles.length?`${pickedFiles.length} video đã chọn`: 'Chưa chọn file';}catch(e){toast(e.message,true);}};
$('#queueBtn').onclick=async()=>{
  if(!$('#consent').checked){toast('Hãy xác nhận quyền sử dụng video và đồng ý gửi video lên TikTok Shop.',true);return;}
  if(!pickedFiles.length){toast('Chọn ít nhất một video.',true);return;}
  if(!selectedAccounts.size){toast('Chọn ít nhất một creator account.',true);return;}
  const schedule=new Date($('#scheduleAt').value).getTime();
  if(!Number.isFinite(schedule)||schedule<Date.now()+60000){toast('Chọn thời điểm đăng trong tương lai, cách hiện tại ít nhất một phút.',true);return;}
  const caption=$('#caption').value.trim();if(!caption){toast('Nhập caption cho video.',true);return;}
  const jobs=[];
  for(const id of selectedAccounts){const assignment=assignmentValues.get(id)||{};const product=(productCache.get(id)||[]).find(p=>String(p.id)===String(assignment.productId));if(!product||!assignment.anchorTitle){toast(`Chọn sản phẩm và tên giỏ hàng cho ${state.accounts.find(a=>a.id===id)?.name||id}.`,true);return;}
    for(let i=0;i<pickedFiles.length;i++)jobs.push({accountId:id,filePath:pickedFiles[i],productId:String(product.id),productName:product.name||product.product_name||product.title||product.id,anchorTitle:assignment.anchorTitle.trim(),caption,scheduledAt:schedule+(i*10*60*1000),aiGenerated:$('#aiGenerated').checked,consentToPublish:true});
  }
  try{const added=await api.addJobs(jobs);pickedFiles=[];$('#fileSummary').textContent='Chưa chọn file';await refresh();toast(`Đã xếp ${added.length} job. Video cùng tài khoản chạy tuần tự cách nhau 10 phút.`);}catch(e){toast(e.message,true);}
};
$('#csvTemplateBtn').onclick=async()=>{try{const text=await api.getCsvTemplate();const blob=new Blob(['\uFEFF'+text],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='gumballz-csv-mau.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),5000);toast('Đã tải file mẫu CSV.');}catch(e){toast(e.message,true);}};
$('#importCsvBtn').onclick=async()=>{
  if(!$('#consent').checked){toast('Tick ô xác nhận quyền sử dụng video trước khi nhập loạt bằng CSV.',true);return;}
  try{
    const result=await api.importCsv();
    if(result.canceled)return;
    await refresh();
    const el=$('#csvResult');
    if(result.failed.length){
      el.hidden=false;
      el.innerHTML=`<p>Đã tạo <b>${result.created}</b> job, <b>${result.failed.length}</b> dòng lỗi:</p><ul>${result.failed.map(f=>`<li>Dòng ${f.row}: ${esc(f.reason)}</li>`).join('')}</ul>`;
      toast(`Đã tạo ${result.created} job, ${result.failed.length} dòng lỗi — xem chi tiết bên dưới.`,true);
    }else{
      el.hidden=true;
      toast(`Đã tạo ${result.created} job từ file CSV.`);
    }
  }catch(e){toast(e.message,true);}
};
api.onDataChanged(data=>{state=data;renderAccounts();renderJobs();renderSettings();});
(async()=>{try{const cfg=await api.connectivity();const display=`Callback cần đăng ký: ${cfg.callbackUrl}`;$('#queueHint').textContent=display;const dt=new Date(Date.now()+5*60*1000);dt.setMinutes(Math.ceil(dt.getMinutes()/5)*5,0,0);$('#scheduleAt').value=`${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}T${String(dt.getHours()).padStart(2,'0')}:${String(dt.getMinutes()).padStart(2,'0')}`;await refresh();}catch(e){toast(e.message,true);}})();
