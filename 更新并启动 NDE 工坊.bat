@echo off
chcp 65001 >nul
setlocal
title NDE 本地开发工坊 - 更新并启动

where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo [未检测到 Node.js]
  echo 请先下载安装 Node.js LTS 长期支持版：https://nodejs.org/
  echo 安装完成后，重新双击本文件即可自动更新并启动 NDE 本地工坊。
  echo.
  pause
  exit /b 1
)

node "%~dp0scripts\nde-workbench-launcher.mjs" --mode=update %*
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
  echo.
  echo 启动或更新过程中遇到提示，请查看上方说明后按任意键关闭窗口。
  pause
)

exit /b %EXIT_CODE%
