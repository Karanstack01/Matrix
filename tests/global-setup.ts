import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export default function setup() {
  const rootDir = process.cwd();
  const testDbPath = path.join(rootDir, "prisma", "test.db").replace(/\\/g, "/");
  process.env.DATABASE_URL = `file:${testDbPath}`;

  if (fs.existsSync(testDbPath)) {
    fs.rmSync(testDbPath, { force: true });
  }

  execSync("npx prisma db push --schema=prisma/schema.prisma --skip-generate", {
    env: { ...process.env, DATABASE_URL: `file:${testDbPath}` },
    stdio: "pipe",
  });
}
