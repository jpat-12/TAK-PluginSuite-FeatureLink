@echo off
setlocal EnableDelayedExpansion
rem FeatureLink for TAKX - installer.
rem TAKX has no plugin-package format like WinTAK's .wpk: a TAKX plugin is a jar that goes in
rem <TAKX install>\plugins. This script copies the jar there, then you finish in TAKX
rem (since TAKX 5.7 apps in plugins are installed automatically; just Start it). Run again to update.

rem Program Files is admin-only, so re-launch elevated if needed.
net session >nul 2>&1
if errorlevel 1 (
    echo Requesting administrator rights to write into the TAKX folder...
    if "%~1"=="" (
        powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    ) else (
        powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '\"%~1\"' -Verb RunAs"
    )
    exit /b
)

set "JAR="
for %%F in ("%~dp0plugin.featurelink-*.jar") do set "JAR=%%~fF"
if not defined JAR (
    echo Could not find plugin.featurelink-*.jar next to this script.
    goto :end
)

set "TAKX=%~1"
if defined TAKX goto :have_takx
set COUNT=0
for /d %%D in ("%ProgramFiles%\TAKX*") do (
    if exist "%%~fD\plugins" (
        set /a COUNT+=1
        set "TAKX=%%~fD"
        echo   [!COUNT!] %%~fD
        set "CAND!COUNT!=%%~fD"
    )
)
if %COUNT%==0 (
    echo No TAKX installation with a plugins folder was found under "%ProgramFiles%".
    echo Run this script with your TAKX folder, e.g.:  Install-FeatureLink.bat "D:\TAKX-CIV"
    goto :end
)
if %COUNT% GTR 1 (
    set /p PICK=Several TAKX installs found. Enter the number to install into: 
    for %%N in (!PICK!) do set "TAKX=!CAND%%N!"
)

:have_takx
if not exist "%TAKX%\plugins" (
    echo "%TAKX%\plugins" does not exist - is "%TAKX%" a TAKX installation?
    goto :end
)
rem Remove older FeatureLink jars so TAKX does not load two versions.
del /q "%TAKX%\plugins\plugin.featurelink-*.jar" >nul 2>&1
copy /y "%JAR%" "%TAKX%\plugins\" >nul || (echo Copy failed. & goto :end)
echo.
echo Installed %JAR%
echo      into %TAKX%\plugins
echo.
echo Next: restart TAKX, then select FeatureLink in the Plugins panel and click Start.

:end
echo.
pause
