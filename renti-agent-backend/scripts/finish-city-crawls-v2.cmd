@echo off
set LOG=%TEMP%\renti-crawl-chain.log
set FLOG=%TEMP%\renti-crawl-finish.log
echo v2: waiting for beike_chengdu %time% >> "%FLOG%"
:wait
timeout /t 300 /nobreak > nul
findstr /c:"==== beike_chengdu done" "%LOG%" > nul 2>&1
if errorlevel 1 goto wait
echo v2: chengdu done, retry guangzhou %time% >> "%FLOG%"
call C:\Files\Rentti\renti-agent-backend\scripts\run-city-crawls.cmd beike_guangzhou
echo v2: guangzhou done, restarting stack %time% >> "%FLOG%"
powershell -ExecutionPolicy Bypass -File C:\Files\Rentti\renti-agent-backend\scripts\stop-all.ps1 -KeepDb >> "%FLOG%" 2>&1
powershell -ExecutionPolicy Bypass -File C:\Files\Rentti\renti-agent-backend\scripts\start-all.ps1 >> "%FLOG%" 2>&1
timeout /t 60 /nobreak > nul
echo v2: starting lianjia chain %time% >> "%FLOG%"
call C:\Files\Rentti\renti-agent-backend\scripts\run-city-crawls.cmd lianjia_beijing lianjia_shenzhen lianjia_guangzhou lianjia_chengdu
echo v2: all done %time% >> "%FLOG%"
