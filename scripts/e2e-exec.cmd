@echo off
if "%HARNESS_PNPM_NPX%"=="1" (
  call npx --yes pnpm smoke:emulator
  if errorlevel 1 exit /b 1
  call npx --yes pnpm --filter @agent-harness/web test:e2e
  exit /b %ERRORLEVEL%
)
call "%HARNESS_PNPM%" smoke:emulator
if errorlevel 1 exit /b 1
call "%HARNESS_PNPM%" --filter @agent-harness/web test:e2e
exit /b %ERRORLEVEL%
