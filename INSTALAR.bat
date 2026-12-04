@echo off
setlocal
title Instalar AeM-Text
set "SRC=%~dp0"
set "DEST=%APPDATA%\Adobe\CEP\extensions\AeM-Text"
set "VENV=%APPDATA%\AeM-Text\venv"

if not exist "%SRC%CSXS\manifest.xml" (
  echo Extraia o zip inteiro antes de rodar este arquivo.
  goto fim
)

set "PY="
for %%V in (3.12 3.11 3.13 3.10) do if not defined PY (
  py -%%V -c "import sys" >nul 2>&1 && set "PY=py -%%V"
)
if not defined PY python -c "import sys; sys.exit(not (3,10) <= sys.version_info[:2] <= (3,13))" >nul 2>&1 && set "PY=python"
if not defined PY (
  echo Python 3.10 a 3.13 nao encontrado.
  echo Instale o Python 3.12 pelo site python.org e rode de novo.
  goto fim
)

echo [1/4] Copiando a extensao...
xcopy "%SRC%CSXS" "%DEST%\CSXS\" /e /i /y >nul || goto erro
xcopy "%SRC%engine" "%DEST%\engine\" /e /i /y >nul || goto erro
for %%F in (index.html style.css captions.js main.js review.js host.jsx) do copy /y "%SRC%%%F" "%DEST%\" >nul || goto erro

echo [2/4] Liberando extensoes nao assinadas...
for %%N in (9 10 11 12) do reg add "HKCU\Software\Adobe\CSXS.%%N" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul

echo [3/4] Instalando a IA (pode demorar alguns minutos)...
if not exist "%VENV%\Scripts\python.exe" %PY% -m venv "%VENV%" || goto erro
"%VENV%\Scripts\python.exe" -m pip install --upgrade pip faster-whisper==1.2.1 "av<19" || goto erro
echo [4/4] Baixando os modelos de voz (uns 170 MB)...
"%VENV%\Scripts\python.exe" "%DEST%\engine\models.py" || goto erro

echo.
echo PRONTO. Reabra o After Effects: Janela ^> Extensoes ^> AeM-Text
goto fim

:erro
echo.
echo Deu erro na instalacao. Tire um print desta janela.
:fim
echo.
pause
