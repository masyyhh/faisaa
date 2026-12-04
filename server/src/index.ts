import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Server } from 'http';
import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import apiRoutes from './routes/api.js';
import { errorHandler } from './middleware/auth.js';
import { seedDatabase } from './prisma/seed.js';
import prisma, { initDatabasePragmas } from './prisma/client.js';
import { startScheduler, stopScheduler } from './services/scheduler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 5001;
const isProduction = process.env.NODE_ENV === 'production';

// Trust reverse proxy (Nginx, Cloudflare, Render, Railway, Fly.io, AWS ALB)
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Signed & standard Cookie Parser Middleware
app.use(cookieParser(process.env.COOKIE_SECRET || process.env.JWT_SECRET));

app.use(
  helmet({
    frameguard: { action: 'deny' },
    crossOriginResourcePolicy: false,
    hsts: {
      maxAge: 31536000,
      includeSubDomains: true,
      preload: true,
    },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: isProduction
          ? ["'self'", 'https://static.cloudflareinsights.com']
          : ["'self'", "'unsafe-inline'", 'https://static.cloudflareinsights.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: ["'self'", 'https://api.telegram.org', 'https://cloudflareinsights.com'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: isProduction ? [] : null,
      },
    },
  })
);

const defaultOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  'http://localhost:5001',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5001',
];

const configuredOrigins = (process.env.CLIENT_URL || process.env.FRONTEND_URL || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const allowedOrigins = Array.from(new Set([...defaultOrigins, ...configuredOrigins]));

app.use(
  cors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      // Allow requests with no origin (e.g. mobile apps, curl, server-to-server, or same-origin SPA)
      if (!origin) return callback(null, true);

      // In development mode, allow loopback localhost/127.0.0.1 or explicitly configured origins
      if (!isProduction) {
        if (allowedOrigins.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
          return callback(null, true);
        }
        return callback(new Error(`Blocked by CORS policy: origin ${origin} is not allowed.`));
      }

      // In production mode, strictly require allowed origin
      if (allowedOrigins.includes(origin)) return callback(null, true);
      return callback(new Error('Blocked by CORS policy'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Telegram-Bot-Api-Secret-Token'],
  })
);

app.use(express.json({ limit: '2mb' }));

// Strict rate limiter for authentication endpoints (prevent brute-force and credential stuffing)
const authBruteForceLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many authentication attempts from this IP. Please try again in 15 minutes.',
  },
});
app.use('/api/auth/login', authBruteForceLimiter);
app.use('/api/auth/register', authBruteForceLimiter);
app.use('/api/auth/forgot-password', authBruteForceLimiter);
app.use('/api/auth/reset-password', authBruteForceLimiter);
app.use('/api/auth/password', authBruteForceLimiter);
app.use('/api/auth/refresh', authBruteForceLimiter);
app.use('/api/auth/account', authBruteForceLimiter);

// Dedicated rate limiter for public Telegram Webhook to prevent flood denial-of-service
const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Too many webhook requests from this IP. Please throttle update deliveries.',
  },
});
app.use('/api/telegram/webhook', webhookLimiter);

// General API rate limiter
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api', apiLimiter);

// Mount REST API routes
app.use('/api', apiRoutes);

// Catch-all 404 for unknown /api/* endpoints
app.use('/api', (req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    message: `API endpoint not found: ${req.method} ${req.originalUrl}`,
  });
});

// Serve built React SPA from client/dist if available
const clientDistPath = path.resolve(__dirname, '../../client/dist');
const clientIndexHtml = path.join(clientDistPath, 'index.html');

if (fs.existsSync(clientIndexHtml)) {
  app.use(
    '/assets',
    express.static(path.join(clientDistPath, 'assets'), {
      maxAge: '1y',
      immutable: true,
    })
  );

  // Never fall through missing hashed asset requests to index.html
  app.use('/assets', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).type('text/plain').send('Asset not found');
  });

  app.use(
    express.static(clientDistPath, {
      index: false,
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        const base = path.basename(filePath);
        if (base === 'sw.js' || base === 'registerSW.js' || base === 'manifest.webmanifest' || base.startsWith('workbox-')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          res.setHeader('CDN-Cache-Control', 'no-store');
          res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
        }
      },
    })
  );

  app.get('{*splat}', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('CDN-Cache-Control', 'no-store');
    res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
    res.sendFile(clientIndexHtml);
  });
}

app.use(errorHandler);

let server: Server | undefined;

async function startServer() {
  try {
    const dbUrl = (process.env.DATABASE_URL || '').trim();
    if (isProduction && (!dbUrl || !dbUrl.startsWith('postgres'))) {
      console.error(
        '❌ FATAL: Production strictly requires PostgreSQL DATABASE_URL. Local SQLite (finora.db) is deprecated.'
      );
      process.exit(1);
    } else if (dbUrl.startsWith('file:') || dbUrl.startsWith('sqlite:')) {
      console.warn(
        '⚠️  DEPRECATION NOTICE: Local SQLite (finora.db) is deprecated. Production environments strictly require PostgreSQL with TDE/LUKS volume encryption.'
      );
    }

    // In production, strictly reject known placeholder or insecure development secrets
    if (isProduction) {
      const encKey = (process.env.ENCRYPTION_KEY || '').trim();
      const jwtSecret = (process.env.JWT_SECRET || '').trim();
      const insecureKeywords = ['development', 'faisaa_development', 'finora_super_secret', 'replace-with', 'changeme', 'secret123'];
      const isWeakKey = (k: string) => k.length < 32 || insecureKeywords.some((word) => k.toLowerCase().includes(word));

      if (isWeakKey(encKey)) {
        console.error(
          '❌ FATAL: Production strictly requires a cryptographically secure 256-bit ENCRYPTION_KEY (generate via: openssl rand -hex 32). Insecure placeholder key detected.'
        );
        process.exit(1);
      }

      if (isWeakKey(jwtSecret)) {
        console.error(
          '❌ FATAL: Production strictly requires a cryptographically secure 256-bit JWT_SECRET (generate via: openssl rand -hex 32). Insecure placeholder key detected.'
        );
        process.exit(1);
      }
    }

    await initDatabasePragmas();
    // In production, do not auto-seed demo account unless explicitly requested via SEED_DEMO=true
    const shouldSeed = isProduction
      ? process.env.SEED_DEMO === 'true'
      : process.env.SEED_DEMO !== 'false';

    if (shouldSeed) {
      await seedDatabase();
    }
  } catch (seedErr: unknown) {
    const msg = seedErr instanceof Error ? seedErr.message : String(seedErr);
    console.warn('Database initialization/seed warning:', msg);
  }

  server = app.listen(PORT, () => {
    console.log(
      `🚀 Faisaa Server (${isProduction ? 'PRODUCTION' : 'DEVELOPMENT'}) running at http://localhost:${PORT}`
    );
    startScheduler();
  });
}

async function gracefulShutdown(signal: string) {
  console.log(`\n🛑 Received ${signal}. Gracefully shutting down Faisaa server...`);
  try {
    stopScheduler();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await prisma.$disconnect();
    console.log('✅ Database disconnected & HTTP server closed.');
    process.exit(0);
  } catch (err) {
    console.error('Error during shutdown:', err);
    process.exit(1);
  }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

startServer();
