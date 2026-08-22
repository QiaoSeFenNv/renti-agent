$flog = "$env:TEMP\renti-crawl-finish.log"
$env:PGCLIENTENCODING = "UTF8"
Add-Content $flog "v3ps: waiting for chengdu+guangzhou rows $(Get-Date -Format HH:mm:ss)"
$tries = 0
while ($tries -lt 60) {
  Start-Sleep -Seconds 600
  $tries++
  $cities = (& C:\PostgreSQL\16\bin\psql -h 127.0.0.1 -p 5432 -U postgres -d postgres -t -A -f C:\Files\Rentti\renti-agent-backend\scripts\check-cd-gz.sql 2>$null | Select-Object -First 1)
  Add-Content $flog "v3ps: check #$tries cities=$cities $(Get-Date -Format HH:mm:ss)"
  if ("$cities".Trim() -eq "2") { break }
}
Start-Sleep -Seconds 600
Add-Content $flog "v3ps: restarting stack $(Get-Date -Format HH:mm:ss)"
& powershell -ExecutionPolicy Bypass -File C:\Files\Rentti\renti-agent-backend\scripts\stop-all.ps1 -KeepDb *>> $flog
& powershell -ExecutionPolicy Bypass -File C:\Files\Rentti\renti-agent-backend\scripts\start-all.ps1 *>> $flog
Start-Sleep -Seconds 60
Add-Content $flog "v3ps: starting lianjia chain $(Get-Date -Format HH:mm:ss)"
$jar = "$env:TEMP\renti-admin-cookies.txt"
& curl.exe -s -c $jar -X POST http://127.0.0.1:8080/api/admin/login -H "Content-Type: application/json" -d '{\"username\":\"admin\",\"password\":\"admin123\"}' | Out-Null
foreach ($p in @("lianjia_beijing","lianjia_shenzhen","lianjia_guangzhou","lianjia_chengdu")) {
  Add-Content $flog "v3ps: run $p $(Get-Date -Format HH:mm:ss)"
  & curl.exe -s -b $jar -X POST "http://127.0.0.1:8080/api/admin/listing-ingestion/crawler-plugins/$p/run" -H "Content-Type: application/json" -d "{}" --max-time 21600 *>> $flog
  Add-Content $flog "v3ps: $p done $(Get-Date -Format HH:mm:ss)"
}
Add-Content $flog "v3ps: all done $(Get-Date -Format HH:mm:ss)"
