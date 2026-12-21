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

const shopRoutes = require('./routes/shop');
const cartRoutes = require('./routes/cart');
const orderRoutes = require('./routes/orders');

const app = express();
const PORT = process.env.PORT || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Behind Nginx reverse proxy
app.set('trust proxy', 1);

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Security headers (allow S3 product images and plain HTTP when upgradeInsecureRequests is off)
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

// Session configuration
app.use(
  session({
    name: 'safekart.sid',
    secret: process.env.SESSION_SECRET || 'dev-fallback-secret-change-in-prod',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.COOKIE_SECURE === 'true',
      maxAge: 1000 * 60 * 60 * 24 * 7 // 7 days
    }
  })
);

// Initialize session locals, cart, flash, and CSRF token
app.use((req, res, next) => {
  if (!req.session.cart) {
    req.session.cart = [];
  }
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  }

  res.locals.csrfToken = req.session.csrfToken;
  res.locals.storeName = process.env.STORE_NAME || 'Safekart';
  res.locals.cartCount = req.session.cart.reduce((sum, item) => sum + item.quantity, 0);
  res.locals.adminUser = null;
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;

  next();
});

// CSRF protection for all state-changing POST requests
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

// Rate limiters
const checkoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many checkout attempts. Please try again later.'
});

const payLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many payment upload attempts. Please try again later.'
});

app.use('/checkout', checkoutLimiter);
app.use('/pay', payLimiter);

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
    service: 'storefront',
    status: dbOk ? 'ok' : 'degraded',
    uptime: Math.floor(process.uptime()),
    database: dbOk ? 'connected' : 'error',
    s3: s3Status,
    timestamp: new Date().toISOString()
  });
});

// Storefront Routes (admin is intentionally NOT mounted on storefront port 3000)
app.use('/', shopRoutes);
app.use('/cart', cartRoutes);
app.use('/', orderRoutes);

// 404 handler
app.use((req, res) => {
  res.status(404).render('error', {
    title: 'Page Not Found',
    message: 'The page you are looking for does not exist.',
    statusCode: 404
  });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled storefront error:', err);
  const statusCode = err.status || 500;
  res.status(statusCode).render('error', {
    title: 'Server Error',
    message: isProd ? 'Something went wrong. Please try again later.' : err.message,
    statusCode
  });
});

app.listen(PORT, () => {
  console.log(`Safekart storefront running on http://localhost:${PORT}`);
});
