const path = require('path');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');

const DB_PATH = path.join(__dirname, 'safekart.sqlite');
const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      price_pkr INTEGER NOT NULL CHECK(price_pkr >= 0),
      category TEXT NOT NULL,
      image_url TEXT NOT NULL,
      image_key TEXT,
      stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      address TEXT NOT NULL,
      city TEXT NOT NULL,
      subtotal_pkr INTEGER NOT NULL,
      shipping_pkr INTEGER NOT NULL,
      total_pkr INTEGER NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'manual',
      payment_status TEXT NOT NULL DEFAULT 'pending' CHECK(payment_status IN ('pending', 'verified', 'rejected')),
      order_status TEXT NOT NULL DEFAULT 'pending_verification' CHECK(order_status IN ('pending_verification', 'paid', 'shipped', 'delivered', 'cancelled')),
      transaction_id TEXT,
      payment_proof_url TEXT,
      payment_proof_key TEXT,
      tracking_number TEXT,
      rejection_reason TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      unit_price_pkr INTEGER NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0),
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id)
    );

    CREATE TABLE IF NOT EXISTS admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_username TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Safe schema migrations for existing SQLite databases
  ensureColumn('products', 'image_key', 'TEXT');
  ensureColumn('orders', 'payment_proof_key', 'TEXT');

  seedInitialData();
}

const SAMPLE_PRODUCTS = [
  {
    name: 'Industrial Hard Hat Safety Helmet',
    slug: 'industrial-hard-hat-helmet',
    description: 'ANSI-rated HDPE construction safety helmet with 6-point ratchet suspension and sweatband for maximum head protection.',
    price_pkr: 1450,
    category: 'safety-equipment',
    image_url: '/images/products/industrial-hard-hat-helmet.jpg',
    image_key: null,
    stock: 28,
    is_active: 1
  },
  {
    name: 'High-Visibility Reflective Safety Vest',
    slug: 'high-vis-reflective-vest',
    description: 'Breathable neon yellow mesh vest with 360-degree silver reflective strips and utility pockets for road and site work.',
    price_pkr: 850,
    category: 'safety-equipment',
    image_url: '/images/products/high-vis-reflective-vest.jpg',
    image_key: null,
    stock: 40,
    is_active: 1
  },
  {
    name: 'Dual-Filter Chemical Respirator Mask',
    slug: 'chemical-respirator-mask',
    description: 'Reusable half-face silicone respirator with activated carbon cartridges for paint, dust, and organic vapor protection.',
    price_pkr: 2650,
    category: 'safety-equipment',
    image_url: '/images/products/chemical-respirator-mask.jpg',
    image_key: null,
    stock: 3,
    is_active: 1
  },
  {
    name: 'Insulated Electrician Screwdriver Set',
    slug: 'insulated-screwdriver-set',
    description: '1000V VDE-insulated chrome vanadium screwdriver kit with magnetic tips and ergonomic non-slip grips (6 pieces).',
    price_pkr: 2200,
    category: 'hand-tools',
    image_url: '/images/products/insulated-screwdriver-set.jpg',
    image_key: null,
    stock: 16,
    is_active: 1
  },
  {
    name: 'Heavy-Duty Claw Hammer & Pliers Kit',
    slug: 'claw-hammer-pliers-kit',
    description: 'Forged steel 16oz claw hammer paired with combination pliers and wire cutter for workshop and home repairs.',
    price_pkr: 3100,
    category: 'hand-tools',
    image_url: '/images/products/claw-hammer-pliers-kit.jpg',
    image_key: null,
    stock: 4,
    is_active: 1
  },
  {
    name: 'Steel Adjustable Wrench Set (3-Piece)',
    slug: 'adjustable-wrench-set',
    description: 'Drop-forged 6", 8", and 10" adjustable wrenches with laser-etched metric scale and rust-resistant satin finish.',
    price_pkr: 2850,
    category: 'hand-tools',
    image_url: '/images/products/adjustable-wrench-set.jpg',
    image_key: null,
    stock: 14,
    is_active: 1
  },
  {
    name: 'Cordless 20V Impact Drill Kit',
    slug: 'cordless-impact-drill-kit',
    description: 'High-torque brushless 20V lithium-ion cordless drill with 2 batteries, fast charger, and carrying case.',
    price_pkr: 11500,
    category: 'power-tools',
    image_url: '/images/products/cordless-impact-drill-kit.jpg',
    image_key: null,
    stock: 9,
    is_active: 1
  },
  {
    name: 'Angle Grinder 850W Heavy Duty',
    slug: 'angle-grinder-850w',
    description: 'Compact 4.5-inch 850W angle grinder with spindle lock, side handle, and protective wheel guard for metal cutting.',
    price_pkr: 6400,
    category: 'power-tools',
    image_url: '/images/products/angle-grinder-850w.jpg',
    image_key: null,
    stock: 0,
    is_active: 1
  }
];

function seedInitialData() {
  const productCount = db.prepare('SELECT COUNT(*) AS count FROM products').get().count;
  if (productCount === 0) {
    const insertProduct = db.prepare(`
      INSERT INTO products (name, slug, description, price_pkr, category, image_url, image_key, stock, is_active)
      VALUES (@name, @slug, @description, @price_pkr, @category, @image_url, @image_key, @stock, @is_active)
    `);
    const insertMany = db.transaction((items) => {
      for (const item of items) {
        insertProduct.run(item);
      }
    });
    insertMany(SAMPLE_PRODUCTS);
  }

  const adminCount = db.prepare('SELECT COUNT(*) AS count FROM admin_users').get().count;
  if (adminCount === 0) {
    const username = process.env.ADMIN_USERNAME || 'admin';
    const password = process.env.ADMIN_PASSWORD || 'admin123';
    const hash = bcrypt.hashSync(password, 10);
    db.prepare('INSERT INTO admin_users (username, password_hash) VALUES (?, ?)').run(username, hash);
  }
}

initDatabase();

module.exports = {
  db,
  DB_PATH,
  SAMPLE_PRODUCTS,
  initDatabase
};
