param([string]$MachineId,[string]$Customer='TikTok Shop Manager customer',[int]$Days=0,[int]$Hours=0,[int]$Minutes=0,[switch]$Trial,[switch]$Test)
$ErrorActionPreference='Stop'
$issuerRoot=$PSScriptRoot
# Dùng thử 7 ngày gắn máy (1 lần/máy, ghi vào trials.json). Key test 10 phút
# không ràng buộc máy vẫn giữ qua -Test.
if($Trial){$Days=7}
if($Test){$Minutes=10;$MachineId='*'}
if([string]::IsNullOrWhiteSpace($MachineId)){$MachineId=Read-Host 'Nhập Machine ID GBZ hiển thị trong TikTok Shop Manager'}
# Chưa chọn gói thì hỏi: 1 = dùng thử 7 ngày, 2 = 30 ngày 199.000đ,
# 3 = 1 năm 399.000đ, 4 = vĩnh viễn 799.000đ.
if($Days -eq 0 -and $Hours -eq 0 -and $Minutes -eq 0 -and -not $Trial -and -not $Test){
  Write-Host 'Chon goi: 1 = Dung thu 7 ngay (mien phi) | 2 = 30 ngay 199.000d | 3 = 1 nam 399.000d | 4 = Vinh vien 799.000d'
  $chon=Read-Host 'Goi (1-4, mac dinh 4)'
  if([string]::IsNullOrWhiteSpace($chon)){$chon='4'}
  switch($chon){'1'{$Days=7}'2'{$Days=30}'3'{$Days=365}'4'{$Days=0}default{throw 'Chi nhap 1-4.'}}
}
if(-not(Get-Command node.exe -ErrorAction SilentlyContinue)){throw 'Cần Node.js 22 trở lên để cấp key.'}
$nodeScript=Join-Path $issuerRoot 'issue-key.cjs'
$key=& node.exe $nodeScript $MachineId $Customer $Days $Hours $Minutes
if($LASTEXITCODE -ne 0){throw 'Không tạo được key.'}
Set-Clipboard -Value $key
if($MachineId -eq '*'){Write-Host 'Key này KHÔNG ràng buộc Machine ID — dùng được trên mọi máy và tự hết hạn.' -ForegroundColor Yellow}
if($Days -eq 7){Write-Host 'Key dùng thử 7 ngày, chỉ cấp 1 lần/máy (đã ghi vào trials.json).' -ForegroundColor Yellow}
if($Days -gt 0 -and $Days -ne 7){Write-Host ("Đã tạo key có hạn, hết hạn lúc: " + (Get-Date).AddDays($Days).ToString('dd/MM/yyyy HH:mm')) -ForegroundColor Yellow}
if($Hours -gt 0){Write-Host ("Đã tạo key dùng thử, hết hạn lúc: " + (Get-Date).AddHours($Hours).ToString('dd/MM/yyyy HH:mm')) -ForegroundColor Yellow}
if($Minutes -gt 0){Write-Host ("Đã tạo key test, hết hạn lúc: " + (Get-Date).AddMinutes($Minutes).ToString('dd/MM/yyyy HH:mm')) -ForegroundColor Yellow}
Write-Host 'Đã tạo key riêng cho GumballZ TikTok Shop Manager và copy vào clipboard:' -ForegroundColor Green
Write-Host $key
Write-Host 'Key có prefix GumballZ-TT-; key của GumballZ AI Studio không được app này chấp nhận.' -ForegroundColor Yellow
