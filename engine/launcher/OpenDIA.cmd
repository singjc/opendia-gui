@echo off
rem OpenDIA launcher. Runs the OpenDIA in this folder with its bundled .NET runtime
rem (needed for Thermo .raw files).
setlocal
if exist "%~dp0dotnet\" set "DOTNET_ROOT=%~dp0dotnet"
if exist "%~dp0share\OpenMS\openms_thermo_bridge\managed\" set "OPENMS_THERMO_MANAGED_DIR=%~dp0share\OpenMS\openms_thermo_bridge\managed"
"%~dp0bin\OpenDIA.exe" %*
exit /b %ERRORLEVEL%
