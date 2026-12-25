@echo off
chcp 65001 >nul
title Sisme IA
cd /d "%~dp0"
set PY=python
where py >nul 2>nul
if not errorlevel 1 set PY=py -3
%PY% sisme_ia.py %*
echo.
pause
