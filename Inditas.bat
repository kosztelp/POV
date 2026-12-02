@echo off
chcp 65001 >nul
title Esemenykamera
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo A Node.js nincs telepitve vagy nem talalhato. Telepitsd: winget install OpenJS.NodeJS.LTS
  pause
  exit /b 1
)
node scripts\start-all.js
pause
