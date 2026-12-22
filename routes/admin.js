const express = require('express');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const { db, getShippingSettings } = require('../db/database');
const s3Service = require('../services/s3');
const cloudwatch = require('../services/cloudwatch');

const router = express.Router();

const ALLOWED_PRODUCT_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

const VALID_CATEGORIES = [
  'safety-signs',
  'fire-safety',
  'ppe',
  'road-safety',
  'industrial-workwear'
];
const VALID_ORDER_STATUSES = ['pending_verification', 'paid', 'shipped', 'delivered', 'cancelled'];
const ORDERS_PER_PAGE = 20;
const LOCAL_UPLOAD_DIR = path.join(__dirname, '..', 'public', 'images', 'uploads');

const uploadProductImgs = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_PRODUCT_MIME[file.mimetype]) {
      cb(null, true);
    } else {
      cb(new Error('Only JPG, JPEG, PNG, or WEBP images are allowed (max 5 MB).'));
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

async function storeProductImageFile(file, slug, idx) {
  const ext = ALLOWED_PRODUCT_MIME[file.mimetype];
  const filename = `${slug}-${Date.now()}-${idx}.${ext}`;
  const key = `products/${filename}`;

  if (s3Service.isConfigured()) {
    const uploaded = await s3Service.uploadBuffer(key, file.buffer, file.mimetype, { acl: 'public-read' });
    return { url: uploaded.url, key: uploaded.key };
  }

  fs.mkdirSync(LOCAL_UPLOAD_DIR, { recursive: true });
  fs.writeFileSync(path.join(LOCAL_UPLOAD_DIR, filename), file.buffer);
  return { url: `/images/uploads/${filename}`, key: null };
}

async function removeStoredImage(imageUrl, imageKey) {
  if (imageKey && s3Service.isConfigured()) {
    try {
      await s3Service.deleteObject(imageKey);
    } catch (err) {
      console.error('S3 delete error:', err.message);
    }
  } else if (imageUrl && imageUrl.startsWith('/images/uploads/')) {
    const localPath = path.join(__dirname, '..', 'public', imageUrl);
    if (fs.existsSync(localPath)) {
      fs.unlinkSync(localPath);
    }
  }
}

function buildSpecsFromBody(body) {
  const specs = {};
  const fields = ['dimensions', 'material', 'language', 'customizable', 'sizes', 'colors', 'specifications'];
  for (const f of fields) {
    const val = (body[`spec_${f}`] || '').trim();
    if (val) specs[f] = val;
  }
  return JSON.stringify(specs);
}

// Login
router.get('/login', (req, res) => {
  if (req.session.adminUser) return res.redirect('/');
  res.render('admin/login', { title: 'Admin Login - SafeKart' });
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
  req.session.destroy(() => res.redirect('/login'));
});

// Dashboard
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
  const recentLogs = db.prepare('SELECT * FROM admin_logs ORDER BY id DESC LIMIT 12').all();
  const shippingSettings = getShippingSettings();

  res.render('admin/dashboard', {
    title: 'Admin Dashboard - SafeKart',
    stats: { totalOrders, pendingVerifications, revenue, lowStockCount },
    lowStockProducts,
    recentLogs,
    shippingSettings
  });
});

// Update shipping settings
router.post('/settings/shipping', requireAdmin, (req, res) => {
  const flat = parseInt(req.body.shipping_flat_pkr, 10);
  const threshold = parseInt(req.body.free_shipping_threshold_pkr, 10);

  if (!Number.isInteger(flat) || flat < 0 || !Number.isInteger(threshold) || threshold < 0) {
    req.session.flash = { type: 'error', text: 'Invalid shipping values.' };
    return res.redirect('/');
  }

  const tx = db.transaction(() => {
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('shipping_flat_pkr', String(flat));
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      'free_shipping_threshold_pkr',
      String(threshold)
    );
    logAdminAction(req.session.adminUser.username, 'UPDATE_SHIPPING', `flat=${flat}, free>=${threshold}`);
  });
  tx();

  req.session.flash = { type: 'success', text: 'Shipping charges updated.' };
  res.redirect('/');
});

// Orders List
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
    title: 'Manage Orders - SafeKart',
    orders,
    selectedStatus: status,
    searchQuery: q,
    pagination: { page: safePage, totalPages, totalCount }
  });
});

// Order Detail
router.get('/orders/:orderCode', requireAdmin, async (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE order_code = ?').get(req.params.orderCode);
  if (!order) {
    return res.status(404).render('error', { title: 'Order Not Found', message: 'Order not found.', statusCode: 404 });
  }

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);
  const proofKey = order.payment_proof_key || order.payment_proof_url;
  let presignedProofUrl = null;
  let proofError = null;

  if (proofKey) {
    try {
      presignedProofUrl = await s3Service.getPresignedUrl(proofKey, 300);
    } catch (err) {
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

// Order Actions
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
      db.transaction(() => {
        db.prepare("UPDATE orders SET payment_status = 'verified', order_status = 'paid' WHERE id = ?").run(order.id);
        logAdminAction(adminUsername, 'MARK_PAID', order.order_code);
      })();
      await cloudwatch.publishMetric('PaymentsVerified', 1);
      req.session.flash = { type: 'success', text: `Order ${order.order_code} marked as Paid.` };
    } else if (action === 'reject_payment') {
      const reason = (req.body.rejection_reason || '').trim();
      if (!reason) {
        req.session.flash = { type: 'error', text: 'Rejection reason is required.' };
        return res.redirect(`/orders/${order.order_code}`);
      }
      db.transaction(() => {
        db.prepare(
          "UPDATE orders SET payment_status = 'rejected', order_status = 'pending_verification', rejection_reason = ? WHERE id = ?"
        ).run(reason, order.id);
        logAdminAction(adminUsername, 'REJECT_PAYMENT', `${order.order_code}: ${reason}`);
      })();
      req.session.flash = { type: 'info', text: `Payment rejected for ${order.order_code}.` };
    } else if (action === 'mark_shipped') {
      const tracking = (req.body.tracking_number || '').trim();
      if (!tracking) {
        req.session.flash = { type: 'error', text: 'Tracking number is required.' };
        return res.redirect(`/orders/${order.order_code}`);
      }
      db.transaction(() => {
        db.prepare("UPDATE orders SET order_status = 'shipped', tracking_number = ? WHERE id = ?").run(
          tracking,
          order.id
        );
        logAdminAction(adminUsername, 'MARK_SHIPPED', `${order.order_code} (${tracking})`);
      })();
      req.session.flash = { type: 'success', text: `Order ${order.order_code} marked as Shipped (${tracking}).` };
    } else if (action === 'mark_delivered') {
      db.transaction(() => {
        db.prepare("UPDATE orders SET order_status = 'delivered' WHERE id = ?").run(order.id);
        logAdminAction(adminUsername, 'MARK_DELIVERED', order.order_code);
      })();
      req.session.flash = { type: 'success', text: `Order ${order.order_code} marked as Delivered.` };
    } else if (action === 'cancel') {
      if (order.order_status === 'delivered') {
        req.session.flash = { type: 'error', text: 'Delivered orders cannot be cancelled.' };
        return res.redirect(`/orders/${order.order_code}`);
      }
      if (order.order_status !== 'cancelled') {
        db.transaction(() => {
          const items = db.prepare('SELECT product_id, quantity FROM order_items WHERE order_id = ?').all(order.id);
          for (const item of items) {
            db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(item.quantity, item.product_id);
          }
          db.prepare("UPDATE orders SET order_status = 'cancelled' WHERE id = ?").run(order.id);
          logAdminAction(adminUsername, 'CANCEL_ORDER', order.order_code);
        })();
        req.session.flash = { type: 'success', text: `Order ${order.order_code} cancelled and stock restored.` };
      }
    }
  } catch (err) {
    console.error('Order action error:', err);
    req.session.flash = { type: 'error', text: 'Failed to update order.' };
  }

  res.redirect(`/orders/${order.order_code}`);
});

// Products List
router.get('/products', requireAdmin, (req, res) => {
  const products = db.prepare('SELECT * FROM products ORDER BY id DESC').all();
  res.render('admin/products', {
    title: 'Manage Products - SafeKart',
    products,
    categories: VALID_CATEGORIES
  });
});

// Add Product (supports multiple images)
router.post('/products', requireAdmin, (req, res) => {
  uploadProductImgs.array('images', 8)(req, res, async (err) => {
    if (err) {
      req.session.flash = { type: 'error', text: err.message };
      return res.redirect('/products');
    }

    const name = (req.body.name || '').trim();
    const description = (req.body.description || '').trim();
    const price_pkr = parseInt(req.body.price_pkr, 10) || 0;
    const category = (req.body.category || 'safety-signs').trim().toLowerCase();
    const stock = parseInt(req.body.stock, 10) || 0;
    const is_featured = req.body.is_featured === '1' ? 1 : 0;
    const is_bestseller = req.body.is_bestseller === '1' ? 1 : 0;
    const specs_json = buildSpecsFromBody(req.body);

    if (!name || !description || price_pkr < 0 || stock < 0 || !VALID_CATEGORIES.includes(category)) {
      req.session.flash = { type: 'error', text: 'Please provide valid product details.' };
      return res.redirect('/products');
    }

    const baseSlug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'product';
    const slug = `${baseSlug}-${Date.now().toString().slice(-4)}`;

    const uploadedImages = [];
    if (req.files && req.files.length > 0) {
      try {
        for (let i = 0; i < req.files.length; i++) {
          const saved = await storeProductImageFile(req.files[i], slug, i);
          uploadedImages.push(saved);
        }
      } catch (uploadErr) {
        console.error('Product image upload failed:', uploadErr);
        req.session.flash = { type: 'error', text: 'Image upload failed. Product was not saved.' };
        return res.redirect('/products');
      }
    }

    const primaryUrl = uploadedImages[0]?.url || '/images/products/placeholder.svg';
    const primaryKey = uploadedImages[0]?.key || null;

    db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO products (name, slug, description, price_pkr, category, image_url, image_key, stock, is_active, is_featured, is_bestseller, specs_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
        )
        .run(name, slug, description, price_pkr, category, primaryUrl, primaryKey, stock, is_featured, is_bestseller, specs_json);

      const insertImg = db.prepare(
        'INSERT INTO product_images (product_id, image_url, image_key, is_primary, sort_order) VALUES (?, ?, ?, ?, ?)'
      );
      uploadedImages.forEach((img, idx) => {
        insertImg.run(info.lastInsertRowid, img.url, img.key, idx === 0 ? 1 : 0, idx);
      });

      logAdminAction(req.session.adminUser.username, 'ADD_PRODUCT', name);
    })();

    req.session.flash = { type: 'success', text: `Product "${name}" added.` };
    res.redirect('/products');
  });
});

// Product Edit Page (with gallery management & category specs)
router.get('/products/:id/edit', requireAdmin, (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) {
    req.session.flash = { type: 'error', text: 'Product not found.' };
    return res.redirect('/products');
  }

  const images = db
    .prepare('SELECT * FROM product_images WHERE product_id = ? ORDER BY is_primary DESC, sort_order ASC, id ASC')
    .all(product.id);

  let specs = {};
  try {
    specs = JSON.parse(product.specs_json || '{}');
  } catch (e) {
    specs = {};
  }

  res.render('admin/product-edit', {
    title: `Edit ${product.name} - Admin`,
    product,
    images,
    specs,
    categories: VALID_CATEGORIES
  });
});

// Save Product Edits + Add Gallery Images
router.post('/products/:id/edit', requireAdmin, (req, res) => {
  uploadProductImgs.array('images', 8)(req, res, async (err) => {
    if (err) {
      req.session.flash = { type: 'error', text: err.message };
      return res.redirect(`/products/${req.params.id}/edit`);
    }

    const id = parseInt(req.params.id, 10);
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) {
      req.session.flash = { type: 'error', text: 'Product not found.' };
      return res.redirect('/products');
    }

    const name = (req.body.name || existing.name).trim();
    const description = (req.body.description || existing.description).trim();
    const price_pkr = parseInt(req.body.price_pkr, 10);
    const stock = parseInt(req.body.stock, 10);
    const category = (req.body.category || existing.category).trim().toLowerCase();
    const is_featured = req.body.is_featured === '1' ? 1 : 0;
    const is_bestseller = req.body.is_bestseller === '1' ? 1 : 0;
    const specs_json = buildSpecsFromBody(req.body);

    if (!name || price_pkr < 0 || stock < 0 || !VALID_CATEGORIES.includes(category)) {
      req.session.flash = { type: 'error', text: 'Invalid product values.' };
      return res.redirect(`/products/${id}/edit`);
    }

    const newImages = [];
    if (req.files && req.files.length > 0) {
      try {
        for (let i = 0; i < req.files.length; i++) {
          const saved = await storeProductImageFile(req.files[i], existing.slug, i);
          newImages.push(saved);
        }
      } catch (uploadErr) {
        console.error('Product gallery upload failed:', uploadErr);
        req.session.flash = { type: 'error', text: 'Image upload failed. Changes not saved.' };
        return res.redirect(`/products/${id}/edit`);
      }
    }

    db.transaction(() => {
      db.prepare(
        `UPDATE products
         SET name = ?, description = ?, category = ?, price_pkr = ?, stock = ?, is_featured = ?, is_bestseller = ?, specs_json = ?
         WHERE id = ?`
      ).run(name, description, category, price_pkr, stock, is_featured, is_bestseller, specs_json, id);

      if (newImages.length > 0) {
        const hasPrimary = db
          .prepare('SELECT id FROM product_images WHERE product_id = ? AND is_primary = 1')
          .get(id);

        const insertImg = db.prepare(
          'INSERT INTO product_images (product_id, image_url, image_key, is_primary, sort_order) VALUES (?, ?, ?, ?, ?)'
        );
        newImages.forEach((img, idx) => {
          const makePrimary = !hasPrimary && idx === 0 ? 1 : 0;
          insertImg.run(id, img.url, img.key, makePrimary, idx);
          if (makePrimary) {
            db.prepare('UPDATE products SET image_url = ?, image_key = ? WHERE id = ?').run(img.url, img.key, id);
          }
        });
      }

      logAdminAction(req.session.adminUser.username, 'EDIT_PRODUCT', `${existing.slug} (ID ${id})`);
    })();

    req.session.flash = { type: 'success', text: `Product "${name}" updated.` };
    res.redirect(`/products/${id}/edit`);
  });
});

// Set Primary Image
router.post('/products/:id/images/:imageId/primary', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const imageId = parseInt(req.params.imageId, 10);

  const img = db.prepare('SELECT * FROM product_images WHERE id = ? AND product_id = ?').get(imageId, id);
  if (img) {
    db.transaction(() => {
      db.prepare('UPDATE product_images SET is_primary = 0 WHERE product_id = ?').run(id);
      db.prepare('UPDATE product_images SET is_primary = 1 WHERE id = ?').run(imageId);
      db.prepare('UPDATE products SET image_url = ?, image_key = ? WHERE id = ?').run(img.image_url, img.image_key, id);
      logAdminAction(req.session.adminUser.username, 'SET_PRIMARY_IMAGE', `Product ${id}, Image ${imageId}`);
    })();
    req.session.flash = { type: 'success', text: 'Primary product image updated.' };
  }
  res.redirect(`/products/${id}/edit`);
});

// Delete Gallery Image
router.post('/products/:id/images/:imageId/delete', requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const imageId = parseInt(req.params.imageId, 10);

  const img = db.prepare('SELECT * FROM product_images WHERE id = ? AND product_id = ?').get(imageId, id);
  if (img) {
    await removeStoredImage(img.image_url, img.image_key);
    db.transaction(() => {
      db.prepare('DELETE FROM product_images WHERE id = ?').run(imageId);
      if (img.is_primary) {
        const nextImg = db.prepare('SELECT * FROM product_images WHERE product_id = ? ORDER BY id ASC LIMIT 1').get(id);
        if (nextImg) {
          db.prepare('UPDATE product_images SET is_primary = 1 WHERE id = ?').run(nextImg.id);
          db.prepare('UPDATE products SET image_url = ?, image_key = ? WHERE id = ?').run(
            nextImg.image_url,
            nextImg.image_key,
            id
          );
        } else {
          db.prepare("UPDATE products SET image_url = '/images/products/placeholder.svg', image_key = NULL WHERE id = ?").run(id);
        }
      }
      logAdminAction(req.session.adminUser.username, 'DELETE_IMAGE', `Product ${id}, Image ${imageId}`);
    })();
    req.session.flash = { type: 'info', text: 'Image deleted.' };
  }
  res.redirect(`/products/${id}/edit`);
});

// Delete Product
router.post('/products/:id/delete', requireAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (product) {
    const imgs = db.prepare('SELECT image_url, image_key FROM product_images WHERE product_id = ?').all(id);
    for (const img of imgs) {
      await removeStoredImage(img.image_url, img.image_key);
    }
    db.transaction(() => {
      db.prepare('DELETE FROM products WHERE id = ?').run(id);
      logAdminAction(req.session.adminUser.username, 'DELETE_PRODUCT', product.name);
    })();
    req.session.flash = { type: 'info', text: `Product "${product.name}" deleted.` };
  }
  res.redirect('/products');
});

// Toggle Product Active Status
router.post('/products/:id/toggle', requireAdmin, (req, res) => {
  const id = parseInt(req.params.id, 10);
  const product = db.prepare('SELECT id, is_active, name FROM products WHERE id = ?').get(id);
  if (product) {
    const nextState = product.is_active ? 0 : 1;
    db.transaction(() => {
      db.prepare('UPDATE products SET is_active = ? WHERE id = ?').run(nextState, id);
      logAdminAction(
        req.session.adminUser.username,
        nextState ? 'ACTIVATE_PRODUCT' : 'DEACTIVATE_PRODUCT',
        product.name
      );
    })();
    req.session.flash = { type: 'info', text: `Product "${product.name}" ${nextState ? 'activated' : 'deactivated'}.` };
  }
  res.redirect('/products');
});

module.exports = router;
