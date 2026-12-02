param([string]$MachineId,[string]$Customer='TikTok Shop Manager customer',[int]$Days=0,[int]$Hours=0,[int]$Minutes=0,[switch]$Trial,[switch]$Test)
$ErrorActionPreference='Stop'
$issuerRoot=$PSScriptRoot
if($Trial){$Hours=2;$MachineId='*'}
if($Test){$Minutes=10;$MachineId='*'}
if([string]::IsNullOrWhiteSpace($MachineId)){$MachineId=Read-Host 'Nhập Machine ID GBZ hiển thị trong TikTok Shop Manager'}
if(-not(Get-Command node.exe -ErrorAction SilentlyContinue)){throw 'Cần Node.js 22 trở lên để cấp key.'}
$nodeScript=Join-Path $issuerRoot 'issue-key.cjs'
$key=& node.exe $nodeScript $MachineId $Customer $Days $Hours $Minutes
if($LASTEXITCODE -ne 0){throw 'Không tạo được key.'}
Set-Clipboard -Value $key
if($MachineId -eq '*'){Write-Host 'Key này KHÔNG ràng buộc Machine ID — dùng được trên mọi máy và tự hết hạn.' -ForegroundColor Yellow}
if($Hours -gt 0){Write-Host ("Đã tạo key dùng thử, hết hạn lúc: " + (Get-Date).AddHours($Hours).ToString('dd/MM/yyyy HH:mm')) -ForegroundColor Yellow}
if($Minutes -gt 0){Write-Host ("Đã tạo key test, hết hạn lúc: " + (Get-Date).AddMinutes($Minutes).ToString('dd/MM/yyyy HH:mm')) -ForegroundColor Yellow}
Write-Host 'Đã tạo key riêng cho GumballZ TikTok Shop Manager và copy vào clipboard:' -ForegroundColor Green
Write-Host $key
Write-Host 'Key có prefix GumballZ-TT-; key của GumballZ AI Studio không được app này chấp nhận.' -ForegroundColor Yellow
