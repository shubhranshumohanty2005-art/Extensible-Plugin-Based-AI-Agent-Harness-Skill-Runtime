@echo off
setlocal enabledelayedexpansion

pushd "%~dp0" >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Failed to change directory to repository root.
  if not "%HARNESS_NO_PAUSE%"=="1" pause
  exit /b 1
)

set "LAST_EXIT=0"
set "CLI_ARG=%~1"

call :check_prerequisites
if errorlevel 1 (
  set "LAST_EXIT=!ERRORLEVEL!"
  goto :fail_exit
)

if not "%CLI_ARG%"=="" (
  call :dispatch_arg "%CLI_ARG%"
  set "LAST_EXIT=!ERRORLEVEL!"
  if not "!LAST_EXIT!"=="0" goto :fail_exit
  popd >nul 2>&1
  exit /b 0
)

:menu_loop
cls
echo ============================================================================
echo   Extensible Plugin-Based AI Agent Harness ^& Skill Runtime (Windows Launcher)
echo ============================================================================
echo   Root: "%CD%"
echo   pnpm: !PNPM_DISPLAY!
echo.
echo   [1] Start the Studio (API + built web bundle at http://127.0.0.1:3100/)
echo   [2] Dev mode (API server + Vite dev frontend in two windows)
echo   [3] CLI demo (pnpm demo)
echo   [4] Run all checks (build, typecheck, lint, test, secret-scan)
echo   [5] Live provider smoke test (pnpm smoke:live)
echo   [6] Firebase Auth Emulator smoke + Playwright E2E
echo   [7] Docker build and run (docker build + docker compose up)
echo   [8] Exit
echo.
set "CHOICE="
set /p "CHOICE=Select an option [1-8]: "

if "%CHOICE%"=="1" call :mode_start
if "%CHOICE%"=="2" call :mode_dev
if "%CHOICE%"=="3" call :mode_demo
if "%CHOICE%"=="4" call :mode_check
if "%CHOICE%"=="5" call :mode_smoke
if "%CHOICE%"=="6" call :mode_e2e
if "%CHOICE%"=="7" call :mode_docker
if "%CHOICE%"=="8" (
  popd >nul 2>&1
  exit /b 0
)

set "LAST_EXIT=!ERRORLEVEL!"
if not "!LAST_EXIT!"=="0" (
  echo.
  echo [ERROR] Command failed with exit code !LAST_EXIT!.
  if not "%HARNESS_NO_PAUSE%"=="1" pause
) else (
  echo.
  if not "%HARNESS_NO_PAUSE%"=="1" pause
)
goto :menu_loop

:dispatch_arg
set "CMD=%~1"
if /I "!CMD!"=="start" (
  call :mode_start
  exit /b !ERRORLEVEL!
)
if /I "!CMD!"=="dev" (
  call :mode_dev
  exit /b !ERRORLEVEL!
)
if /I "!CMD!"=="demo" (
  call :mode_demo
  exit /b !ERRORLEVEL!
)
if /I "!CMD!"=="check" (
  call :mode_check
  exit /b !ERRORLEVEL!
)
if /I "!CMD!"=="smoke" (
  call :mode_smoke
  exit /b !ERRORLEVEL!
)
if /I "!CMD!"=="e2e" (
  call :mode_e2e
  exit /b !ERRORLEVEL!
)
if /I "!CMD!"=="docker" (
  call :mode_docker
  exit /b !ERRORLEVEL!
)
echo [ERROR] Unknown command "!CMD!". Supported: start, dev, demo, check, smoke, e2e, docker
exit /b 2

:check_prerequisites
where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js 20+ was not found on PATH. Install Node.js 20 or newer and retry.
  exit /b 1
)
for /f "delims=" %%V in ('node -p "parseInt(process.versions.node.split('.')[0], 10)" 2^>nul') do set "NODE_MAJOR=%%V"
if not defined NODE_MAJOR (
  echo [ERROR] Could not determine Node.js version.
  exit /b 1
)
if !NODE_MAJOR! LSS 20 (
  echo [ERROR] Node.js 20+ is required ^(found major version !NODE_MAJOR!^).
  exit /b 1
)
echo [prereq] Node.js major version: !NODE_MAJOR! ^(OK^)

call :resolve_pnpm
if errorlevel 1 exit /b 1

if not exist ".env" (
  if exist ".env.example" (
    copy /Y ".env.example" ".env" >nul
    echo [WARN] ".env" was missing and has been created from ".env.example".
    echo [WARN] Please fill in your GROQ_API_KEY, NVIDIA_API_KEY, and Firebase credentials in ".env".
  ) else (
    echo [ERROR] Neither ".env" nor ".env.example" exists in repository root.
    exit /b 1
  )
)

set "DOCKER_AVAILABLE=0"
docker info >nul 2>&1
if errorlevel 1 (
  echo [WARN] Docker Engine is unavailable or not running. Agent runs will fall back to LocalExecutor.
) else (
  set "DOCKER_AVAILABLE=1"
  echo [prereq] Docker Engine available ^(OK^)
)
exit /b 0

:resolve_pnpm
set "PNPM_BIN="
set "PNPM_IS_NPX=0"
set "PNPM_DISPLAY="

if exist "D:\npm-global\pnpm.cmd" (
  call "D:\npm-global\pnpm.cmd" --version >nul 2>&1
  if not errorlevel 1 (
    set "PNPM_BIN=D:\npm-global\pnpm.cmd"
    set "PNPM_DISPLAY=D:\npm-global\pnpm.cmd"
    echo [pnpm] Using !PNPM_DISPLAY!
    exit /b 0
  )
)

for /f "delims=" %%P in ('where pnpm 2^>nul') do (
  if not defined PNPM_BIN (
    echo "%%P" | findstr /I /C:"C:\Program Files\nodejs" >nul
    if errorlevel 1 (
      call "%%P" --version >nul 2>&1
      if not errorlevel 1 (
        set "PNPM_BIN=%%P"
        set "PNPM_DISPLAY=%%P"
      )
    ) else (
      call "%%P" --version >nul 2>&1
      if not errorlevel 1 (
        set "PNPM_BIN=%%P"
        set "PNPM_DISPLAY=%%P"
      ) else (
        echo [WARN] Skipping broken corepack shim at "%%P".
      )
    )
  )
)
if defined PNPM_BIN (
  echo [pnpm] Using !PNPM_DISPLAY!
  exit /b 0
)

where npx >nul 2>&1
if not errorlevel 1 (
  set "PNPM_IS_NPX=1"
  set "PNPM_DISPLAY=npx pnpm"
  echo [pnpm] Using fallback: npx pnpm
  exit /b 0
)

echo [ERROR] Could not locate pnpm or npx on PATH. Install pnpm ^(`npm install -g pnpm`^) and retry.
exit /b 1

:run_pnpm
if "!PNPM_IS_NPX!"=="1" (
  call npx --yes pnpm %*
  exit /b !ERRORLEVEL!
)
call "!PNPM_BIN!" %*
exit /b !ERRORLEVEL!

:ensure_deps
node -e "const fs=require('fs'); if(fs.existsSync('node_modules')===false) process.exit(1); const lock=fs.existsSync('pnpm-lock.yaml')?fs.statSync('pnpm-lock.yaml').mtimeMs:0; const marker='node_modules/.modules.yaml'; if(fs.existsSync(marker)===false) process.exit(1); const m=fs.statSync(marker).mtimeMs; process.exit(lock>m?1:0);" >nul 2>&1
if not errorlevel 1 (
  echo [deps] node_modules is up to date; skipping install.
  exit /b 0
)
echo [deps] Installing dependencies...
call :run_pnpm install
exit /b !ERRORLEVEL!

:ensure_build
node -e "const fs=require('fs'), path=require('path'); const pkgs=['store','auth','sandbox','skills','core','server','web']; function newest(p){ if(fs.existsSync(p)===false) return 0; const st=fs.statSync(p); if(st.isDirectory()===false) return st.mtimeMs; let mx=0; for(const e of fs.readdirSync(p)){ if(e==='node_modules'||e==='dist'||e==='e2e'||e==='test-results') continue; const v=newest(path.join(p,e)); if(v>mx) mx=v; } return mx; } const baseM=fs.existsSync('tsconfig.base.json')?fs.statSync('tsconfig.base.json').mtimeMs:0; for(const pkg of pkgs){ const dist=path.join('packages',pkg,'dist'); const entry=pkg==='web'?path.join(dist,'index.html'):path.join(dist,'index.js'); if(fs.existsSync(entry)===false) process.exit(1); const outM=fs.statSync(entry).mtimeMs; const srcM=Math.max(baseM, newest(path.join('packages',pkg,'src')), pkg==='web'&&fs.existsSync('packages/web/index.html')?fs.statSync('packages/web/index.html').mtimeMs:0); if(srcM>outM) process.exit(1); } process.exit(0);" >nul 2>&1
if not errorlevel 1 (
  echo [build] All dist outputs are up to date; skipping build.
  exit /b 0
)
echo [build] Building workspace packages...
call :run_pnpm -r build
exit /b !ERRORLEVEL!

:configure_loopback_env
set "HOST=127.0.0.1"
if "%PORT%"=="" set "PORT=3100"

node -e "const fs=require('fs'); const env={}; if(fs.existsSync('.env')){ for(const line of fs.readFileSync('.env','utf8').split(/\r?\n/)){ const m=line.match(/^([A-Z0-9_]+)=(.*)$/); if(m) env[m[1]]=m[2].trim(); } } const hasFb=Boolean(env.GOOGLE_APPLICATION_CREDENTIALS || env.FIREBASE_PRIVATE_KEY || env.FIREBASE_AUTH_EMULATOR_HOST || env.AUTH_DISABLED==='true' || process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.FIREBASE_PRIVATE_KEY || process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.AUTH_DISABLED==='true'); process.exit(hasFb?0:1);" >nul 2>&1
if errorlevel 1 (
  echo [WARN] Firebase Admin credentials not configured in .env; enabling local AUTH_DISABLED=true on 127.0.0.1.
  set "AUTH_DISABLED=true"
)

node -e "const fs=require('fs'); const env={}; if(fs.existsSync('.env')){ for(const line of fs.readFileSync('.env','utf8').split(/\r?\n/)){ const m=line.match(/^([A-Z0-9_]+)=(.*)$/); if(m) env[m[1]]=m[2].trim(); } } const hasLlm=Boolean(env.GROQ_API_KEY || env.NVIDIA_API_KEY || env.MOCK_PROVIDER==='true' || process.env.GROQ_API_KEY || process.env.NVIDIA_API_KEY || process.env.MOCK_PROVIDER==='true'); process.exit(hasLlm?0:1);" >nul 2>&1
if errorlevel 1 (
  echo [WARN] No GROQ_API_KEY or NVIDIA_API_KEY set in .env; enabling MOCK_PROVIDER=true for local run.
  set "MOCK_PROVIDER=true"
)
exit /b 0

:mode_start
call :ensure_deps
if errorlevel 1 exit /b !ERRORLEVEL!
call :ensure_build
if errorlevel 1 exit /b !ERRORLEVEL!
call :configure_loopback_env
set "STUDIO_URL=http://127.0.0.1:!PORT!/"
echo [start] Starting Agent Harness Studio on !STUDIO_URL! ^(HOST=!HOST!^)...
if not "%HARNESS_NO_BROWSER%"=="1" (
  start "" /B powershell -NoProfile -Command "$p=if($env:PORT){$env:PORT}else{'3100'}; $u='http://127.0.0.1:'+$p; for($i=0; $i -lt 60; $i++){ try { $r=Invoke-WebRequest -UseBasicParsing -Uri ($u+'/health') -TimeoutSec 2; if($r.StatusCode -eq 200){ Start-Process ($u+'/'); break } } catch {}; Start-Sleep -Milliseconds 500 }" >nul 2>&1
)
node "packages\server\dist\bin.js"
exit /b !ERRORLEVEL!

:mode_dev
call :ensure_deps
if errorlevel 1 exit /b !ERRORLEVEL!
call :ensure_build
if errorlevel 1 exit /b !ERRORLEVEL!
call :configure_loopback_env
echo [dev] Launching API server ^(127.0.0.1:3100^) and Vite dev server ^(http://localhost:5173^)...
if "!PNPM_IS_NPX!"=="1" (
  start "Agent Harness Server" /D "%CD%" cmd /S /k "set HOST=127.0.0.1 && npx --yes pnpm dev:server"
  start "Agent Harness Web (Vite)" /D "%CD%" cmd /S /k "npx --yes pnpm dev:web"
) else (
  set "HARNESS_PNPM=!PNPM_BIN!"
  start "Agent Harness Server" /D "%CD%" cmd /S /k "set HOST=127.0.0.1 && call "!HARNESS_PNPM!" dev:server"
  start "Agent Harness Web (Vite)" /D "%CD%" cmd /S /k "call "!HARNESS_PNPM!" dev:web"
)
exit /b 0

:mode_demo
call :ensure_deps
if errorlevel 1 exit /b !ERRORLEVEL!
call :ensure_build
if errorlevel 1 exit /b !ERRORLEVEL!
call :run_pnpm demo
exit /b !ERRORLEVEL!

:mode_check
call :ensure_deps
if errorlevel 1 exit /b !ERRORLEVEL!
echo [check] Running build...
call :run_pnpm -r build
if errorlevel 1 exit /b !ERRORLEVEL!
echo [check] Running typecheck...
call :run_pnpm -r typecheck
if errorlevel 1 exit /b !ERRORLEVEL!
echo [check] Running lint...
call :run_pnpm run lint
if errorlevel 1 exit /b !ERRORLEVEL!
echo [check] Running tests...
call :run_pnpm -r test
if errorlevel 1 exit /b !ERRORLEVEL!
echo [check] Running secret-scan...
call :run_pnpm run secret-scan
exit /b !ERRORLEVEL!

:mode_smoke
call :ensure_deps
if errorlevel 1 exit /b !ERRORLEVEL!
call :ensure_build
if errorlevel 1 exit /b !ERRORLEVEL!
call :run_pnpm smoke:live
exit /b !ERRORLEVEL!

:mode_e2e
call :ensure_deps
if errorlevel 1 exit /b !ERRORLEVEL!
call :ensure_build
if errorlevel 1 exit /b !ERRORLEVEL!
set "FIREBASE_BIN="
if exist "D:\npm-global\firebase.cmd" (
  set "FIREBASE_BIN=D:\npm-global\firebase.cmd"
) else (
  for /f "delims=" %%F in ('where firebase 2^>nul') do (
    if not defined FIREBASE_BIN set "FIREBASE_BIN=%%F"
  )
)
if not defined FIREBASE_BIN (
  echo [ERROR] Firebase CLI ^(`firebase`^) not found. Install via `npm install -g firebase-tools`.
  exit /b 1
)
if "!PNPM_IS_NPX!"=="1" (
  call "!FIREBASE_BIN!" emulators:exec --only auth --project extensible-plugin-based-ai "npx --yes pnpm smoke:emulator && npx --yes pnpm --filter @agent-harness/web test:e2e"
) else (
  call "!FIREBASE_BIN!" emulators:exec --only auth --project extensible-plugin-based-ai "!PNPM_BIN! smoke:emulator && !PNPM_BIN! --filter @agent-harness/web test:e2e"
)
exit /b !ERRORLEVEL!

:mode_docker
if not "!DOCKER_AVAILABLE!"=="1" (
  echo [ERROR] Docker Engine is required for option 7. Start Docker Desktop and retry.
  exit /b 1
)
docker build -t agent-harness:local .
if errorlevel 1 exit /b !ERRORLEVEL!
docker compose up
exit /b !ERRORLEVEL!

:fail_exit
echo.
echo [ERROR] Launcher exited with code !LAST_EXIT!.
if not "%HARNESS_NO_PAUSE%"=="1" pause
popd >nul 2>&1
exit /b !LAST_EXIT!
