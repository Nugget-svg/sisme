@echo off
chcp 65001 >nul
title Sisme IA
cd /d "%~dp0"
where py >nul 2>nul && (py -3 sisme_ia.py %*) || (python sisme_ia.py %*)
echo.
pause
