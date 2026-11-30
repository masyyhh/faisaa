import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const schemaPath = path.join(rootDir, 'server', 'prisma', 'schema.prisma');

let target = (process.argv[2] || '').toLowerCase();

if (!target || target === 'auto') {
  let envContent = '';
  const serverEnvPath = path.join(rootDir, 'server', '.env');
  const rootEnvPath = path.join(rootDir, '.env');
  if (fs.existsSync(serverEnvPath)) {
    envContent = fs.readFileSync(serverEnvPath, 'utf8');
  } else if (fs.existsSync(rootEnvPath)) {
    envContent = fs.readFileSync(rootEnvPath, 'utf8');
  }

  const match = envContent.match(/DATABASE_URL=["']?(postgres|postgresql|file)/i);
  if (match) {
    target = match[1].toLowerCase().startsWith('file') ? 'sqlite' : 'postgres';
    console.log(`🔍 Auto-detected database type from .env: "${target}"`);
  } else {
    target = 'sqlite';
    console.log(`ℹ️ No DATABASE_URL found in .env; defaulting to "sqlite"`);
  }
} else if (!['postgres', 'postgresql', 'sqlite'].includes(target)) {
  console.error('Usage: node scripts/use-db.mjs [auto|postgres|sqlite]');
  process.exit(1);
}

const provider = target.startsWith('postgres') ? 'postgresql' : 'sqlite';
const schemaContent = fs.readFileSync(schemaPath, 'utf8');
const updatedContent = schemaContent.replace(
  /provider\s*=\s*"(sqlite|postgresql)"/,
  `provider = "${provider}"`
);

fs.writeFileSync(schemaPath, updatedContent, 'utf8');
console.log(`✅ Updated Prisma datasource provider to "${provider}" in server/prisma/schema.prisma`);

execSync('npm --prefix server run prisma:generate', {
  cwd: rootDir,
  stdio: 'inherit',
});
