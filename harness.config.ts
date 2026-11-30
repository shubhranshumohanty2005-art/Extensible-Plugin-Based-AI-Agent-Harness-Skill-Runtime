/**
 * Single typed configuration entry point for the entire monorepo.
 *
 * Precedence (lowest to highest):
 * 1. Zod defaults in `HarnessConfigSchema`
 * 2. Environment variables (`.env` / `process.env`)
 * 3. Optional JSON override files (`harness.config.json` -> `harness.config.local.json` / `.local.json`)
 * 4. Persisted SQLite `runtime_settings` updated via `PATCH /admin/settings`
 */
export {
  CONFIG_PRECEDENCE,
  ConfigValidationError,
  DEFAULT_PROVIDERS_REGISTRY,
  DEFAULT_SYSTEM_PROMPT,
  HarnessConfigSchema,
  RuntimeSettingsPatchSchema,
  applyRuntimeSettingsToConfig,
  loadConfigFromEnv as loadHarnessConfig,
  maskHarnessConfig,
  type LoadConfigOptions,
  type ProviderRegistryEntry,
  type ResolvedProviderEntry,
  type RuntimeSettingsPatch,
  type ServerRuntimeConfig as HarnessConfig,
  type ValidatedHarnessConfig,
} from './packages/server/src/config.js';
