@echo off
set JAR=%TEMP%\renti-admin-cookies.txt
curl -s -c "%JAR%" -X POST http://127.0.0.1:8080/api/admin/login -H "Content-Type: application/json" -d "{\"username\":\"admin\",\"password\":\"admin123\"}" > nul
for %%p in (%*) do (
  echo ==== %%p start %%time%% >> "%TEMP%\renti-crawl-chain.log"
  curl -s -b "%JAR%" -X POST "http://127.0.0.1:8080/api/admin/listing-ingestion/crawler-plugins/%%p/run" -H "Content-Type: application/json" -d "{}" --max-time 21600 >> "%TEMP%\renti-crawl-chain.log"
  echo. >> "%TEMP%\renti-crawl-chain.log"
  echo ==== %%p done %%time%% >> "%TEMP%\renti-crawl-chain.log"
)
