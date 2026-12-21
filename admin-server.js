require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');

const { db } = require('./db/database');
const s3Service = require('./services/s3');
const adminRoutes = require('./routes/admin');

const app = express();
const ADMIN_PORT = process.env.ADMIN_PORT || 3001;
const isProd = process.env.NODE_ENV === 'production';

// Behind Nginx reverse proxy
app.set('trust proxy', 1);

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Security headers (allow presigned/public S3 images)
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://*.amazonaws.com'],
        scriptSrc: ["'self'"],
        upgradeInsecureRequests: null
      }
    }
  })
);

app.use(cookieParser());
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Session expires after 8 hours of inactivity (rolling: true)
app.use(
  session({
    name: 'safekart.admin.sid',
    secret: process.env.ADMIN_SESSION_SECRET || process.env.SESSION_SECRET || 'dev-admin-secret-change-in-prod',
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.COOKIE_SECURE === 'true',
      maxAge: 1000 * 60 * 60 * 8 // 8 hours
    }
  })
);

// Initialize locals, flash, and CSRF token
app.use((req, res, next) => {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  }

  res.locals.csrfToken = req.session.csrfToken;
  res.locals.storeName = process.env.STORE_NAME || 'Safekart';
  res.locals.cartCount = 0;
  res.locals.adminUser = req.session.adminUser || null;
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;

  next();
});

// CSRF protection for all POST requests
app.use((req, res, next) => {
  if (req.method === 'POST') {
    const token = req.body._csrf || req.query._csrf || req.headers['x-csrf-token'];
    if (!token || token !== req.session.csrfToken) {
      return res.status(403).render('error', {
        title: 'Invalid Request',
        message: 'Security token mismatch. Please refresh the page and try again.',
        statusCode: 403
      });
    }
  }
  next();
});

// Rate limit on login
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many login attempts. Please try again in 15 minutes.'
});

app.use('/login', loginLimiter);

// Health check endpoint
app.get('/health', async (req, res) => {
  let dbOk = false;
  try {
    db.prepare('SELECT 1').get();
    dbOk = true;
  } catch (e) {
    dbOk = false;
  }

  const s3Status = await s3Service.checkReachability();

  res.status(dbOk ? 200 : 500).json({
    service: 'admin',
    status: dbOk ? 'ok' : 'degraded',
    uptime: Math.floor(process.uptime()),
    database: dbOk ? 'connected' : 'error',
    s3: s3Status,
    timestamp: new Date().toISOString()
  });
});

// Admin routes mounted at root on port 3001
app.use('/', adminRoutes);

// 404 handler
app.use((req, res) => {
  res.status(404).render('error', {
    title: 'Page Not Found',
    message: 'The admin page you are looking for does not exist.',
    statusCode: 404
  });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled admin error:', err);
  const statusCode = err.status || 500;
  res.status(statusCode).render('error', {
    title: 'Server Error',
    message: isProd ? 'Something went wrong. Please try again later.' : err.message,
    statusCode
  });
});

app.listen(ADMIN_PORT, () => {
  console.log(`Safekart admin dashboard running on http://localhost:${ADMIN_PORT}`);
});
