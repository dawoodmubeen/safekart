const express = require('express');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const { db } = require('../db/database');
const s3Service = require('../services/s3');
const cloudwatch = require('../services/cloudwatch');

const router = express.Router();

const ALLOWED_PRODUCT_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

const VALID_CATEGORIES = ['safety-equipment', 'hand-tools', 'power-tools'];
const VALID_ORDER_STATUSES = ['pending_verification', 'paid', 'shipped', 'delivered', 'cancelled'];
const ORDERS_PER_PAGE = 20;

const uploadProductImg = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_PRODUCT_MIME[file.mimetype]) {
      cb(null, true);
    } else {
      cb(new Error('Only JPG, PNG, or WEBP images are allowed (max 5 MB).'));
    }
  }
});

function requireAdmin(req, res, next) {
  if (!req.session.adminUser) {
    return res.redirect('/login');
  }
  next();
}

function logAdminAction(username, action, target) {
  db.prepare('INSERT INTO admin_logs (admin_username, action, target) VALUES (?, ?, ?)').run(
    username,
    action,
    target
  );
}

// Login
router.get('/login', (req, res) => {
  if (req.session.adminUser) {
    return res.redirect('/');
  }
  res.render('admin/login', {
    title: `Admin Login - ${res.locals.storeName}`
  });
});

router.post('/login', (req, res) => {
  const username = (req.body.username || '').trim();
  const password = req.body.password || '';

  const admin = db.prepare('SELECT * FROM admin_users WHERE username = ?').get(username);
  if (!admin || !bcrypt.compareSync(password, admin.password_hash)) {
    req.session.flash = { type: 'error', text: 'Invalid username or password.' };
    return res.redirect('/login');
  }

  req.session.adminUser = { id: admin.id, username: admin.username };
  logAdminAction(admin.username, 'LOGIN', 'admin_panel');
  res.redirect('/');
});

router.post('/logout', requireAdmin, (req, res) => {
  const username = req.session.adminUser.username;
  logAdminAction(username, 'LOGOUT', 'admin_panel');
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

// Dashboard (live SQL stats)
router.get('/', requireAdmin, (req, res) => {
  const totalOrders = db.prepare('SELECT COUNT(*) AS count FROM orders').get().count;
  const pendingVerifications = db
    .prepare("SELECT COUNT(*) AS count FROM orders WHERE order_status = 'pending_verification'")
    .get().count;
  const revenue = db
    .prepare("SELECT COALESCE(SUM(total_pkr), 0) AS total FROM orders WHERE payment_status = 'verified'")
    .get().total;
  const lowStockCount = db
    .prepare('SELECT COUNT(*) AS count FROM products WHERE stock < 5 AND is_active = 1')
    .get().count;
  const lowStockProducts = db
    .prepare('SELECT * FROM products WHERE stock < 5 AND is_active = 1 ORDER BY stock ASC, id ASC')
    .all();
  const recentLogs = db
    .prepare('SELECT * FROM admin_logs ORDER BY id DESC LIMIT 12')
    .all();

  res.render('admin/dashboard', {
    title: `Admin Dashboard - ${res.locals.storeName}`,
    stats: { totalOrders, pendingVerifications, revenue, lowStockCount },
    lowStockProducts,
    recentLogs
  });
});

// Orders List (filter by status, search by order code or phone, paginate 20/page)
router.get('/orders', requireAdmin, (req, res) => {
  const status = (req.query.status || '').trim();
  const q = (req.query.q || '').trim();
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);

  const where = [];
  const params = [];

  if (status && VALID_ORDER_STATUSES.includes(status)) {
    where.push('order_status = ?');
    params.push(status);
  }

  if (q) {
    where.push('(order_code LIKE ? OR customer_phone LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const totalCount = db.prepare(`SELECT COUNT(*) AS count FROM orders ${whereSql}`).get(...params).count;
  const totalPages = Math.max(1, Math.ceil(totalCount / ORDERS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * ORDERS_PER_PAGE;

  const orders = db
    .prepare(`SELECT * FROM orders ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...params, ORDERS_PER_PAGE, offset);

  res.render('admin/orders', {
    title: `Manage Orders - ${res.locals.storeName}`,
    orders,
    selectedStatus: status,
    searchQuery: q,
    pagination: {
      page: safePage,
      totalPages,
      totalCount
    }
  });
});

// Order Detail (with 5-minute presigned S3 URL for payment proof)
router.get('/orders/:orderCode', requireAdmin, async (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE order_code = ?').get(req.params.orderCode);
  if (!order) {
    return res.status(404).render('error', {
      title: 'Order Not Found',
      message: 'Order not found.',
      statusCode: 404
    });
  }

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  const proofKey = order.payment_proof_key || order.payment_proof_url;
  let presignedProofUrl = null;
  let proofError = null;

  if (proofKey) {
    try {
      presignedProofUrl = await s3Service.getPresignedUrl(proofKey, 300);
    } catch (err) {
      console.error('Presigned URL generation failed:', err.message);
      proofError = 'Unable to generate presigned URL from S3.';
    }
  }

  res.render('admin/order-detail', {
    title: `Order ${order.order_code} - Admin`,
    order,
    items,
    proofKey,
    presignedProofUrl,
    proofError
  });
});

// Proxy fallback for payment proof image
router.get('/orders/:orderCode/proof', requireAdmin, async (req, res) => {
  const order = db
    .prepare('SELECT payment_proof_key, payment_proof_url FROM orders WHERE order_code = ?')
    .get(req.params.orderCode);
  const key = order ? order.payment_proof_key || order.payment_proof_url : null;
  if (!key) {
    return res.status(404).send('No payment proof uploaded.');
  }

  try {
    const s3Response = await s3Service.getObjectStream(key);
    res.setHeader('Content-Type', s3Response.ContentType || 'image/jpeg');
    s3Response.Body.pipe(res);
  } catch (err) {
    console.error('Failed to load S3 proof:', err.message);
    res.status(502).send('Unable to load payment proof from S3.');
  }
});

// Order Actions (each runs in a DB transaction and logs to admin_logs)
router.post('/orders/:orderCode/action', requireAdmin, async (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE order_code = ?').get(req.params.orderCode);
  if (!order) {
    req.session.flash = { type: 'error', text: 'Order not found.' };
    return res.redirect('/orders');
  }

  const action = (req.body.action || '').trim();
  const adminUsername = req.session.adminUser.username;

  try {
    if (action === 'mark_paid') {
      const tx = db.transaction(() => {
        db.prepare("UPDATE orders SET payment_status = 'verified', order_status = 'paid' WHERE id = ?").run(order.id);
        logAdminAction(adminUsername, 'MARK_PAID', order.order_code);
      });
      tx();
      await cloudwatch.publishMetric('PaymentsVerified', 1);
      req.session.flash = { type: 'success', text: `Order ${order.order_code} marked as Paid.` };
    } else if (action === 'reject_payment') {
      const reason = (req.body.rejection_reason || '').trim();
      if (!reason) {
        req.session.flash = { type: 'error', text: 'Rejection reason is required.' };
        return res.redirect(`/orders/${order.order_code}`);
      }
      const tx = db.transaction(() => {
        db.prepare(
          "UPDATE orders SET payment_status = 'rejected', order_status = 'pending_verification', rejection_reason = ? WHERE id = ?"
        ).run(reason, order.id);
        logAdminAction(adminUsername, 'REJECT_PAYMENT', `${order.order_code}: ${reason}`);
      });
      tx();
      req.session.flash = { type: 'info', text: `Payment rejected for ${order.order_code}. Customer can re-upload proof.` };
    } else if (action === 'mark_shipped') {
      const tracking = (req.body.tracking_number || '').trim();
      if (!tracking) {
        req.session.flash = { type: 'error', text: 'Tracking number is required to mark an order as shipped.' };
        return res.redirect(`/orders/${order.order_code}`);
      }
      const tx = db.transaction(() => {
        db.prepare("UPDATE orders SET order_status = 'shipped', tracking_number = ? WHERE id = ?").run(
          tracking,
          order.id
        );
        logAdminAction(adminUsername, 'MARK_SHIPPED', `${order.order_code} (${tracking})`);
      });
      tx();
      req.session.flash = { type: 'success', text: `Order ${order.order_code} marked as Shipped (${tracking}).` };
    } else if (action === 'mark_delivered') {
      const tx = db.transaction(() => {
        db.prepare("UPDATE orders SET order_status = 'delivered' WHERE id = ?").run(order.id);
        logAdminAction(adminUsername, 'MARK_DELIVERED', order.order_code);
      });
      tx();
      req.session.flash = { type: 'success', text: `Order ${order.order_code} marked as Delivered.` };
    } else if (action === 'cancel') {
      if (order.order_status === 'delivered') {
        req.session.flash = { type: 'error', text: 'Delivered orders cannot be cancelled.' };
        return res.redirect(`/orders/${order.order_code}`);
      }
      if (order.order_status === 'cancelled') {
        req.session.flash = { type: 'info', text: 'Order is already cancelled.' };
        return res.redirect(`/orders/${order.order_code}`);
      }
      const tx = db.transaction(() => {
        const items = db.prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?').all(order.id);
        for (const item of items) {
          db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(item.quantity, item.product_id);
        }
        db.prepare("UPDATE orders SET order_status = 'cancelled' WHERE id = ?").run(order.id);
        logAdminAction(adminUsername, 'CANCEL_ORDER', order.order_code);
      });
      tx();
      req.session.flash = { type: 'success', text: `Order ${order.order_code} cancelled and stock restored.` };
    } else {
      req.session.flash = { type: 'error', text: 'Unknown action.' };
    }
  } catch (err) {
    console.error('Order action error:', err);
    req.session.flash = { type: 'error', text: 'Failed to update order. Please try again.' };
  }

  res.redirect(`/orders/${order.order_code}`);
});

// Products List
router.get('/products', requireAdmin, (req, res) => {
  const products = db.prepare('SELECT * FROM products ORDER BY id DESC').all();
  res.render('admin/products', {
    title: `Manage Products - ${res.locals.storeName}`,
    products,
    categories: VALID_CATEGORIES
  });
});

// Add Product (uploads image to S3 first; aborts row insert if S3 fails)
router.post('/products', requireAdmin, (req, res) => {
  uploadProductImg.single('image')(req, res, async (err) => {
    if (err) {
      req.session.flash = { type: 'error', text: err.message };
      return res.redirect('/products');
    }

    const name = (req.body.name || '').trim();
    const description = (req.body.description || '').trim();
    const price_pkr = parseInt(req.body.price_pkr, 10);
    const category = (req.body.category || 'safety-equipment').trim().toLowerCase();
    const stock = parseInt(req.body.stock, 10);

    if (
      !name ||
      !description ||
      !Number.isInteger(price_pkr) ||
      price_pkr < 0 ||
      !Number.isInteger(stock) ||
      stock < 0 ||
      !VALID_CATEGORIES.includes(category)
    ) {
      req.session.flash = { type: 'error', text: 'Please provide valid product details.' };
      return res.redirect('/products');
    }

    const baseSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'product';
    const slug = `${baseSlug}-${Date.now().toString().slice(-4)}`;
    let imageUrl = '/images/products/placeholder.svg';
    let imageKey = null;

    if (req.file) {
      const ext = ALLOWED_PRODUCT_MIME[req.file.mimetype];
      const key = `products/${slug}-${Date.now()}.${ext}`;
      try {
        const uploaded = await s3Service.uploadBuffer(key, req.file.buffer, req.file.mimetype, {
          acl: 'public-read'
        });
        imageUrl = uploaded.url;
        imageKey = uploaded.key;
      } catch (s3Err) {
        console.error('Product S3 upload failed:', s3Err);
        req.session.flash = {
          type: 'error',
          text: 'Image upload to S3 failed. Product was not saved to avoid a broken image.'
        };
        return res.redirect('/products');
      }
    }

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO products (name, slug, description, price_pkr, category, image_url, image_key, stock, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(name, slug, description, price_pkr, category, imageUrl, imageKey, stock);
      logAdminAction(req.session.adminUser.username, 'ADD_PRODUCT', name);
    });
    tx();

    req.session.flash = { type: 'success', text: `Product "${name}" added successfully.` };
    res.redirect('/products');
  });
});

// Edit Product (with optional image replacement + old S3 object deletion)
router.post('/products/:id/edit', requireAdmin, (req, res) => {
  uploadProductImg.single('image')(req, res, async (err) => {
    if (err) {
      req.session.flash = { type: 'error', text: err.message };
      return res.redirect('/products');
    }

    const id = parseInt(req.params.id, 10);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) {
      req.session.flash = { type: 'error', text: 'Product not found.' };
      return res.redirect('/products');
    }

    const name = (req.body.name || existing.name).trim();
    const price_pkr = parseInt(req.body.price_pkr, 10);
    const stock = parseInt(req.body.stock, 10);
    const category = (req.body.category || existing.category).trim().toLowerCase();

    if (
      !name ||
      !Number.isInteger(price_pkr) ||
      price_pkr < 0 ||
      !Number.isInteger(stock) ||
      stock < 0 ||
      !VALID_CATEGORIES.includes(category)
    ) {
      req.session.flash = { type: 'error', text: 'Invalid product update values.' };
      return res.redirect('/products');
    }

    let imageUrl = existing.image_url;
    let imageKey = existing.image_key;
    let oldKeyToDelete = null;

    if (req.file) {
      const ext = ALLOWED_PRODUCT_MIME[req.file.mimetype];
      const newKey = `products/${existing.slug}-${Date.now()}.${ext}`;
      try {
        const uploaded = await s3Service.uploadBuffer(newKey, req.file.buffer, req.file.mimetype, {
          acl: 'public-read'
        });
        oldKeyToDelete = existing.image_key;
        imageUrl = uploaded.url;
        imageKey = uploaded.key;
      } catch (s3Err) {
        console.error('Product image replacement failed:', s3Err);
        req.session.flash = {
          type: 'error',
          text: 'Failed to upload new image to S3. Existing product was not modified.'
        };
        return res.redirect('/products');
      }
    }

    const tx = db.transaction(() => {
      db.prepare(
        'UPDATE products SET name = ?, category = ?, price_pkr = ?, stock = ?, image_url = ?, image_key = ? WHERE id = ?'
      ).run(name, category, price_pkr, stock, imageUrl, imageKey, id);
      logAdminAction(req.session.adminUser.username, 'EDIT_PRODUCT', `${existing.slug} (ID ${id})`);
    });
    tx();

    if (oldKeyToDelete && oldKeyToDelete !== imageKey) {
      try {
        await s3Service.deleteObject(oldKeyToDelete);
      } catch (delErr) {
        console.error('Failed to delete old product S3 object:', delErr.message);
      }
    }

    req.session.flash = { type: 'success', text: `Product "${name}" updated.` };
    res.redirect('/products');
  });
});

// Toggle Product Active Status
router.post('/products/:id/toggle', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const product = db.prepare('SELECT id, is_active, name FROM products WHERE id = ?').get(id);
  if (product) {
    const nextState = product.is_active ? 0 : 1;
    const tx = db.transaction(() => {
      db.prepare('UPDATE products SET is_active = ? WHERE id = ?').run(nextState, id);
      logAdminAction(
        req.session.adminUser.username,
        nextState ? 'ACTIVATE_PRODUCT' : 'DEACTIVATE_PRODUCT',
        product.name
      );
    });
    tx();
    req.session.flash = {
      type: 'info',
      text: `Product "${product.name}" ${nextState ? 'activated' : 'deactivated'}.`
    };
  }
  res.redirect('/products');
});

module.exports = router;
