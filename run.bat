@echo off
setlocal enabledelayedexpansion

pushd "%~dp0" >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Failed to change directory to repository root.
  call :maybe_pause
  exit /b 1
)

set "LAST_EXIT=0"
set "CLI_ARG=%~1"
set "CLI_ARG2=%~2"
set "MENU_MSG="

set "IS_TTY=0"
node -e "process.exit(process.stdin.isTTY ? 0 : 1)" >nul 2>&1
if not errorlevel 1 set "IS_TTY=1"

call :check_prerequisites
set "LAST_EXIT=!ERRORLEVEL!"
if not "!LAST_EXIT!"=="0" goto :fail_exit

if not "!CLI_ARG!"=="" (
  call :dispatch_arg "!CLI_ARG!" "!CLI_ARG2!"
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
if defined MENU_MSG (
  echo   [WARN] !MENU_MSG!
  echo.
  set "MENU_MSG="
)
echo   [1] Start the Studio (API + built web bundle on http://127.0.0.1:!STUDIO_PORT!/)
echo   [2] Dev mode (API server + Vite dev frontend in two windows)
echo   [3] CLI demo (pnpm demo)
echo   [4] Run all checks (build, typecheck, lint, test, secret-scan)
echo   [5] Live provider smoke test (pnpm smoke:live)
echo   [6] Firebase Auth Emulator smoke + Playwright E2E
echo   [7] Docker build and run (docker build + docker compose up)
echo   [8] Exit
echo   [S] Setup wizard (.env keys, workspace folders, provider check)
echo   [A] Run everything
echo.
set "CHOICE="
set /p "CHOICE=Select an option [1-8, S, A]: "

if not defined CHOICE (
  if "!IS_TTY!"=="0" (
    popd >nul 2>&1
    exit /b 0
  )
  set "MENU_MSG=Invalid option. Please select 1-8, S, or A."
  goto :menu_loop
)

set "LAST_EXIT=0"
if "!CHOICE!"=="1" (
  call :mode_start
  set "LAST_EXIT=!ERRORLEVEL!"
) else if "!CHOICE!"=="2" (
  call :mode_dev
  set "LAST_EXIT=!ERRORLEVEL!"
) else if "!CHOICE!"=="3" (
  call :mode_demo
  set "LAST_EXIT=!ERRORLEVEL!"
) else if "!CHOICE!"=="4" (
  call :mode_check
  set "LAST_EXIT=!ERRORLEVEL!"
) else if "!CHOICE!"=="5" (
  call :mode_smoke
  set "LAST_EXIT=!ERRORLEVEL!"
) else if "!CHOICE!"=="6" (
  call :mode_e2e
  set "LAST_EXIT=!ERRORLEVEL!"
) else if "!CHOICE!"=="7" (
  call :mode_docker
  set "LAST_EXIT=!ERRORLEVEL!"
) else if "!CHOICE!"=="8" (
  popd >nul 2>&1
  exit /b 0
) else if /I "!CHOICE!"=="S" (
  call :mode_setup
  set "LAST_EXIT=!ERRORLEVEL!"
) else if /I "!CHOICE!"=="A" (
  call :mode_all
  set "LAST_EXIT=!ERRORLEVEL!"
) else (
  echo Invalid option: "!CHOICE!". Please choose 1-8, S, or A.
  set "MENU_MSG=Invalid option. Please choose 1-8, S, or A."
  goto :menu_loop
)

if not "!LAST_EXIT!"=="0" (
  echo.
  echo [ERROR] Command failed with exit code !LAST_EXIT!.
) else (
  echo.
)
call :maybe_pause
goto :menu_loop

:maybe_pause
if "%HARNESS_NO_PAUSE%"=="1" exit /b 0
if "!IS_TTY!"=="0" exit /b 0
pause
exit /b 0

:dispatch_arg
set "CMD=%~1"
set "SUB_ARG=%~2"
set "CMD_EXIT=0"
if /I "!CMD!"=="start" (
  call :mode_start
  set "CMD_EXIT=!ERRORLEVEL!"
  exit /b !CMD_EXIT!
)
if /I "!CMD!"=="dev" (
  call :mode_dev
  set "CMD_EXIT=!ERRORLEVEL!"
  exit /b !CMD_EXIT!
)
if /I "!CMD!"=="demo" (
  call :mode_demo
  set "CMD_EXIT=!ERRORLEVEL!"
  exit /b !CMD_EXIT!
)
if /I "!CMD!"=="check" (
  call :mode_check
  set "CMD_EXIT=!ERRORLEVEL!"
  exit /b !CMD_EXIT!
)
if /I "!CMD!"=="smoke" (
  call :mode_smoke
  set "CMD_EXIT=!ERRORLEVEL!"
  exit /b !CMD_EXIT!
)
if /I "!CMD!"=="e2e" (
  call :mode_e2e
  set "CMD_EXIT=!ERRORLEVEL!"
  exit /b !CMD_EXIT!
)
if /I "!CMD!"=="docker" (
  call :mode_docker
  set "CMD_EXIT=!ERRORLEVEL!"
  exit /b !CMD_EXIT!
)
if /I "!CMD!"=="setup" (
  call :mode_setup
  set "CMD_EXIT=!ERRORLEVEL!"
  exit /b !CMD_EXIT!
)
if /I "!CMD!"=="all" (
  call :mode_all "!SUB_ARG!"
  set "CMD_EXIT=!ERRORLEVEL!"
  exit /b !CMD_EXIT!
)
echo [ERROR] Unknown command "!CMD!". Supported: start, dev, demo, check, smoke, e2e, docker, setup, all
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

call :load_env_defaults
set "DOCKER_AVAILABLE=0"
docker info >nul 2>&1
if errorlevel 1 (
  echo [WARN] Docker Engine is unavailable or not running. Agent runs will fall back to LocalExecutor.
) else (
  set "DOCKER_AVAILABLE=1"
  echo [prereq] Docker Engine available ^(OK^)
)
exit /b 0

:load_env_defaults
set "STUDIO_PORT=3100"
set "VITE_DEV_PORT=5173"
set "ENV_FIREBASE_PROJECT_ID="
if exist ".env" (
  for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
    if /I "%%A"=="PORT" if not "%%B"=="" set "STUDIO_PORT=%%B"
    if /I "%%A"=="VITE_PORT" if not "%%B"=="" set "VITE_DEV_PORT=%%B"
    if /I "%%A"=="FIREBASE_PROJECT_ID" if not "%%B"=="" set "ENV_FIREBASE_PROJECT_ID=%%B"
  )
)
if not "%PORT%"=="" set "STUDIO_PORT=%PORT%"
if not "%VITE_PORT%"=="" set "VITE_DEV_PORT=%VITE_PORT%"
if not "%FIREBASE_PROJECT_ID%"=="" set "ENV_FIREBASE_PROJECT_ID=%FIREBASE_PROJECT_ID%"
exit /b 0

:resolve_pnpm
set "PNPM_BIN="
set "PNPM_IS_NPX=0"
set "PNPM_DISPLAY="

if defined HARNESS_PNPM (
  if exist "%HARNESS_PNPM%" (
    call "%HARNESS_PNPM%" --version >nul 2>&1
    if not errorlevel 1 (
      set "PNPM_BIN=%HARNESS_PNPM%"
      set "PNPM_DISPLAY=%HARNESS_PNPM%"
      echo [pnpm] Using !PNPM_DISPLAY!
      exit /b 0
    )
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

if not defined PNPM_BIN (
  if defined APPDATA (
    if exist "%APPDATA%\npm\pnpm.cmd" (
      call "%APPDATA%\npm\pnpm.cmd" --version >nul 2>&1
      if not errorlevel 1 (
        set "PNPM_BIN=%APPDATA%\npm\pnpm.cmd"
        set "PNPM_DISPLAY=%APPDATA%\npm\pnpm.cmd"
      )
    )
  )
)

if not defined PNPM_BIN (
  for /f "delims=" %%G in ('npm prefix -g 2^>nul') do (
    if not defined PNPM_BIN if exist "%%G\pnpm.cmd" (
      call "%%G\pnpm.cmd" --version >nul 2>&1
      if not errorlevel 1 (
        set "PNPM_BIN=%%G\pnpm.cmd"
        set "PNPM_DISPLAY=%%G\pnpm.cmd"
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

echo [ERROR] Could not locate pnpm or npx on PATH. Install pnpm ^(`npm install -g pnpm`^) or set HARNESS_PNPM.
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
call :load_env_defaults
set "HOST=127.0.0.1"
if "%PORT%"=="" set "PORT=!STUDIO_PORT!"
set "LOCAL_AUTH_MODE=real"

node -e "const fs=require('fs'); const env={}; if(fs.existsSync('.env')){ for(const line of fs.readFileSync('.env','utf8').split(/\r?\n/)){ const m=line.match(/^([A-Z0-9_]+)=(.*)$/); if(m) env[m[1]]=m[2].trim(); } } const merged={...env, ...process.env}; const hasAdmin=Boolean(merged.GOOGLE_APPLICATION_CREDENTIALS || (merged.FIREBASE_PROJECT_ID && merged.FIREBASE_CLIENT_EMAIL && merged.FIREBASE_PRIVATE_KEY) || merged.FIREBASE_AUTH_EMULATOR_HOST); if(merged.AUTH_DISABLED==='true' || merged.HARNESS_DEV_BYPASS==='1'){ process.exit(2); } process.exit(hasAdmin?0:1);" >nul 2>&1
set "FB_CHECK_EC=!ERRORLEVEL!"
if "!FB_CHECK_EC!"=="0" (
  set "AUTH_DISABLED=false"
  set "LOCAL_AUTH_MODE=real"
) else if "!FB_CHECK_EC!"=="2" (
  echo [WARN] Local dev bypass active ^(AUTH_DISABLED=true on 127.0.0.1^). Never use in production.
  set "AUTH_DISABLED=true"
  set "LOCAL_AUTH_MODE=dev_bypass"
) else (
  echo [WARN] Firebase Admin credentials are not configured in ".env".
  if "!IS_TTY!"=="1" (
    set "BYPASS_CHOICE="
    set /p "BYPASS_CHOICE=Enable local dev bypass? [y/N]: "
    if /I "!BYPASS_CHOICE!"=="Y" (
      echo [WARN] Enabling local dev bypass ^(AUTH_DISABLED=true on 127.0.0.1^).
      set "AUTH_DISABLED=true"
      set "LOCAL_AUTH_MODE=dev_bypass"
    ) else if /I "!BYPASS_CHOICE!"=="YES" (
      echo [WARN] Enabling local dev bypass ^(AUTH_DISABLED=true on 127.0.0.1^).
      set "AUTH_DISABLED=true"
      set "LOCAL_AUTH_MODE=dev_bypass"
    ) else (
      call :print_firebase_env_help
      exit /b 2
    )
  ) else (
    echo [ERROR] Non-interactive run without Firebase Admin credentials ^(set HARNESS_DEV_BYPASS=1 to allow local bypass^).
    call :print_firebase_env_help
    exit /b 2
  )
)

node -e "const fs=require('fs'); const env={}; if(fs.existsSync('.env')){ for(const line of fs.readFileSync('.env','utf8').split(/\r?\n/)){ const m=line.match(/^([A-Z0-9_]+)=(.*)$/); if(m) env[m[1]]=m[2].trim(); } } const hasLlm=Boolean(env.GROQ_API_KEY || env.NVIDIA_API_KEY || env.MOCK_PROVIDER==='true' || process.env.GROQ_API_KEY || process.env.NVIDIA_API_KEY || process.env.MOCK_PROVIDER==='true'); process.exit(hasLlm?0:1);" >nul 2>&1
if errorlevel 1 (
  echo [WARN] No GROQ_API_KEY or NVIDIA_API_KEY set in .env; enabling MOCK_PROVIDER=true for local run.
  set "MOCK_PROVIDER=true"
)
exit /b 0

:print_firebase_env_help
echo.
echo Add the following placeholder lines to ".env" to configure real Firebase Google Sign-In:
echo   AUTH_DISABLED=false
echo   FIREBASE_PROJECT_ID=your-firebase-project-id
echo   GOOGLE_APPLICATION_CREDENTIALS=C:\path\to\service-account.json
echo   VITE_FIREBASE_API_KEY=your-web-api-key
echo   VITE_FIREBASE_AUTH_DOMAIN=your-firebase-project-id.firebaseapp.com
echo   VITE_FIREBASE_PROJECT_ID=your-firebase-project-id
echo   VITE_FIREBASE_STORAGE_BUCKET=your-firebase-project-id.firebasestorage.app
echo   VITE_FIREBASE_MESSAGING_SENDER_ID=your-messaging-sender-id
echo   VITE_FIREBASE_APP_ID=your-web-app-id
echo.
echo See README.md ^("Enable Google login"^) for Firebase Console setup steps, then run
echo "pnpm check:auth" to validate your configuration.
exit /b 0

:has_live_llm_keys
node -e "const fs=require('fs'); const env={}; if(fs.existsSync('.env')){ for(const line of fs.readFileSync('.env','utf8').split(/\r?\n/)){ const m=line.match(/^([A-Z0-9_]+)=(.*)$/); if(m) env[m[1]]=m[2].trim(); } } const hasLive=Boolean(env.GROQ_API_KEY || env.NVIDIA_API_KEY || process.env.GROQ_API_KEY || process.env.NVIDIA_API_KEY); process.exit(hasLive?0:1);" >nul 2>&1
exit /b !ERRORLEVEL!

:spawn_browser_opener
if "%HARNESS_NO_BROWSER%"=="1" exit /b 0
set "BROWSER_HOST=127.0.0.1"
if /I "!LOCAL_AUTH_MODE!"=="real" set "BROWSER_HOST=localhost"
start "" /B powershell -NoProfile -Command "$p=if($env:PORT){$env:PORT}else{'3100'}; $h=if($env:BROWSER_HOST){$env:BROWSER_HOST}else{'127.0.0.1'}; $u='http://127.0.0.1:'+$p; $b='http://'+$h+':'+$p; for($i=0; $i -lt 60; $i++){ try { $r=Invoke-WebRequest -UseBasicParsing -Uri ($u+'/health') -TimeoutSec 2; if($r.StatusCode -eq 200){ Start-Process ($b+'/'); break } } catch {}; Start-Sleep -Milliseconds 500 }" >nul 2>&1
exit /b 0

:mode_start
call :ensure_deps
if errorlevel 1 exit /b !ERRORLEVEL!
call :ensure_build
if errorlevel 1 exit /b !ERRORLEVEL!
call :configure_loopback_env
if errorlevel 1 exit /b !ERRORLEVEL!
if not "!LOCAL_AUTH_MODE!"=="dev_bypass" (
  echo [auth] Checking Firebase configuration ^(scripts\check-auth-setup.mjs^)...
  node "scripts\check-auth-setup.mjs"
  if errorlevel 1 (
    echo [ERROR] Firebase auth setup check failed. Update ".env" or set HARNESS_DEV_BYPASS=1 for local dev bypass.
    exit /b 2
  )
)
set "STUDIO_URL=http://127.0.0.1:!PORT!/"
if /I "!LOCAL_AUTH_MODE!"=="real" set "STUDIO_URL=http://localhost:!PORT!/"
echo [start] Starting Agent Harness Studio on !STUDIO_URL! ^(HOST=!HOST!^)...
call :spawn_browser_opener
node "packages\server\dist\bin.js"
set "START_EC=!ERRORLEVEL!"
exit /b !START_EC!

:mode_dev
call :ensure_deps
if errorlevel 1 exit /b !ERRORLEVEL!
call :ensure_build
if errorlevel 1 exit /b !ERRORLEVEL!
call :configure_loopback_env
if errorlevel 1 exit /b !ERRORLEVEL!
echo [dev] Launching API server ^(127.0.0.1:!PORT!^) and Vite dev server ^(http://localhost:!VITE_DEV_PORT!^)...
set "HARNESS_PNPM=!PNPM_BIN!"
set "HARNESS_PNPM_NPX=!PNPM_IS_NPX!"
if "!PNPM_IS_NPX!"=="1" (
  start "Agent Harness Server" /D "%CD%" cmd /S /k "npx --yes pnpm dev:server"
  start "Agent Harness Web (Vite)" /D "%CD%" cmd /S /k "npx --yes pnpm --filter @agent-harness/web dev"
) else (
  for %%I in ("!PNPM_BIN!") do set "PATH=%%~dpI;!PATH!"
  start "Agent Harness Server" /D "%CD%" cmd /S /k "call "%HARNESS_PNPM%" dev:server"
  start "Agent Harness Web (Vite)" /D "%CD%" cmd /S /k "call "%HARNESS_PNPM%" --filter @agent-harness/web dev"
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
echo [check] Verifying lockfile and manifest sync...
call :run_pnpm install --frozen-lockfile
if errorlevel 1 (
  echo [ERROR] Lockfile out of sync or frozen-lockfile install failed. Run "pnpm install" and commit updated pnpm-lock.yaml.
  exit /b 1
)
if exist ".git" (
  git diff --exit-code -- pnpm-lock.yaml package.json "packages/*/package.json"
  if errorlevel 1 (
    echo [ERROR] Uncommitted changes detected in pnpm-lock.yaml or package.json. Stage or revert them before running check.
    exit /b 1
  )
)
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
if "!DOCKER_AVAILABLE!"=="1" if not defined REQUIRE_DOCKER set "REQUIRE_DOCKER=1"
call :run_pnpm -r test
if errorlevel 1 exit /b !ERRORLEVEL!
echo [check] Running secret-scan...
call :run_pnpm run secret-scan
if errorlevel 1 exit /b !ERRORLEVEL!
echo [check] Running production dependency audit...
call :run_pnpm audit --prod --audit-level=high
exit /b !ERRORLEVEL!

:mode_smoke
call :ensure_deps
if errorlevel 1 exit /b !ERRORLEVEL!
call :ensure_build
if errorlevel 1 exit /b !ERRORLEVEL!
call :run_pnpm smoke:live
exit /b !ERRORLEVEL!

:mode_setup
node "scripts\setup-wizard.mjs"
exit /b !ERRORLEVEL!

:find_firebase_cli
set "FIREBASE_BIN="
if defined HARNESS_FIREBASE (
  if exist "%HARNESS_FIREBASE%" (
    set "FIREBASE_BIN=%HARNESS_FIREBASE%"
    exit /b 0
  )
)
for /f "delims=" %%F in ('where firebase 2^>nul') do (
  if not defined FIREBASE_BIN set "FIREBASE_BIN=%%F"
)
if not defined FIREBASE_BIN (
  if defined APPDATA if exist "%APPDATA%\npm\firebase.cmd" set "FIREBASE_BIN=%APPDATA%\npm\firebase.cmd"
)
if not defined FIREBASE_BIN (
  for /f "delims=" %%G in ('npm prefix -g 2^>nul') do (
    if not defined FIREBASE_BIN if exist "%%G\firebase.cmd" set "FIREBASE_BIN=%%G\firebase.cmd"
  )
)
if not defined FIREBASE_BIN exit /b 1
exit /b 0

:mode_e2e
call :ensure_deps
if errorlevel 1 exit /b !ERRORLEVEL!
call :ensure_build
if errorlevel 1 exit /b !ERRORLEVEL!
call :find_firebase_cli
if errorlevel 1 (
  echo [ERROR] Firebase CLI ^(`firebase`^) not found. Install via `npm install -g firebase-tools` or set HARNESS_FIREBASE.
  exit /b 1
)
call :load_env_defaults
set "E2E_PROJECT=!ENV_FIREBASE_PROJECT_ID!"
if "!E2E_PROJECT!"=="" set "E2E_PROJECT=demo-agent-harness"
set "HARNESS_PNPM=!PNPM_BIN!"
set "HARNESS_PNPM_NPX=!PNPM_IS_NPX!"
call "!FIREBASE_BIN!" emulators:exec --only auth --project !E2E_PROJECT! "cmd /c scripts\e2e-exec.cmd"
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

:record_result
set /a RES_COUNT+=1
set "RES_NAME_!RES_COUNT!=%~1"
set "RES_STAT_!RES_COUNT!=%~2"
set "RES_NOTE_!RES_COUNT!=%~3"
if /I "%~2"=="FAIL" set "ALL_HAS_FAIL=1"
exit /b 0

:mode_all
set "ALL_NO_START=0"
if /I "%~1"=="--no-start" set "ALL_NO_START=1"
set "RES_COUNT=0"
set "ALL_HAS_FAIL=0"

echo.
echo ============================================================================
echo   Running All Stages ^(NO_START=!ALL_NO_START!^)
echo ============================================================================

echo.
echo --- Stage 1: Setup ^(deps and build^) ---
call :ensure_deps
set "S1_DEPS=!ERRORLEVEL!"
set "S1_BUILD=0"
if "!S1_DEPS!"=="0" (
  call :ensure_build
  set "S1_BUILD=!ERRORLEVEL!"
)
if "!S1_DEPS!"=="0" if "!S1_BUILD!"=="0" (
  call :record_result "1. Setup" "PASS" "Prerequisites, dependencies, and dist ready"
) else (
  call :record_result "1. Setup" "FAIL" "ensure_deps=!S1_DEPS! ensure_build=!S1_BUILD!"
)

echo.
echo --- Stage 2: Checks ^(build, typecheck, lint, test, secret-scan^) ---
call :run_pnpm -r build
set "SC=!ERRORLEVEL!"
if "!SC!"=="0" (
  call :record_result "2a. Check: build" "PASS" "pnpm -r build succeeded"
) else (
  call :record_result "2a. Check: build" "FAIL" "exit !SC!"
)

call :run_pnpm -r typecheck
set "SC=!ERRORLEVEL!"
if "!SC!"=="0" (
  call :record_result "2b. Check: typecheck" "PASS" "pnpm -r typecheck succeeded"
) else (
  call :record_result "2b. Check: typecheck" "FAIL" "exit !SC!"
)

call :run_pnpm run lint
set "SC=!ERRORLEVEL!"
if "!SC!"=="0" (
  call :record_result "2c. Check: lint" "PASS" "pnpm run lint succeeded"
) else (
  call :record_result "2c. Check: lint" "FAIL" "exit !SC!"
)

call :run_pnpm -r test
set "SC=!ERRORLEVEL!"
if "!SC!"=="0" (
  call :record_result "2d. Check: test" "PASS" "pnpm -r test succeeded"
) else (
  call :record_result "2d. Check: test" "FAIL" "exit !SC!"
)

call :run_pnpm run secret-scan
set "SC=!ERRORLEVEL!"
if "!SC!"=="0" (
  call :record_result "2e. Check: secret-scan" "PASS" "Zero leaked secrets found"
) else (
  call :record_result "2e. Check: secret-scan" "FAIL" "exit !SC!"
)

echo.
echo --- Stage 3: CLI demo ---
call :run_pnpm demo
set "SC=!ERRORLEVEL!"
if "!SC!"=="0" (
  call :record_result "3. CLI demo" "PASS" "pnpm demo committed DAG session"
) else (
  call :record_result "3. CLI demo" "FAIL" "exit !SC!"
)

echo.
echo --- Stage 4: Live provider smoke ---
call :has_live_llm_keys
if errorlevel 1 (
  echo [SKIPPED] Live provider smoke: neither GROQ_API_KEY nor NVIDIA_API_KEY is set.
  call :record_result "4. Live smoke" "SKIPPED" "GROQ_API_KEY and NVIDIA_API_KEY not set"
) else (
  call :run_pnpm smoke:live
  set "SC=!ERRORLEVEL!"
  if "!SC!"=="0" (
    call :record_result "4. Live smoke" "PASS" "Groq, NIM, and fallback verified"
  ) else (
    call :record_result "4. Live smoke" "FAIL" "exit !SC!"
  )
)

echo.
echo --- Stage 5: Emulator + Playwright E2E ---
if defined HARNESS_JAVA (
  "%HARNESS_JAVA%" -version >nul 2>&1
) else (
  java -version >nul 2>&1
)
if errorlevel 1 (
  echo [SKIPPED] Emulator + E2E: Java is missing from PATH.
  call :record_result "5. Emulator + E2E" "SKIPPED" "Java runtime missing"
) else (
  call :find_firebase_cli
  if errorlevel 1 (
    echo [SKIPPED] Emulator + E2E: Firebase CLI is missing.
    call :record_result "5. Emulator + E2E" "SKIPPED" "Firebase CLI missing"
  ) else (
    call :mode_e2e
    set "SC=!ERRORLEVEL!"
    if "!SC!"=="0" (
      call :record_result "5. Emulator + E2E" "PASS" "smoke:emulator and Playwright passed"
    ) else (
      call :record_result "5. Emulator + E2E" "FAIL" "exit !SC!"
    )
  )
)

echo.
echo --- Stage 6: Docker build ---
if not "!DOCKER_AVAILABLE!"=="1" (
  echo [SKIPPED] Docker build: Docker Engine unavailable.
  call :record_result "6. Docker build" "SKIPPED" "Docker Engine unavailable"
) else (
  docker build -t agent-harness:local .
  set "SC=!ERRORLEVEL!"
  if "!SC!"=="0" (
    call :record_result "6. Docker build" "PASS" "Built agent-harness:local image"
  ) else (
    call :record_result "6. Docker build" "FAIL" "exit !SC!"
  )
)

echo.
echo --- Stage 7: Start the Studio ---
if "!ALL_NO_START!"=="1" (
  echo [SKIPPED] Start the Studio: --no-start specified.
  call :record_result "7. Start Studio" "SKIPPED" "--no-start"
) else (
  call :configure_loopback_env
  if errorlevel 1 (
    call :record_result "7. Start Studio" "FAIL" "Firebase creds missing (set HARNESS_DEV_BYPASS=1)"
  ) else (
    echo [start] Launching Agent Harness Server window on http://127.0.0.1:!PORT!/...
    start "Agent Harness Server" /D "%CD%" cmd /S /k "node packages\server\dist\bin.js"
    node -e "const port=process.env.PORT||'3100'; const url='http://127.0.0.1:'+port+'/health'; const deadline=Date.now()+30000; async function poll(){ while(Date.now()<deadline){ try{ const r=await fetch(url); if(r.status===200){ process.exit(0); } }catch{} await new Promise(r=>setTimeout(r,500)); } process.exit(1); } poll();"
    set "SC=!ERRORLEVEL!"
    if "!SC!"=="0" (
      set "BROWSER_HOST=127.0.0.1"
      if /I "!LOCAL_AUTH_MODE!"=="real" set "BROWSER_HOST=localhost"
      if not "%HARNESS_NO_BROWSER%"=="1" (
        powershell -NoProfile -Command "$h=if($env:BROWSER_HOST){$env:BROWSER_HOST}else{'127.0.0.1'}; Start-Process ('http://' + $h + ':' + (if($env:PORT){$env:PORT}else{'3100'}) + '/')" >nul 2>&1
      )
      call :record_result "7. Start Studio" "PASS" "Listening on http://!BROWSER_HOST!:!PORT!/"
    ) else (
      call :record_result "7. Start Studio" "FAIL" "Health check timed out after 30s"
    )
  )
)

call :print_summary
exit /b !ALL_HAS_FAIL!

:print_summary
echo.
echo ============================================================================
echo   Run All Summary
echo ============================================================================
echo Stage                   Status    Reason
echo ----------------------  --------  ------------------------------------------
for /L %%I in (1,1,!RES_COUNT!) do (
  set "C1=!RES_NAME_%%I!                        "
  set "C2=!RES_STAT_%%I!          "
  set "C3=!RES_NOTE_%%I!"
  echo !C1:~0,22!  !C2:~0,8!  !C3!
)
echo ============================================================================
if "!ALL_HAS_FAIL!"=="0" (
  echo Overall result: PASS ^(SKIPPED stages do not fail run^)
) else (
  echo Overall result: FAIL ^(one or more stages failed^)
)
exit /b 0

:fail_exit
echo.
echo [ERROR] Launcher exited with code !LAST_EXIT!.
call :maybe_pause
popd >nul 2>&1
exit /b !LAST_EXIT!
