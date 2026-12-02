'use strict';
const api = window.shopManager;
let state = { accounts: [], jobs: [], settings: {}, license: {} };
let pickedVideos = [];
let selectedAccountId = null;
let jobFilter = 'all';
let jobSearch = '';
let selectedJobs = new Set();
const productCache = new Map();
const assignmentValues = new Map();
let renderedProductFor = undefined;
const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
let toastTimer;
function toast(message, error = false) { const el=$('#toast'); el.textContent=message; el.style.background=error?'#a23d39':'#19364b'; el.classList.add('show'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove('show'),4200); }
function localDate(value) { if(!value)return '—'; return new Intl.DateTimeFormat('vi-VN',{dateStyle:'short',timeStyle:'short'}).format(new Date(Number(value))); }
function statusName(status) { return ({ scheduled:'Đã lên lịch', uploading:'Đang tải video', prechecking:'Đang tiền kiểm', publishing:'Đang gửi đăng', processing:'Đang xử lý', published:'Đã đăng', failed:'Thất bại', needs_review:'Cần kiểm tra', paused:'Tạm dừng', cancelled:'Đã hủy' })[status] || status; }
function accountName(account) { return account?.name || account?.openId || ''; }
function selectedAccount() { return state.accounts.find(a=>a.id===selectedAccountId) || null; }
function ensureSelection() {
  if(!state.accounts.length){ selectedAccountId=null; return; }
  if(!selectedAccountId || !state.accounts.some(a=>a.id===selectedAccountId)) selectedAccountId=state.accounts[0].id;
}
function toLocalInput(ms) { const d=new Date(ms); const p=n=>String(n).padStart(2,'0'); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }
function baseScheduleTime() {
  const raw=$('#defaultScheduleAt')?.value;
  const ms=raw?new Date(raw).getTime():NaN;
  if(Number.isFinite(ms) && ms>Date.now()) return ms;
  const dt=new Date(Date.now()+5*60*1000); dt.setMinutes(Math.ceil(dt.getMinutes()/5)*5,0,0); return dt.getTime();
}
function defaultScheduleAt(index) {
  const gap=Math.max(1, Number($('#defaultGapMinutes')?.value||10));
  return baseScheduleTime()+index*gap*60*1000;
}
let currentPage='accounts';
function showPage(page){
  currentPage=page;
  document.querySelectorAll('.tab-btn').forEach(b=>b.classList.toggle('active', b.dataset.page===page));
  document.querySelectorAll('.page').forEach(p=>{ p.hidden = p.id!==`page-${page}`; });
}
document.querySelectorAll('.tab-btn').forEach(button=>button.onclick=()=>showPage(button.dataset.page));
$('#videoAccount').onchange=()=>{ selectedAccountId=$('#videoAccount').value||null; selectedJobs.clear(); renderAccounts(); renderJobs(); renderPicked(); };
function renderAccounts() {
  ensureSelection();
  $('#accountCount').textContent=state.accounts.length;
  const va=$('#videoAccount');
  const sig=state.accounts.map(a=>a.id).join(',')+'|'+(selectedAccountId||'');
  if(va.dataset.sig!==sig){
    va.dataset.sig=sig;
    va.innerHTML=state.accounts.length
      ? state.accounts.map(a=>`<option value="${esc(a.id)}">${esc(accountName(a))}</option>`).join('')
      : '<option value="">Chưa có tài khoản</option>';
  }
  va.value=selectedAccountId||'';
  $('#videoAccountNote').textContent=selectedAccount()?`Đang làm việc với kênh ${accountName(selectedAccount())}.`:'Kết nối tài khoản ở tab ① trước.';
  const pending=state.settings.pendingChromeProfiles||[];
  const entries=pending.map(p=>typeof p==='string'?{slot:p,loggedIn:false,handle:'',nickname:''}:p);
  const pb=$('#pendingProfiles');
  if(entries.length){
    pb.hidden=false;
    const lines=entries.map(e=>e.loggedIn
      ? `<b>${esc(e.slot)}</b> ✓ đã đăng nhập ${esc(e.handle||e.nickname||'')}`
      : `<b>${esc(e.slot)}</b> … đang chờ đăng nhập`).join('<br>');
    pb.innerHTML=`<p>Đã đăng nhập Chrome, đang chờ ủy quyền API:</p><p>${lines}</p><p>Lưu App Key/Secret ở tab ⑤ Cài đặt rồi bấm nút dưới để mở trang ủy quyền trên các hồ sơ này.</p><button id="completeAuthBtn" class="secondary" type="button">Hoàn tất ủy quyền (${entries.length})</button> <button id="checkLoginBtn" class="secondary" type="button">Kiểm tra đăng nhập</button>`;
    $('#completeAuthBtn').onclick=async()=>{
      try{
        const r=await api.completePendingAuth();
        if(r && r.needsSetup){ showPage('settings'); const k=$('#appKey'); if(k) k.focus(); toast('Chưa lưu App Key/Secret — nhập key ở tab Cài đặt rồi quay lại tab ① bấm Hoàn tất ủy quyền nhé.'); return; }
        toast(typeof r==='string'?r:r.message);
      }catch(e){ toast(e.message,true); }
    };
    $('#checkLoginBtn').onclick=async()=>{
      const b=$('#checkLoginBtn'); b.disabled=true;
      try{ toast(await api.checkTiktokLogin()); await refresh(); }catch(e){ toast(e.message,true); } finally{ b.disabled=false; }
    };
  }else{ pb.hidden=true; pb.innerHTML=''; }
  const box=$('#accounts');
  const allRow=`<div class="account-row ${selectedAccountId===null?'selected':''}" data-select-account=""><div class="account-meta"><div class="avatar">✦</div><div><div class="account-id">Tất cả tài khoản</div><small>Xem toàn bộ video</small></div></div></div>`;
  if(!state.accounts.length){ box.innerHTML='<div class="empty">Chưa kết nối tài khoản creator.</div>'; }
  else box.innerHTML=allRow+state.accounts.map(account=>{
    const count=state.jobs.filter(j=>j.accountId===account.id && j.status!=='cancelled').length;
    return `<div class="account-row ${selectedAccountId===account.id?'selected':''}" data-select-account="${esc(account.id)}"><div class="account-meta"><div class="avatar">${esc((account.name||account.openId||'?').slice(0,1).toUpperCase())}</div><div><div class="account-id">${esc(account.name||account.openId)}</div><small>Creator · ${count} video · ${account.chromeProfile?`Chrome: ${esc(account.chromeProfile)}`:'Chưa gắn hồ sơ Chrome'}</small></div></div><div class="account-actions"><button class="secondary small" data-open-chrome="${esc(account.id)}" type="button">Mở Chrome</button><button class="link-btn" data-disconnect="${esc(account.id)}">Ngắt kết nối</button></div></div>`;
  }).join('');
  box.querySelectorAll('[data-select-account]').forEach(row=>row.onclick=()=>{ selectedAccountId=row.dataset.selectAccount||null; selectedJobs.clear(); renderAccounts(); renderJobs(); renderPicked(); });
  box.querySelectorAll('[data-open-chrome]').forEach(button=>button.onclick=async event=>{ event.stopPropagation(); button.disabled=true; try{ toast(await api.openCreatorChrome(button.dataset.openChrome)); }catch(e){ toast(e.message,true); } finally{ button.disabled=false; } });
  box.querySelectorAll('[data-disconnect]').forEach(button=>button.onclick=async event=>{ event.stopPropagation(); if(!confirm('Ngắt kết nối tài khoản này?'))return; try{ await api.disconnectCreator(button.dataset.disconnect); pickedVideos=pickedVideos.filter(v=>v.accountId!==button.dataset.disconnect); await refresh(); }catch(e){ toast(e.message,true); } });
  if(renderedProductFor !== (selectedAccountId ?? null)) { renderedProductFor = selectedAccountId ?? null; renderAccountProduct(); }
}
function renderAccountProduct() {
  const account=selectedAccount();
  const select=$('#accountProduct'), anchor=$('#accountAnchor');
  if(!account){ select.innerHTML='<option value="">Chọn tài khoản trước</option>'; anchor.value=''; return; }
  const products=productCache.get(account.id)||[];
  const value=assignmentValues.get(account.id)||{};
  select.innerHTML=products.length
    ? '<option value="">Chọn sản phẩm Showcase</option>'+products.map(p=>`<option value="${esc(p.id)}" ${String(p.id)===String(value.productId)?'selected':''}>${esc(p.name||p.product_name||p.title||p.id)}</option>`).join('')
    : '<option value="">Bấm tải sản phẩm</option>';
  anchor.value=value.anchorTitle||'';
  select.onchange=()=>{ const v=assignmentValues.get(account.id)||{}; v.productId=select.value; assignmentValues.set(account.id,v); };
  anchor.oninput=()=>{ const v=assignmentValues.get(account.id)||{}; v.anchorTitle=anchor.value; assignmentValues.set(account.id,v); };
}
function renderPicked() {
  const account=selectedAccount();
  const box=$('#pickedList');
  const mine=pickedVideos.filter(v=>v.accountId===(account?.id||null));
  $('#pickedCount').textContent=`${mine.length} video`;
  if(!account){ box.innerHTML='<div class="empty">Chọn một tài khoản ở mục ① để thêm video.</div>'; return; }
  if(!mine.length){ box.innerHTML='<div class="empty">Chưa chọn video nào cho kênh này.</div>'; return; }
  const products=productCache.get(account.id)||[];
  box.innerHTML=mine.map(v=>{
    const idx=pickedVideos.indexOf(v);
    const options=`<option value="">Dùng sản phẩm chung của kênh</option>`+products.map(p=>`<option value="${esc(p.id)}" ${String(p.id)===String(v.productId)?'selected':''}>${esc(p.name||p.product_name||p.title||p.id)}</option>`).join('');
    return `<div class="picked-card"><div class="picked-head"><b>${esc(v.filename)}</b><button class="link-btn" data-remove-picked="${idx}">Xóa</button></div><label>Caption<textarea data-picked-caption="${idx}" rows="2" maxlength="4000" placeholder="Mô tả video, hashtag…">${esc(v.caption)}</textarea></label><div class="picked-row"><label>Sản phẩm<select data-picked-product="${idx}">${options}</select></label><label>Giờ đăng<input type="datetime-local" data-picked-schedule="${idx}" value="${toLocalInput(v.scheduledAt)}"></label></div><button class="secondary small" data-picked-ai="${idx}" type="button">✦ AI viết caption</button>${v.aiGenerated?' <span class="pill blue">AI</span>':''}</div>`;
  }).join('');
  box.querySelectorAll('[data-picked-caption]').forEach(el=>el.oninput=()=>{ pickedVideos[Number(el.dataset.pickedCaption)].caption=el.value; });
  box.querySelectorAll('[data-picked-product]').forEach(el=>el.onchange=()=>{ pickedVideos[Number(el.dataset.pickedProduct)].productId=el.value; });
  box.querySelectorAll('[data-picked-schedule]').forEach(el=>el.onchange=()=>{ const ms=new Date(el.value).getTime(); if(Number.isFinite(ms)) pickedVideos[Number(el.dataset.pickedSchedule)].scheduledAt=ms; });
  box.querySelectorAll('[data-remove-picked]').forEach(button=>button.onclick=()=>{ pickedVideos.splice(Number(button.dataset.removePicked),1); renderPicked(); });
  box.querySelectorAll('[data-picked-ai]').forEach(button=>button.onclick=async()=>{
    const idx=Number(button.dataset.pickedAi); const v=pickedVideos[idx]; if(!v) return;
    button.disabled=true; button.textContent='Đang viết…';
    try{
      const product=(productCache.get(v.accountId)||[]).find(p=>String(p.id)===String(v.productId)) || (productCache.get(v.accountId)||[]).find(p=>String(p.id)===String(assignmentValues.get(v.accountId)?.productId));
      const r=await api.generateCaption({productName: product ? (product.name||product.product_name||product.title||product.id) : '', videoName: v.filename, style: $('#aiStyle').value, hashtags: $('#aiHashtags').value});
      v.caption=r.caption; v.aiGenerated=true; renderPicked(); toast('Đã viết caption bằng AI.');
    }catch(e){ toast(e.message,true); }
    finally{ button.disabled=false; button.textContent='✦ AI viết caption'; }
  });
}
const STATUS_GROUPS = { needs_review:['needs_review'], processing:['uploading','prechecking','publishing','processing'], scheduled:['scheduled','paused'], published:['published'], failed:['failed'] };
function jobMatchesFilter(job) {
  if(jobFilter!=='all' && !(STATUS_GROUPS[jobFilter]||[]).includes(job.status)) return false;
  if(selectedAccountId && job.accountId!==selectedAccountId) return false;
  if(jobSearch){ const hay=`${job.filename} ${job.caption} ${job.productName||''}`.toLowerCase(); if(!hay.includes(jobSearch.toLowerCase())) return false; }
  return true;
}
function renderJobs() {
  const tbody=$('#jobs');
  // Đừng phá ô đang sửa khi dữ liệu nền thay đổi; ô mất focus sẽ vẽ lại sau.
  if(document.activeElement && tbody.contains(document.activeElement)) return;
  $('#jobCount').textContent=state.jobs.filter(job=>!['cancelled','failed'].includes(job.status)).length;
  const visible=state.jobs.filter(jobMatchesFilter);
  selectedJobs=new Set([...selectedJobs].filter(id=>visible.some(j=>j.id===id)));
  if(!state.jobs.length){ tbody.innerHTML='<tr><td colspan="7" class="empty">Chưa có lịch đăng.</td></tr>'; }
  else if(!visible.length){ tbody.innerHTML='<tr><td colspan="7" class="empty">Không có video khớp bộ lọc.</td></tr>'; }
  else tbody.innerHTML=visible.map(job=>{
    const account=state.accounts.find(a=>a.id===job.accountId);
    const editable=['scheduled','paused'].includes(job.status);
    const products=productCache.get(job.accountId)||[];
    const productOptions=products.length
      ? products.map(p=>`<option value="${esc(p.id)}" ${String(p.id)===String(job.productId)?'selected':''}>${esc(p.name||p.product_name||p.title||p.id)}</option>`).join('')
      : `<option value="${esc(job.productId)}" selected>${esc(job.productName||job.productId)}</option>`;
    const captionCell=editable?`<textarea data-job-caption="${esc(job.id)}" rows="2" maxlength="4000">${esc(job.caption)}</textarea>`:`<div class="job-sub">${esc(job.caption.slice(0,120))}</div>`;
    const productCell=editable?`<select data-job-product="${esc(job.id)}">${productOptions}</select><div class="job-sub">${esc(job.anchorTitle||'')}</div>`:`<div class="job-title">${esc(job.productName||job.productId)}</div><div class="job-sub">${esc(job.anchorTitle||'')}</div>`;
    const scheduleCell=editable?`<input type="datetime-local" data-job-schedule="${esc(job.id)}" value="${toLocalInput(job.scheduledAt)}">`:localDate(job.scheduledAt);
    const canDelete=!['uploading','prechecking','publishing','processing'].includes(job.status) && !job.publishAttempted;
    return `<tr><td><input type="checkbox" data-job-check="${esc(job.id)}" ${selectedJobs.has(job.id)?'checked':''}></td><td><div class="job-title">${esc(job.filename)}</div><div class="job-sub">${esc(account?.name||account?.openId||job.accountId)}</div></td><td>${captionCell}</td><td>${productCell}</td><td>${scheduleCell}</td><td><span class="status ${esc(job.status)}">${esc(statusName(job.status))}</span><div class="job-sub">${esc(job.message||'')}</div></td><td><div class="row-actions">${editable?`<button class="secondary small" data-job-save="${esc(job.id)}" type="button">Lưu</button><button class="secondary small" data-job-ai="${esc(job.id)}" type="button">✦ AI</button><button class="link-btn" data-cancel="${esc(job.id)}">Hủy</button>`:''}${canDelete?`<button class="link-btn" data-job-delete="${esc(job.id)}">Xóa</button>`:''}</div></td></tr>`;
  }).join('');
  tbody.querySelectorAll('[data-job-check]').forEach(box=>box.onchange=()=>{ const id=box.dataset.jobCheck; if(box.checked) selectedJobs.add(id); else selectedJobs.delete(id); updateBulkBar(); });
  tbody.querySelectorAll('[data-job-save]').forEach(button=>button.onclick=async()=>{
    const id=button.dataset.jobSave;
    const job=state.jobs.find(j=>j.id===id); if(!job) return;
    const captionEl=tbody.querySelector(`[data-job-caption="${id}"]`);
    const productEl=tbody.querySelector(`[data-job-product="${id}"]`);
    const scheduleEl=tbody.querySelector(`[data-job-schedule="${id}"]`);
    const changes={};
    if(captionEl && captionEl.value.trim()!==job.caption) changes.caption=captionEl.value.trim();
    if(productEl && productEl.value!==String(job.productId)){ changes.productId=productEl.value; const p=(productCache.get(job.accountId)||[]).find(x=>String(x.id)===productEl.value); if(p) changes.productName=p.name||p.product_name||p.title||p.id; }
    if(scheduleEl){ const ms=new Date(scheduleEl.value).getTime(); if(Number.isFinite(ms) && ms!==Number(job.scheduledAt)) changes.scheduledAt=ms; }
    if(!Object.keys(changes).length){ toast('Không có gì thay đổi.'); return; }
    button.disabled=true;
    try{ await api.updateJob(id, changes); document.activeElement?.blur?.(); await refresh(); toast('Đã lưu thay đổi.'); }catch(e){ toast(e.message,true); }finally{ button.disabled=false; }
  });
  tbody.querySelectorAll('[data-job-ai]').forEach(button=>button.onclick=async()=>{
    const id=button.dataset.jobAi;
    const job=state.jobs.find(j=>j.id===id); if(!job) return;
    button.disabled=true; button.textContent='Đang viết…';
    try{
      const r=await api.generateCaption({productName: job.productName||'', videoName: job.filename, style: $('#aiStyle').value, hashtags: $('#aiHashtags').value});
      await api.updateJob(id, {caption: r.caption, aiGenerated: true});
      document.activeElement?.blur?.(); await refresh(); toast('AI đã viết lại caption.');
    }catch(e){ toast(e.message,true); }
    finally{ button.disabled=false; button.textContent='✦ AI'; }
  });
  tbody.querySelectorAll('[data-cancel]').forEach(button=>button.onclick=async()=>{ try{ await api.cancelJob(button.dataset.cancel); document.activeElement?.blur?.(); await refresh(); }catch(e){ toast(e.message,true); } });
  tbody.querySelectorAll('[data-job-delete]').forEach(button=>button.onclick=async()=>{ try{ await api.deleteJobs([button.dataset.jobDelete]); document.activeElement?.blur?.(); await refresh(); toast('Đã xóa video khỏi hàng đợi.'); }catch(e){ toast(e.message,true); } });
  updateBulkBar();
}
function renderProgress() {
  const active=state.jobs.filter(j=>j.status!=='cancelled');
  const queued=active.filter(j=>['scheduled','paused'].includes(j.status)).length;
  const processing=active.filter(j=>['uploading','prechecking','publishing','processing'].includes(j.status)).length;
  const published=active.filter(j=>j.status==='published').length;
  const failed=active.filter(j=>['failed','needs_review'].includes(j.status)).length;
  $('#ppQueued').textContent=queued; $('#ppProcessing').textContent=processing; $('#ppPublished').textContent=published; $('#ppFailed').textContent=failed;
  const total=active.length;
  const pct=total?Math.round(published/total*100):0;
  $('#progressFill').style.width=`${pct}%`;
  $('#progressSummary').textContent=total?`Đã đăng ${published}/${total} video (${pct}%) · ${queued} đang chờ · ${processing} đang xử lý · ${failed} lỗi/cần kiểm tra.`:'Chưa có video nào trong hàng đợi.';
}
function renderSettings() {
  $('#proxyState').textContent=state.settings.proxyConfigured?'Proxy saved; leave blank to keep it.':'No proxy configured; blank uses direct connection.';
  $('#configState').textContent=state.settings.configured?'Đã lưu':'Chưa cấu hình';
  $('#configState').className=`pill${state.settings.configured?' blue':''}`;
  if(state.settings.appKey)$('#appKey').value=state.settings.appKey;
  if($('#autoStart'))$('#autoStart').checked=state.settings.autoStart!==false;
}
function renderAiSettings() {
  const s=state.settings||{};
  if(s.aiProvider) $('#aiProvider').value=s.aiProvider;
  if(s.aiModel) $('#aiModel').value=s.aiModel;
  if(s.aiBaseUrl) $('#aiBaseUrl').value=s.aiBaseUrl;
  $('#aiBaseUrlRow').hidden=($('#aiProvider').value!=='openai');
  $('#aiKeyState').textContent=s.aiConfigured?'Đã lưu key (để trống để giữ key cũ).':'Chưa lưu key.';
}
function renderBrowserInfo() {
  const el = $('#browserInfo'); if (!el) return;
  const b = state.settings.browser;
  const cb = state.settings.callbackOk === false ? `<br><span class="warn">⚠ Máy chủ ủy quyền không mở được: ${esc(state.settings.callbackError || '')}</span>` : '';
  el.innerHTML = b
    ? `Trình duyệt: <b>${esc(b.name)}</b> · <span class="mono">${esc(b.path)}</span>${cb}`
    : `Trình duyệt: <b>không tìm thấy Chrome/Cốc Cốc</b> — app sẽ mở trang đăng nhập bằng trình duyệt mặc định của máy (không tách hồ sơ riêng được).${cb}`;
}
async function refresh() { state=await api.getSnapshot(); renderAccounts(); renderJobs(); renderSettings(); renderLicense(); renderProgress(); renderAiSettings(); renderBrowserInfo(); }
function updateBulkBar() {
  $('#selectedCount').textContent=selectedJobs.size?`Đã chọn ${selectedJobs.size} video`:'';
  const boxes=[...document.querySelectorAll('[data-job-check]')];
  $('#selectAllJobs').checked=boxes.length>0 && boxes.every(b=>b.checked);
}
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
$('#settingsForm').onsubmit=async event=>{event.preventDefault();try{await api.saveSettings({appKey:$('#appKey').value,appSecret:$('#appSecret').value,proxyUrl:$('#proxyUrl').value,autoStart:$('#autoStart').checked});$('#appSecret').value='';$('#proxyUrl').value='';await refresh();toast('Settings saved. Proxy settings are encrypted on this device.');}catch(e){toast(e.message,true);}};
$('#connectBtn').onclick=async()=>{try{toast(await api.connectCreator());await refresh();}catch(e){toast(e.message,true);}};
$('#connectManyBtn').onclick=async()=>{
  const count=Math.max(1, Math.min(10, Number($('#connectManyCount').value)||1));
  try{ toast(await api.connectManyCreators(count)); await refresh(); }catch(e){ toast(e.message,true); }
};
$('#arrangeChromeBtn').onclick=async()=>{ try{ toast(await api.arrangeChromeWindows()); }catch(e){ toast(e.message,true); } };
$('#cleanupChromeBtn').onclick=async()=>{ const b=$('#cleanupChromeBtn'); b.disabled=true; try{ toast(await api.cleanupChromeProfiles()); await refresh(); }catch(e){ toast(e.message,true); } finally{ b.disabled=false; } };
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
$('#loadProductsBtn').onclick=async()=>{
  const account=selectedAccount();
  if(!account){ toast('Chọn một tài khoản ở mục ① trước.',true); return; }
  const button=$('#loadProductsBtn'); button.disabled=true; button.textContent='Đang tải…';
  try{
    const list=await api.listProducts(account.id);
    productCache.set(account.id, list);
    for(const p of list){ p.name=p.product_name||p.name||p.title||p.id; }
    renderedProductFor=null; renderAccountProduct(); renderPicked(); renderJobs();
    toast(`Đã tải ${list.length} sản phẩm từ Showcase.`);
  }catch(e){ toast(e.message,true); }
  finally{ button.disabled=false; button.textContent='Tải sản phẩm'; }
};
$('#pickBtn').onclick=async()=>{
  const account=selectedAccount();
  if(!account){ toast('Chọn một tài khoản ở mục ① trước.',true); return; }
  try{
    const files=await api.pickVideos();
    if(!files.length) return;
    const mine=pickedVideos.filter(v=>v.accountId===account.id).length;
    files.forEach((filePath,i)=>{
      pickedVideos.push({accountId:account.id, filePath, filename: filePath.split(/[\\/]/).pop(), caption:'', productId:'', scheduledAt: defaultScheduleAt(mine+i), aiGenerated:false});
    });
    renderPicked(); toast(`Đã thêm ${files.length} video cho kênh ${accountName(account)}.`);
  }catch(e){ toast(e.message,true); }
};
$('#queueBtn').onclick=async()=>{
  const account=selectedAccount();
  if(!account){ toast('Chọn một tài khoản ở mục ① trước.',true); return; }
  if(!$('#consent').checked){ toast('Hãy xác nhận quyền sử dụng video và đồng ý gửi video lên TikTok Shop.',true); return; }
  const mine=pickedVideos.filter(v=>v.accountId===account.id);
  if(!mine.length){ toast('Chưa có video nào cho kênh này.',true); return; }
  const assignment=assignmentValues.get(account.id)||{};
  const jobs=[];
  for(const v of mine){
    const productId=v.productId || assignment.productId;
    const product=(productCache.get(account.id)||[]).find(p=>String(p.id)===String(productId));
    if(!product || !assignment.anchorTitle){ toast(`Chọn sản phẩm và tên giỏ hàng cho ${accountName(account)} ở mục ③.`,true); return; }
    if(!v.caption.trim()){ toast(`Nhập caption cho video ${v.filename}.`,true); return; }
    if(!Number.isFinite(v.scheduledAt) || v.scheduledAt < Date.now()+60000){ toast(`Giờ đăng của ${v.filename} phải trong tương lai, cách hiện tại ít nhất một phút.`,true); return; }
    jobs.push({accountId:account.id, filePath:v.filePath, productId:String(product.id), productName: product.name||product.product_name||product.title||product.id, anchorTitle: assignment.anchorTitle.trim(), caption: v.caption.trim(), scheduledAt: v.scheduledAt, aiGenerated: v.aiGenerated || $('#aiGenerated').checked, consentToPublish:true});
  }
  try{
    const added=await api.addJobs(jobs);
    pickedVideos=pickedVideos.filter(v=>v.accountId!==account.id);
    renderPicked(); await refresh();
    toast(`Đã xếp ${added.length} video vào lịch cho kênh ${accountName(account)}.`);
  }catch(e){ toast(e.message,true); }
};
$('#aiProvider').onchange=()=>{ $('#aiBaseUrlRow').hidden=($('#aiProvider').value!=='openai'); if(!$('#aiModel').value) $('#aiModel').value=$('#aiProvider').value==='gemini'?'gemini-2.0-flash':'gpt-4o-mini'; };
$('#aiSaveBtn').onclick=async()=>{
  try{
    const r=await api.saveAiSettings({provider:$('#aiProvider').value, model:$('#aiModel').value, baseUrl:$('#aiBaseUrl').value, apiKey:$('#aiKey').value});
    $('#aiKey').value=''; state.settings={...state.settings, aiProvider:r.aiProvider, aiModel:r.aiModel, aiBaseUrl:r.aiBaseUrl, aiConfigured:r.aiConfigured};
    renderAiSettings(); toast('Đã lưu cấu hình AI (key lưu mã hóa trên máy).');
  }catch(e){ toast(e.message,true); }
};
$('#aiWritePickedBtn').onclick=async()=>{
  const account=selectedAccount();
  if(!account){ toast('Chọn một tài khoản ở mục ① trước.',true); return; }
  const mine=pickedVideos.filter(v=>v.accountId===account.id && !v.caption.trim());
  if(!mine.length){ toast('Các video đã có caption. Bấm ✦ AI ở từng video để viết lại.',true); return; }
  const button=$('#aiWritePickedBtn'); button.disabled=true; button.textContent='Đang viết…';
  let done=0;
  for(const v of mine){
    try{
      const product=(productCache.get(account.id)||[]).find(p=>String(p.id)===String(v.productId || assignmentValues.get(account.id)?.productId));
      const r=await api.generateCaption({productName: product ? (product.name||product.product_name||product.title||product.id) : '', videoName: v.filename, style: $('#aiStyle').value, hashtags: $('#aiHashtags').value});
      v.caption=r.caption; v.aiGenerated=true; done++;
    }catch(e){ toast(`${v.filename}: ${e.message}`,true); break; }
  }
  button.disabled=false; button.textContent='✦ AI viết caption';
  renderPicked();
  if(done) toast(`AI đã viết caption cho ${done} video.`);
};
document.querySelectorAll('#statusTabs button').forEach(button=>button.onclick=()=>{
  jobFilter=button.dataset.filter;
  document.querySelectorAll('#statusTabs button').forEach(b=>b.classList.toggle('active', b===button));
  selectedJobs.clear(); renderJobs();
});
$('#jobSearch').oninput=()=>{ jobSearch=$('#jobSearch').value; renderJobs(); };
$('#jobs').addEventListener('focusout', ()=>{ setTimeout(renderJobs, 0); });
$('#selectAllJobs').onchange=()=>{
  const check=$('#selectAllJobs').checked;
  document.querySelectorAll('[data-job-check]').forEach(b=>{ b.checked=check; const id=b.dataset.jobCheck; if(check) selectedJobs.add(id); else selectedJobs.delete(id); });
  updateBulkBar();
};
$('#deleteSelectedBtn').onclick=async()=>{
  if(!selectedJobs.size){ toast('Chọn ít nhất một video để xóa.',true); return; }
  if(!confirm(`Xóa ${selectedJobs.size} video đã chọn khỏi hàng đợi?`)) return;
  try{ const removed=await api.deleteJobs([...selectedJobs]); selectedJobs.clear(); await refresh(); toast(`Đã xóa ${removed} video.`); }catch(e){ toast(e.message,true); }
};
$('#aiWriteSelectedBtn').onclick=async()=>{
  const jobs=state.jobs.filter(j=>selectedJobs.has(j.id) && ['scheduled','paused'].includes(j.status));
  if(!jobs.length){ toast('Chọn ít nhất một video đang chờ lịch để AI viết caption.',true); return; }
  const button=$('#aiWriteSelectedBtn'); button.disabled=true; button.textContent='Đang viết…';
  let done=0;
  for(const job of jobs){
    try{
      const r=await api.generateCaption({productName: job.productName||'', videoName: job.filename, style: $('#aiStyle').value, hashtags: $('#aiHashtags').value});
      await api.updateJob(job.id, {caption: r.caption, aiGenerated: true});
      done++;
    }catch(e){ toast(`${job.filename}: ${e.message}`,true); break; }
  }
  button.disabled=false; button.textContent='✦ AI viết cho chọn';
  await refresh();
  if(done) toast(`AI đã viết lại caption cho ${done} video.`);
};
$('#csvTemplateBtn').onclick=async()=>{try{const text=await api.getCsvTemplate();const blob=new Blob(['\uFEFF'+text],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='gumballz-csv-mau.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),5000);toast('Đã tải file mẫu CSV.');}catch(e){toast(e.message,true);}};
$('#importCsvBtn').onclick=async()=>{
  if(!$('#csvConsent').checked){toast('Tick ô xác nhận quyền sử dụng video trước khi nhập loạt bằng CSV.',true);return;}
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
api.onDataChanged(data=>{state=data;renderAccounts();renderJobs();renderSettings();renderProgress();});
api.onToast(message=>{ toast(message); refresh(); });
(async()=>{try{const cfg=await api.connectivity();$('#queueHint').textContent=`Callback cần đăng ký: ${cfg.callbackUrl}`;const dt=new Date(Date.now()+5*60*1000);dt.setMinutes(Math.ceil(dt.getMinutes()/5)*5,0,0);$('#defaultScheduleAt').value=toLocalInput(dt.getTime());await refresh();renderPicked();}catch(e){toast(e.message,true);}})();
