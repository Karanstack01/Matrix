import { getConfiguredCapabilitiesSummary, getEnv } from "../src/config/env";

function main() {
  const env = getEnv();
  const caps = getConfiguredCapabilitiesSummary();

  console.log("=== MATRIX Environment Audit ===");
  console.log(`NODE_ENV: ${env.NODE_ENV}`);
  console.log(`APP_URL: ${env.APP_URL}`);
  console.log(`DATABASE_URL: ${env.resolvedDatabaseUrl}`);
  console.log(`STORAGE_DIR: ${env.resolvedStorageDir}`);
  console.log(
    `SECRETS: ${env.ephemeralDevSecretsUsed ? "Dev fallback active (set ENCRYPTION_KEY & AUTH_SECRET before production)" : "Configured via environment"}`,
  );
  console.log("\nModel Providers Configured:");
  for (const [name, enabled] of Object.entries(caps.providers)) {
    console.log(`  - ${name}: ${enabled ? "CONFIGURED" : "BLANK / UNCONFIGURED"}`);
  }
  console.log("\nExternal Integrations Configured:");
  for (const [name, enabled] of Object.entries(caps.integrations)) {
    console.log(`  - ${name}: ${enabled ? "CONFIGURED" : "BLANK / UNCONFIGURED"}`);
  }
}

main();
