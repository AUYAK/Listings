# Перезапуск процессов Listings в pm2 без «потерянных» копий. На Windows `pm2 restart` иногда запускает новый процесс,
# а старый не убивает: тот продолжает работать со старым кодом (двойные карточки, «Обновления» без оценки — 20.11.2026
# нашлось 6 таких копий). Порядок: тесты → stop → убрать детей pm2, которых pm2 не ведёт → start → проверка через 20 с.
#   .\restart.ps1                     — coins-monitor, listings-monitor, listings-poll, coins-sniper
#   .\restart.ps1 coins-sniper        — только перечисленные
# Снайпер не перезапускается, если ставка ставится в ближайшие 6 минут. Скрипты запрещены политикой PowerShell —
#   powershell -ExecutionPolicy Bypass -File .\restart.ps1
param([string[]]$Apps = @('coins-monitor', 'listings-monitor', 'listings-poll', 'coins-sniper'))
$OutputEncoding = [System.Text.Encoding]::UTF8; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location $PSScriptRoot

function Get-Pm2Pids {
  @(pm2 jlist | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{for(const a of JSON.parse(s.slice(s.indexOf('['))))if(a.pid)console.log(a.pid)})" | ForEach-Object { [int]$_ })
}
function Get-Pm2Children {
  $daemon = (Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'pm2\\lib\\Daemon\.js' }).ProcessId
  @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ParentProcessId -eq $daemon })
}

$tests = node test-coins.js 2>&1 | Out-String
if ($tests -match 'FAIL' -or $tests -notmatch 'проверок пройдено') { "тесты не прошли — не перезапускаю:"; ($tests -split "`n" | Select-String 'FAIL' | Select-Object -First 5); exit 1 }
($tests -split "`n" | Select-String 'проверок пройдено' | Select-Object -Last 1).Line

if ($Apps -contains 'coins-sniper') {
  # без двойных кавычек внутри: PowerShell 5.1 срезает их в аргументах программ
  $js = 'require(''dotenv'').config({quiet:true});const {pool}=require(''./store'');pool.query(`SELECT count(*) n FROM listings.coin_bids b JOIN listings.coin_lots a ON a.listing_id=b.listing_id WHERE b.status IN (''pending'',''running'',''placed'') AND a.ends_at BETWEEN NOW() AND NOW() + interval ''6 minutes''`).then(r=>{console.log(r.rows[0].n);pool.end()}).catch(()=>{console.log(-1);pool.end()})'
  $due = (node -e $js | Select-Object -Last 1)
  if ("$due".Trim() -ne '0') {
    $why = if ("$due".Trim() -eq '-1' -or -not "$due".Trim()) { 'не удалось проверить ставки в базе' } else { "ставка в ближайшие 6 минут ($due)" }
    "снайпер НЕ перезапускаю: $why — повторите позже: .\restart.ps1 coins-sniper"; $Apps = @($Apps | Where-Object { $_ -ne 'coins-sniper' })
  }
}
if (-not $Apps.Count) { exit 0 }

pm2 stop @Apps | Out-Null
Start-Sleep 5
$live = Get-Pm2Pids
Get-Pm2Children | Where-Object { $live -notcontains [int]$_.ProcessId } | ForEach-Object {
  "убираю потерянный процесс: pid=$($_.ProcessId), запущен $($_.CreationDate)"; Stop-Process -Id $_.ProcessId -Force
}
Start-Sleep 3
pm2 start @Apps | Out-Null
pm2 save | Out-Null
Start-Sleep 20
$live = Get-Pm2Pids
$kids = Get-Pm2Children
"перезапущено: $($Apps -join ', ') · детей pm2 $($kids.Count), процессов у pm2 $($live.Count)"
$extra = @($kids | Where-Object { $live -notcontains [int]$_.ProcessId })
if ($extra.Count) { $extra | ForEach-Object { "  ЛИШНИЙ: pid=$($_.ProcessId), запущен $($_.CreationDate) — запустите .\restart.ps1 ещё раз" } } else { "лишних процессов нет ✅" }
