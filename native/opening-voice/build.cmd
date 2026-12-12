@echo off
setlocal
rem Run from an x64 Native Tools Command Prompt with the Windows SDK installed.
where cl.exe >nul 2>nul || exit /b 1
set "voiceOut=%~dp0..\..\Unity\StationSub07\Assets\Plugins\x86_64"
if not exist "%voiceOut%" mkdir "%voiceOut%" || exit /b 1
set "voiceWork=%TEMP%\Sub07VoiceBuild-%RANDOM%-%RANDOM%"
mkdir "%voiceWork%" || exit /b 1
pushd "%voiceWork%" || exit /b 1
cl.exe /nologo /std:c++20 /EHsc /O2 /MT /LD /DWIN32_LEAN_AND_MEAN /DNOMINMAX "%~dp0OpeningVoice.cpp" /link windowsapp.lib ole32.lib /OUT:Sub07OpeningVoice.dll
if errorlevel 1 (popd & exit /b 1)
copy /y Sub07OpeningVoice.dll "%voiceOut%\Sub07OpeningVoice.dll" >nul
set "voiceResult=%errorlevel%"
del /q OpeningVoice.obj OpeningVoice.lib OpeningVoice.exp Sub07OpeningVoice.dll
popd
rmdir "%voiceWork%"
exit /b %voiceResult%
