@echo off
chcp 65001 >nul
title HandSeal Arena 本機伺服器
cd /d "%~dp0"

echo ==========================================
echo   HandSeal Arena - 3D 多人共鬥結印法師
echo ==========================================
echo.

if not exist "node_modules" (
    echo [1/3] 正在安裝相依套件...
    call npm install
    if errorlevel 1 (
        echo 安裝失敗，請檢查網路或 Node.js 環境。
        pause
        exit /b 1
    )
)

if not exist "dist\index.html" (
    echo [2/3] 正在建置前端資源...
    call npm run build
    if errorlevel 1 (
        echo 建置失敗。
        pause
        exit /b 1
    )
)

powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri 'http://localhost:3001/api/health' -TimeoutSec 2; if ($r.ok) { exit 0 } else { exit 1 } } catch { exit 1 }"
if %errorlevel%==0 (
    echo 偵測到伺服器已在 http://localhost:3001 運行，直接開啟瀏覽器...
    start "" "http://localhost:3001"
    timeout /t 2 /nobreak >nul
    exit /b 0
)

echo [3/3] 正在啟動伺服器並開啟瀏覽器...
echo 網址：http://localhost:3001
echo 關閉此視窗即停止伺服器。
echo.

start /b cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:3001"
node server/index.mjs

pause
