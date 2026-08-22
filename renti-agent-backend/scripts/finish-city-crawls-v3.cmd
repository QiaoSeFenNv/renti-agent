@echo off
set FLOG=%TEMP%\renti-crawl-finish.log
set PGCLIENTENCODING=UTF8
echo v3: waiting for chengdu+guangzhou rows in listings %time% >> "%FLOG%"
set /a tries=0
:wait
timeout /t 600 /nobreak > nul
set /a tries+=1
if %tries% gtr 60 goto proceed
for /f %%c in ('C:\PostgreSQL\16\bin\psql -h 127.0.0.1 -p 5432 -U postgres -d postgres -t -A -f C:\Files\Rentti\renti-agent-backend\scripts\check-cd-gz.sql 2^>nul') do set CITIES=%%c
echo v3: check #%tries% cities=%CITIES% %time% >> "%FLOG%"
if not "%CITIES%"=="2" goto wait
rem 两城都已落库，再等 10 分钟缓冲后重启
timeout /t 600 /nobreak > nul
:proceed
echo v3: restarting stack %time% >> "%FLOG%"
powershell -ExecutionPolicy Bypass -File C:\Files\Rentti\renti-agent-backend\scripts\stop-all.ps1 -KeepDb >> "%FLOG%" 2>&1
powershell -ExecutionPolicy Bypass -File C:\Files\Rentti\renti-agent-backend\scripts\start-all.ps1 >> "%FLOG%" 2>&1
timeout /t 60 /nobreak > nul
echo v3: starting lianjia chain %time% >> "%FLOG%"
call C:\Files\Rentti\renti-agent-backend\scripts\run-city-crawls.cmd lianjia_beijing lianjia_shenzhen lianjia_guangzhou lianjia_chengdu
echo v3: all done %time% >> "%FLOG%"
