param([string]$MachineId,[string]$Customer='TikTok Shop Manager customer',[int]$Days=0)
$ErrorActionPreference='Stop'
$issuerRoot=$PSScriptRoot
if([string]::IsNullOrWhiteSpace($MachineId)){$MachineId=Read-Host 'Nhập Machine ID GBZ hiển thị trong TikTok Shop Manager'}
if(-not(Get-Command node.exe -ErrorAction SilentlyContinue)){throw 'Cần Node.js 22 trở lên để cấp key.'}
$nodeScript=Join-Path $issuerRoot 'issue-key.cjs'
$key=& node.exe $nodeScript $MachineId $Customer $Days
if($LASTEXITCODE -ne 0){throw 'Không tạo được key.'}
Set-Clipboard -Value $key
Write-Host 'Đã tạo key riêng cho GumballZ TikTok Shop Manager và copy vào clipboard:' -ForegroundColor Green
Write-Host $key
Write-Host 'Key có prefix GumballZ-TT-; key của GumballZ AI Studio không được app này chấp nhận.' -ForegroundColor Yellow
