const express = require('express');
const multer = require('multer');
const { db, getShippingSettings } = require('../db/database');
const s3Service = require('../services/s3');
const cloudwatch = require('../services/cloudwatch');
const { calculateCartTotals } = require('./cart');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png'];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only JPG and PNG images are allowed.'));
    }
  }
});

function isValidPakistaniPhone(phone) {
  const cleaned = phone.replace(/[\s-]/g, '');
  return /^(\+92|0)?3\d{9}$/.test(cleaned);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function generateOrderCode() {
  const num = Math.floor(10000 + Math.random() * 90000);
  return `SS-${num}`;
}

function canUploadProof(order) {
  return order.payment_method === 'manual' && order.order_status === 'pending_verification' && order.payment_status !== 'verified';
}

// Checkout page
router.get('/checkout', (req, res) => {
  const cart = req.session.cart || [];
  if (cart.length === 0) {
    req.session.flash = { type: 'info', text: 'Your cart is empty. Add products before checking out.' };
    return res.redirect('/cart');
  }
  const totals = calculateCartTotals(cart);
  res.render('checkout', {
    title: 'Checkout - SafeKart',
    cart,
    totals,
    formData: {}
  });
});

// Process checkout (supports Cash on Delivery & Manual Bank/Wallet Transfer)
router.post('/checkout', async (req, res) => {
  const cart = req.session.cart || [];
  if (cart.length === 0) {
    req.session.flash = { type: 'error', text: 'Your cart is empty.' };
    return res.redirect('/cart');
  }

  const customer_name = (req.body.customer_name || '').trim();
  const customer_phone = (req.body.customer_phone || '').trim();
  const customer_email = (req.body.customer_email || '').trim();
  const address = (req.body.address || '').trim();
  const city = (req.body.city || '').trim();
  const payment_method = req.body.payment_method === 'manual' ? 'manual' : 'cod';

  const errors = [];
  if (customer_name.length < 2) errors.push('Please enter your full name.');
  if (!isValidPakistaniPhone(customer_phone)) {
    errors.push('Please enter a valid Pakistani mobile number (e.g. 03001234567).');
  }
  if (!isValidEmail(customer_email)) errors.push('Please enter a valid email address.');
  if (address.length < 5) errors.push('Please enter a complete delivery address.');
  if (city.length < 2) errors.push('Please enter your city.');

  if (errors.length > 0) {
    const totals = calculateCartTotals(cart);
    return res.status(400).render('checkout', {
      title: 'Checkout - SafeKart',
      cart,
      totals,
      formData: { customer_name, customer_phone, customer_email, address, city, payment_method },
      errors
    });
  }

  try {
    const { shippingFlatPkr, freeShippingThresholdPkr } = getShippingSettings();

    const createOrderTx = db.transaction(() => {
      let subtotal = 0;
      const verifiedItems = [];

      for (const item of cart) {
        const product = db
          .prepare('SELECT id, name, price_pkr, stock, is_active FROM products WHERE id = ?')
          .get(item.product_id);

        if (!product || !product.is_active) {
          throw new Error(`Product "${item.name}" is no longer available.`);
        }
        if (product.stock < item.quantity) {
          throw new Error(`Insufficient stock for "${product.name}". Only ${product.stock} left.`);
        }

        subtotal += product.price_pkr * item.quantity;
        verifiedItems.push({
          product_id: product.id,
          product_name: product.name,
          unit_price_pkr: product.price_pkr,
          quantity: item.quantity
        });

        db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?').run(item.quantity, product.id);
      }

      const shipping = subtotal >= freeShippingThresholdPkr ? 0 : shippingFlatPkr;
      const total = subtotal + shipping;

      let orderCode = generateOrderCode();
      while (db.prepare('SELECT id FROM orders WHERE order_code = ?').get(orderCode)) {
        orderCode = generateOrderCode();
      }

      const orderInfo = db
        .prepare(
          `INSERT INTO orders (
            order_code, customer_name, customer_phone, customer_email, address, city,
            subtotal_pkr, shipping_pkr, total_pkr, payment_method, payment_status, order_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending_verification')`
        )
        .run(
          orderCode,
          customer_name,
          customer_phone,
          customer_email,
          address,
          city,
          subtotal,
          shipping,
          total,
          payment_method
        );

      const insertItem = db.prepare(
        `INSERT INTO order_items (order_id, product_id, product_name, unit_price_pkr, quantity)
         VALUES (?, ?, ?, ?, ?)`
      );
      for (const vi of verifiedItems) {
        insertItem.run(orderInfo.lastInsertRowid, vi.product_id, vi.product_name, vi.unit_price_pkr, vi.quantity);
      }

      return orderCode;
    });

    const orderCode = createOrderTx();
    req.session.cart = [];
    await cloudwatch.publishMetric('OrdersPlaced', 1);

    if (payment_method === 'cod') {
      return res.redirect(`/order/${orderCode}`);
    }
    res.redirect(`/pay/${orderCode}`);
  } catch (err) {
    const totals = calculateCartTotals(cart);
    res.status(400).render('checkout', {
      title: 'Checkout - SafeKart',
      cart,
      totals,
      formData: { customer_name, customer_phone, customer_email, address, city, payment_method },
      errors: [err.message]
    });
  }
});

// Payment instructions page
router.get('/pay/:orderCode', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE order_code = ?').get(req.params.orderCode);
  if (!order) {
    return res.status(404).render('error', {
      title: 'Order Not Found',
      message: 'We could not find an order with that code.',
      statusCode: 404
    });
  }

  res.render('pay', {
    title: `Pay for Order ${order.order_code} - SafeKart`,
    order,
    canUpload: canUploadProof(order),
    paymentDetails: {
      jazzcash: process.env.JAZZCASH_NUMBER || '0300-0000000',
      easypaisa: process.env.EASYPAISA_NUMBER || '0345-0000000',
      bank: process.env.BANK_ACCOUNT_DETAILS || 'Meezan Bank | Account: 01234567890123 | Title: SafeKart'
    }
  });
});

// Upload payment proof
router.post('/pay/:orderCode', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE order_code = ?').get(req.params.orderCode);
  if (!order) {
    return res.status(404).render('error', {
      title: 'Order Not Found',
      message: 'Order not found.',
      statusCode: 404
    });
  }

  if (!canUploadProof(order)) {
    req.session.flash = {
      type: 'error',
      text: 'Payment proof cannot be uploaded for this order.'
    };
    return res.redirect(`/order/${order.order_code}`);
  }

  upload.single('payment_proof')(req, res, async (err) => {
    if (err) {
      req.session.flash = { type: 'error', text: err.message };
      return res.redirect(`/pay/${order.order_code}`);
    }

    const transactionId = (req.body.transaction_id || '').trim();
    if (!transactionId) {
      req.session.flash = { type: 'error', text: 'Please enter your transaction ID.' };
      return res.redirect(`/pay/${order.order_code}`);
    }

    if (!req.file) {
      req.session.flash = { type: 'error', text: 'Please upload a payment screenshot (JPG or PNG).' };
      return res.redirect(`/pay/${order.order_code}`);
    }

    const ext = req.file.mimetype === 'image/png' ? 'png' : 'jpg';
    const s3Key = `payments/${order.order_code}-${Date.now()}.${ext}`;

    try {
      await s3Service.uploadBuffer(s3Key, req.file.buffer, req.file.mimetype);

      const updateTx = db.transaction(() => {
        const fresh = db.prepare('SELECT payment_method, order_status, payment_status FROM orders WHERE id = ?').get(order.id);
        if (!fresh || !canUploadProof(fresh)) {
          throw new Error('Order is no longer eligible for payment proof upload.');
        }

        db.prepare(
          `UPDATE orders
           SET transaction_id = ?,
               payment_proof_key = ?,
               payment_proof_url = ?,
               payment_status = 'pending',
               order_status = 'pending_verification',
               rejection_reason = NULL
           WHERE id = ?`
        ).run(transactionId, s3Key, s3Key, order.id);
      });

      updateTx();
      req.session.flash = { type: 'success', text: 'Payment proof submitted and is now under verification.' };
      res.redirect(`/order/${order.order_code}`);
    } catch (s3Err) {
      console.error('Payment proof upload error:', s3Err);
      req.session.flash = {
        type: 'error',
        text: 'Could not upload payment proof right now. Please try again or contact support.'
      };
      res.redirect(`/pay/${order.order_code}`);
    }
  });
});

// Order confirmation page
router.get('/order/:orderCode', (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE order_code = ?').get(req.params.orderCode);
  if (!order) {
    return res.status(404).render('error', {
      title: 'Order Not Found',
      message: 'We could not find an order with that code.',
      statusCode: 404
    });
  }

  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(order.id);

  res.render('order-confirmation', {
    title: `Order ${order.order_code} - SafeKart`,
    order,
    items
  });
});

module.exports = router;
