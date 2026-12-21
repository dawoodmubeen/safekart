require('dotenv').config();
const bcrypt = require('bcryptjs');
const { db, SAMPLE_PRODUCTS } = require('./database');

function resetAndSeed() {
  console.log('Resetting database...');

  db.exec(`
    DELETE FROM order_items;
    DELETE FROM orders;
    DELETE FROM products;
    DELETE FROM admin_logs;
    DELETE FROM admin_users;
    DELETE FROM sqlite_sequence WHERE name IN ('order_items', 'orders', 'products', 'admin_logs', 'admin_users');
  `);

  const insertProduct = db.prepare(`
    INSERT INTO products (name, slug, description, price_pkr, category, image_url, image_key, stock, is_active)
    VALUES (@name, @slug, @description, @price_pkr, @category, @image_url, @image_key, @stock, @is_active)
  `);

  for (const p of SAMPLE_PRODUCTS) {
    insertProduct.run(p);
  }

  const username = process.env.ADMIN_USERNAME || 'admin';
  const password = process.env.ADMIN_PASSWORD || 'admin123';
  const hash = bcrypt.hashSync(password, 10);
  db.prepare('INSERT INTO admin_users (username, password_hash) VALUES (?, ?)').run(username, hash);

  const products = db.prepare('SELECT id, name, price_pkr FROM products').all();
  const sampleOrders = [
    {
      order_code: 'SS-10001',
      customer_name: 'Ahmed Raza',
      customer_phone: '03001234567',
      customer_email: 'ahmed.raza@example.com',
      address: 'House 12, Street 4, F-8/3',
      city: 'Islamabad',
      payment_status: 'pending',
      order_status: 'pending_verification',
      transaction_id: 'JC-99887766',
      payment_proof_key: null,
      tracking_number: null,
      rejection_reason: null,
      product: products[0],
      qty: 2
    },
    {
      order_code: 'SS-10002',
      customer_name: 'Fatima Khan',
      customer_phone: '03219876543',
      customer_email: 'fatima.khan@example.com',
      address: 'Flat 4B, Gulberg III',
      city: 'Lahore',
      payment_status: 'verified',
      order_status: 'paid',
      transaction_id: 'EP-55443322',
      payment_proof_key: null,
      tracking_number: null,
      rejection_reason: null,
      product: products[6],
      qty: 1
    },
    {
      order_code: 'SS-10003',
      customer_name: 'Bilal Siddiqui',
      customer_phone: '03331122334',
      customer_email: 'bilal.s@example.com',
      address: 'Plot 88, Clifton Block 5',
      city: 'Karachi',
      payment_status: 'verified',
      order_status: 'shipped',
      transaction_id: 'MB-11223344',
      payment_proof_key: null,
      tracking_number: 'TCS-77889900',
      rejection_reason: null,
      product: products[3],
      qty: 2
    },
    {
      order_code: 'SS-10004',
      customer_name: 'Zainab Tariq',
      customer_phone: '03455566778',
      customer_email: 'zainab.t@example.com',
      address: '22-B Satellite Town',
      city: 'Rawalpindi',
      payment_status: 'rejected',
      order_status: 'pending_verification',
      transaction_id: 'JC-00001111',
      payment_proof_key: null,
      tracking_number: null,
      rejection_reason: 'Transaction ID not found in statement',
      product: products[1],
      qty: 3
    }
  ];

  const insertOrder = db.prepare(`
    INSERT INTO orders (
      order_code, customer_name, customer_phone, customer_email, address, city,
      subtotal_pkr, shipping_pkr, total_pkr, payment_method, payment_status,
      order_status, transaction_id, payment_proof_url, payment_proof_key, tracking_number, rejection_reason
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertItem = db.prepare(`
    INSERT INTO order_items (order_id, product_id, product_name, unit_price_pkr, quantity)
    VALUES (?, ?, ?, ?, ?)
  `);

  for (const o of sampleOrders) {
    const subtotal = o.product.price_pkr * o.qty;
    const shipping = subtotal >= 5000 ? 0 : 200;
    const total = subtotal + shipping;
    const info = insertOrder.run(
      o.order_code, o.customer_name, o.customer_phone, o.customer_email,
      o.address, o.city, subtotal, shipping, total,
      o.payment_status, o.order_status, o.transaction_id,
      o.payment_proof_key, o.payment_proof_key, o.tracking_number, o.rejection_reason
    );
    insertItem.run(info.lastInsertRowid, o.product.id, o.product.name, o.product.price_pkr, o.qty);
  }

  console.log('Seeded 8 safety-tool products, 1 admin user, and 4 sample orders.');
}

resetAndSeed();
