import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import zlib from 'zlib';
import { pipeline } from 'stream/promises';
import { fileURLToPath } from 'url';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { S3Client, PutObjectCommand, ListObjectsV2Command, DeleteObjectCommand } from '@aws-sdk/client-s3';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// Helper to parse .env file manually without external dependency
function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const content = fs.readFileSync(filePath, 'utf8');
  const env = {};
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    env[key] = val;
  }
  return env;
}

// Load env hierarchy: process.env > server/.env > root .env
const serverEnv = loadEnvFile(path.join(rootDir, 'server', '.env'));
const rootEnv = loadEnvFile(path.join(rootDir, '.env'));
const config = { ...rootEnv, ...serverEnv, ...process.env };

const DATABASE_URL = config.DATABASE_URL || '';
const R2_ACCOUNT_ID = config.R2_ACCOUNT_ID || '';
const R2_ACCESS_KEY_ID = config.R2_ACCESS_KEY_ID || '';
const R2_SECRET_ACCESS_KEY = config.R2_SECRET_ACCESS_KEY || '';
const R2_BUCKET_NAME = config.R2_BUCKET_NAME || 'faisaa-backups';
const TELEGRAM_BOT_TOKEN = config.TELEGRAM_BOT_TOKEN || '';
const TELEGRAM_ADMIN_CHAT_ID = config.TELEGRAM_ADMIN_CHAT_ID || config.TELEGRAM_CHAT_ID || '';

const parsedRetention = parseInt(config.BACKUP_RETENTION_DAYS || '30', 10);
const RETENTION_DAYS = Number.isFinite(parsedRetention) && parsedRetention >= 1 ? parsedRetention : 30;

function sanitizeError(msg) {
  return String(msg || 'Unknown error')
    .replace(/(postgres(?:ql)?:\/\/[^:\s]+:)[^@\s]+(@)/gi, '$1***$2')
    .replace(/(PGPASSWORD=)[^\s]+/gi, '$1***');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function sendTelegramMessage(htmlText) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_ADMIN_CHAT_ID) {
    console.log('ℹ️ Telegram notifications disabled (missing TELEGRAM_BOT_TOKEN or TELEGRAM_ADMIN_CHAT_ID)');
    return;
  }
  try {
    const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: TELEGRAM_ADMIN_CHAT_ID,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.error(`⚠️ Telegram notification failed: HTTP ${res.status} ${errBody}`);
    } else {
      console.log('📨 Telegram notification dispatched successfully');
    }
  } catch (err) {
    console.error('⚠️ Telegram dispatch error:', sanitizeError(err.message));
  }
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

async function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

async function dumpPostgres(dbUrl, dumpPath) {
  let parsed;
  try {
    parsed = new URL(dbUrl);
  } catch {
    throw new Error('Invalid PostgreSQL DATABASE_URL format');
  }

  const args = ['-f', dumpPath];
  if (parsed.hostname) args.push('-h', parsed.hostname);
  if (parsed.port) args.push('-p', parsed.port);
  if (parsed.username) args.push('-U', decodeURIComponent(parsed.username));

  const dbName = parsed.pathname.replace(/^\//, '');
  if (!dbName) {
    throw new Error('Database name missing from DATABASE_URL');
  }
  args.push('-d', dbName);

  const env = { ...process.env };
  if (parsed.password) {
    // Pass password via env so it never appears in process args (`ps aux`)
    env.PGPASSWORD = decodeURIComponent(parsed.password);
  }

  const sslMode = parsed.searchParams.get('sslmode');
  if (sslMode) {
    env.PGSSLMODE = sslMode;
  }

  await execFileAsync('pg_dump', args, { env });
}

async function runBackup() {
  const startTime = Date.now();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  let dumpPath = '';
  let gzPath = '';

  console.log(`🚀 Starting Faisaa Database Backup at ${new Date().toISOString()}...`);

  try {
    // 1. Validate R2 credentials
    if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) {
      throw new Error('Missing Cloudflare R2 credentials (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY)');
    }

    if (!DATABASE_URL) {
      throw new Error('DATABASE_URL is not set in environment or server/.env');
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'faisaa-backup-'));
    const isPostgres = DATABASE_URL.startsWith('postgres://') || DATABASE_URL.startsWith('postgresql://');
    const extension = isPostgres ? 'sql' : 'db';
    dumpPath = path.join(tmpDir, `faisaa_${timestamp}.${extension}`);
    gzPath = `${dumpPath}.gz`;
    const s3Key = `database/faisaa_${timestamp}.${extension}.gz`;

    // 2. Dump Database
    if (isPostgres) {
      console.log('📦 Executing pg_dump for PostgreSQL...');
      await dumpPostgres(DATABASE_URL, dumpPath);
    } else {
      console.log('📦 Backing up SQLite database...');
      const cleanDbPath = DATABASE_URL.replace(/^file:/, '').replace(/^\.\//, '');
      const fullDbPath = path.isAbsolute(cleanDbPath)
        ? cleanDbPath
        : path.resolve(rootDir, 'server', cleanDbPath);

      if (!fs.existsSync(fullDbPath)) {
        throw new Error(`SQLite database file not found at: ${fullDbPath}`);
      }

      // Use sqlite3 `.backup` if installed for WAL-safe online snapshot; fallback to copy
      try {
        await execFileAsync('sqlite3', [fullDbPath, `.backup '${dumpPath.replace(/'/g, "''")}'`]);
      } catch {
        fs.copyFileSync(fullDbPath, dumpPath);
      }
    }

    // 3. Compress using Gzip
    console.log('🗜️ Compressing backup file with Gzip...');
    const sourceStream = fs.createReadStream(dumpPath);
    const destinationStream = fs.createWriteStream(gzPath);
    const gzip = zlib.createGzip({ level: 9 });
    await pipeline(sourceStream, gzip, destinationStream);

    const fileStats = fs.statSync(gzPath);
    const fileSizeStr = formatBytes(fileStats.size);

    // Stream SHA-256 hash for integrity without loading entire file into memory
    const checksum = await computeFileSha256(gzPath);

    console.log(`📊 Compressed backup ready: ${fileSizeStr} (Checksum: ${checksum.slice(0, 8)}...)`);

    // 4. Upload to Cloudflare R2
    console.log(`☁️ Uploading to Cloudflare R2 (Bucket: ${R2_BUCKET_NAME}, Key: ${s3Key})...`);
    const r2Client = new S3Client({
      region: 'auto',
      endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: R2_ACCESS_KEY_ID,
        secretAccessKey: R2_SECRET_ACCESS_KEY,
      },
    });

    await r2Client.send(
      new PutObjectCommand({
        Bucket: R2_BUCKET_NAME,
        Key: s3Key,
        Body: fs.createReadStream(gzPath),
        ContentType: 'application/gzip',
        Metadata: {
          'checksum-sha256': checksum,
          'created-at': new Date().toISOString(),
          'db-type': isPostgres ? 'postgresql' : 'sqlite',
        },
      })
    );
    console.log('✅ Upload to Cloudflare R2 complete!');

    // 5. Prune Backups older than RETENTION_DAYS (with pagination)
    try {
      console.log(`🧹 Checking backup retention policy (${RETENTION_DAYS} days)...`);
      const cutoffDate = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
      let continuationToken;

      do {
        const listRes = await r2Client.send(
          new ListObjectsV2Command({
            Bucket: R2_BUCKET_NAME,
            Prefix: 'database/',
            ContinuationToken: continuationToken,
          })
        );

        if (listRes.Contents && listRes.Contents.length > 0) {
          for (const item of listRes.Contents) {
            if (item.LastModified && item.LastModified < cutoffDate) {
              console.log(`🗑️ Pruning expired backup: ${item.Key}`);
              await r2Client.send(
                new DeleteObjectCommand({
                  Bucket: R2_BUCKET_NAME,
                  Key: item.Key,
                })
              );
            }
          }
        }
        continuationToken = listRes.IsTruncated ? listRes.NextContinuationToken : undefined;
      } while (continuationToken);
    } catch (pruneErr) {
      console.warn('⚠️ Retention prune check warning:', sanitizeError(pruneErr.message));
    }

    const durationSec = ((Date.now() - startTime) / 1000).toFixed(1);

    // 6. Success Telegram Notification (HTML mode avoids Markdown entity failures)
    const successMsg = [
      `🚀 <b>Faisaa Database Backup Succeeded</b>`,
      ``,
      `• <b>Destination:</b> Cloudflare R2 (<code>${escapeHtml(R2_BUCKET_NAME)}</code>)`,
      `• <b>File:</b> <code>${escapeHtml(s3Key)}</code>`,
      `• <b>Size:</b> <code>${escapeHtml(fileSizeStr)}</code>`,
      `• <b>Duration:</b> <code>${durationSec}s</code>`,
      `• <b>Database:</b> <code>${isPostgres ? 'PostgreSQL' : 'SQLite'}</code>`,
      `• <b>Integrity:</b> <code>${checksum.slice(0, 16)}...</code>`,
      `• <b>Retention:</b> ${RETENTION_DAYS} days auto-prune`,
      `• <b>Host:</b> <code>faisaa.online</code>`,
      `• <b>Timestamp:</b> <code>${new Date().toISOString()}</code>`,
    ].join('\n');

    await sendTelegramMessage(successMsg);
    console.log(`🎉 Backup completed successfully in ${durationSec}s!`);
  } catch (err) {
    const durationSec = ((Date.now() - startTime) / 1000).toFixed(1);
    const safeError = sanitizeError(err?.message || String(err));
    console.error('❌ Backup Failed:', safeError);

    // Error Telegram Notification
    const errorMsg = [
      `❌ <b>Faisaa Database Backup FAILED</b>`,
      ``,
      `• <b>Host:</b> <code>faisaa.online</code>`,
      `• <b>Bucket:</b> <code>${escapeHtml(R2_BUCKET_NAME)}</code>`,
      `• <b>Duration:</b> <code>${durationSec}s</code>`,
      `• <b>Error:</b> <code>${escapeHtml(safeError)}</code>`,
      `• <b>Timestamp:</b> <code>${new Date().toISOString()}</code>`,
      ``,
      `⚠️ <b>Action required:</b> Please verify database status or Cloudflare R2 credentials on the Droplet.`,
    ].join('\n');

    await sendTelegramMessage(errorMsg);
    process.exit(1);
  } finally {
    // 7. Local cleanup of temporary directory
    const dirToClean = dumpPath ? path.dirname(dumpPath) : '';
    if (dirToClean && fs.existsSync(dirToClean)) {
      try {
        fs.rmSync(dirToClean, { recursive: true, force: true });
      } catch {}
    }
  }
}

runBackup();
