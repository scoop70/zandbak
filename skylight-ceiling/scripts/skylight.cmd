@echo off
rem Snelkoppeling: skylight start^|stop^|restart^|status^|logs^|demo
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0skylight.ps1" %*
