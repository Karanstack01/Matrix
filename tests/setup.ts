import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const testDbPath = path.join(rootDir, "prisma", "test.db").replace(/\\/g, "/");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = `file:${testDbPath}`;
process.env.AUTH_SECRET = "test-only-auth-secret-32-chars-minimum";
process.env.ENCRYPTION_KEY = "test-only-encryption-key-32-chars-min";
process.env.MATRIX_ALLOW_MOCK_PROVIDER = "true";
process.env.LOCAL_STORAGE_DIR = path.join(rootDir, "storage", "test-uploads");

// Ensure storage dir exists
fs.mkdirSync(process.env.LOCAL_STORAGE_DIR, { recursive: true });
