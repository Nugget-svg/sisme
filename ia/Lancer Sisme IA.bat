@echo off
chcp 65001 >nul
title Sisme IA
cd /d "%~dp0"
call :cherche
if defined PY goto lance
echo Python n'est pas installé sur ce PC. Sisme IA en a besoin.
choice /c ON /m "L'installer maintenant depuis la source officielle (O = oui, N = non)"
if errorlevel 2 goto fin
winget install --id Python.Python.3.13 --exact --source winget --scope user
call :cherche
if defined PY goto lance
echo.
echo Python est introuvable. Ferme cette fenêtre, puis relance Sisme IA.
goto fin

:lance
%PY% sisme_ia.py %*

:fin
echo.
pause
exit /b

:cherche
set "PY="
py -3 -c "" >nul 2>nul && set "PY=py -3"
if defined PY exit /b
python -c "" >nul 2>nul && set "PY=python"
if defined PY exit /b
if exist "%LOCALAPPDATA%\Programs\Python\Python313\python.exe" set PY="%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
exit /b
