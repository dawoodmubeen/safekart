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
      price_pkr INTEGER NOT NULL DEFAULT 0 CHECK(price_pkr >= 0),
      category TEXT NOT NULL,
      image_url TEXT NOT NULL DEFAULT '/images/products/placeholder.svg',
      image_key TEXT,
      stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
      is_active INTEGER NOT NULL DEFAULT 1,
      is_featured INTEGER NOT NULL DEFAULT 0,
      is_bestseller INTEGER NOT NULL DEFAULT 0,
      specs_json TEXT DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS product_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      image_url TEXT NOT NULL,
      image_key TEXT,
      is_primary INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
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
      payment_method TEXT NOT NULL DEFAULT 'cod',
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
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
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

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  ensureColumn('products', 'image_key', 'TEXT');
  ensureColumn('products', 'is_featured', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('products', 'is_bestseller', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('products', 'specs_json', "TEXT DEFAULT '{}'");
  ensureColumn('orders', 'payment_proof_key', 'TEXT');

  seedSettings();
  seedInitialData();
}

function seedSettings() {
  const upsert = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  upsert.run('shipping_flat_pkr', '200');
  upsert.run('free_shipping_threshold_pkr', '5000');
}

function getShippingSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    shippingFlatPkr: parseInt(map.shipping_flat_pkr || '200', 10),
    freeShippingThresholdPkr: parseInt(map.free_shipping_threshold_pkr || '5000', 10)
  };
}

// 20 useful safety products (4 per category)
const CATALOG_PRODUCTS = [
  // A. Safety Signs (4)
  {
    name: 'No Smoking Sign',
    slug: 'no-smoking-sign',
    price_pkr: 350,
    category: 'safety-signs',
    image_url: '/images/products/no-smoking-sign.jpg',
    is_featured: 1,
    is_bestseller: 1,
    specs: { dimensions: '8 x 12 inches', material: 'PVC', language: 'English / Urdu', customizable: 'Yes' }
  },
  {
    name: 'CCTV Camera in Operation Sign',
    slug: 'cctv-camera-in-operation-sign',
    price_pkr: 350,
    category: 'safety-signs',
    image_url: '/images/products/cctv-camera-in-operation-sign.jpg',
    is_bestseller: 1,
    specs: { dimensions: '8 x 12 inches', material: 'PVC', language: 'English / Urdu', customizable: 'Yes' }
  },
  {
    name: 'Push/Pull Sign',
    slug: 'push-pull-sign',
    price_pkr: 160,
    category: 'safety-signs',
    image_url: '/images/products/push-pull-sign.jpg',
    specs: { dimensions: '3 x 9 inches', material: 'Acrylic / PVC', language: 'English', customizable: 'Yes' }
  },
  {
    name: 'How to Use Fire Extinguisher Sign',
    slug: 'how-to-use-fire-extinguisher-sign',
    price_pkr: 350,
    category: 'safety-signs',
    image_url: '/images/products/how-to-use-fire-extinguisher-sign.jpg',
    is_featured: 1,
    specs: { dimensions: '8 x 12 inches', material: 'PVC', language: 'English / Urdu', customizable: 'Yes' }
  },

  // B. Fire Safety Equipment (4)
  {
    name: 'DCP Fire Extinguisher',
    slug: 'dcp-fire-extinguisher',
    price_pkr: 2800,
    category: 'fire-safety',
    image_url: '/images/products/dcp-fire-extinguisher.jpg',
    is_featured: 1,
    is_bestseller: 1,
    specs: { specifications: 'Dry Chemical Powder ABC type, pressure gauge included' }
  },
  {
    name: 'AFFF Fire Extinguisher 10L',
    slug: 'afff-fire-extinguisher-10l',
    price_pkr: 8800,
    category: 'fire-safety',
    image_url: '/images/products/afff-fire-extinguisher-10l.jpg',
    is_featured: 1,
    specs: { specifications: '10 Liter Aqueous Film Forming Foam for Class A & B fires' }
  },
  {
    name: 'CO2 Fire Extinguisher 5kg',
    slug: 'co2-fire-extinguisher-5kg',
    price_pkr: 14500,
    category: 'fire-safety',
    image_url: '/images/products/co2-fire-extinguisher-5kg.jpg',
    is_featured: 1,
    specs: { specifications: '5kg Carbon Dioxide cylinder with discharge horn for electrical fires' }
  },
  {
    name: 'LED Exit Lights',
    slug: 'led-exit-lights',
    price_pkr: 2200,
    category: 'fire-safety',
    image_url: '/images/products/led-exit-lights.jpg',
    is_bestseller: 1,
    specs: { specifications: 'Emergency battery-backup LED exit signage light' }
  },

  // C. Personal Protective Equipment (4)
  {
    name: 'Vaultex Safety Helmet',
    slug: 'vaultex-safety-helmet',
    price_pkr: 350,
    category: 'ppe',
    image_url: '/images/products/vaultex-safety-helmet.jpg',
    is_featured: 1,
    is_bestseller: 1,
    specs: { sizes: 'Universal Adjustable', colors: 'Yellow, White, Blue, Red', material: 'HDPE', specifications: '6-point suspension' }
  },
  {
    name: 'Electric Safety Gloves',
    slug: 'electric-safety-gloves',
    price_pkr: 750,
    category: 'ppe',
    image_url: '/images/products/electric-safety-gloves.jpg',
    is_bestseller: 1,
    specs: { sizes: 'Large, XL', colors: 'Red / Orange', material: 'Insulated Rubber', specifications: 'Electrical shock protection' }
  },
  {
    name: 'Kevlar Anti-Cut Gloves',
    slug: 'kevlar-anti-cut-gloves',
    price_pkr: 650,
    category: 'ppe',
    image_url: '/images/products/kevlar-anti-cut-gloves.jpg',
    is_bestseller: 1,
    specs: { sizes: 'Medium, Large, XL', colors: 'Yellow / Grey', material: 'Kevlar Fiber', specifications: 'Cut and abrasion resistant' }
  },
  {
    name: 'Protective Goggles',
    slug: 'protective-goggles',
    price_pkr: 450,
    category: 'ppe',
    image_url: '/images/products/protective-goggles.jpg',
    specs: { sizes: 'Universal', colors: 'Clear, Smoked', material: 'Polycarbonate', specifications: 'Anti-fog & impact resistant' }
  },

  // D. Road Safety Products (4)
  {
    name: 'Traffic Cones',
    slug: 'traffic-cones',
    price_pkr: 1200,
    category: 'road-safety',
    image_url: '/images/products/traffic-cones.jpg',
    is_featured: 1,
    specs: { specifications: 'Heavy-base PVC road cone with reflective collar' }
  },
  {
    name: 'Reflective Road Studs / Cat Eyes',
    slug: 'reflective-road-studs-cat-eyes',
    price_pkr: 350,
    category: 'road-safety',
    image_url: '/images/products/reflective-road-studs-cat-eyes.jpg',
    specs: { specifications: 'Die-cast aluminum / ABS dual-sided road reflector' }
  },
  {
    name: 'Anti-Slip Tape',
    slug: 'anti-slip-tape',
    price_pkr: 650,
    category: 'road-safety',
    image_url: '/images/products/anti-slip-tape.jpg',
    specs: { specifications: 'High-traction grit tape for stairs, ramps, and floors' }
  },
  {
    name: 'Reflective Safety Tape',
    slug: 'reflective-safety-tape',
    price_pkr: 550,
    category: 'road-safety',
    image_url: '/images/products/reflective-safety-tape.jpg',
    specs: { specifications: 'High-intensity micro-prismatic conspicuity tape' }
  },

  // E. Industrial Workwear (4)
  {
    name: 'Mesh Safety Vests',
    slug: 'mesh-safety-vests',
    price_pkr: 850,
    category: 'industrial-workwear',
    image_url: '/images/products/mesh-safety-vests.jpg',
    is_bestseller: 1,
    specs: { sizes: 'M, L, XL, XXL', colors: 'Neon Green, Orange', material: 'Breathable Mesh', specifications: 'Lightweight summer visibility vest' }
  },
  {
    name: 'Hi-Vis Two-Tone Vests',
    slug: 'hi-vis-two-tone-vests',
    price_pkr: 6400,
    category: 'industrial-workwear',
    image_url: '/images/products/hi-vis-two-tone-vests.jpg',
    is_featured: 1,
    specs: { sizes: 'M, L, XL, XXL', colors: 'Yellow/Navy, Orange/Navy', material: 'Heavy-Duty Polyester', specifications: 'Two-tone executive site vest' }
  },
  {
    name: 'Industrial Aprons',
    slug: 'industrial-aprons',
    price_pkr: 1250,
    category: 'industrial-workwear',
    image_url: '/images/products/industrial-aprons.jpg',
    specs: { sizes: 'Free Size', colors: 'Black, Navy, White', material: 'Heavy Canvas / PVC', specifications: 'Splash & abrasion resistant apron' }
  },
  {
    name: 'Chef Coats',
    slug: 'chef-coats',
    price_pkr: 4400,
    category: 'industrial-workwear',
    image_url: '/images/products/chef-coats.jpg',
    specs: { sizes: 'S, M, L, XL, XXL', colors: 'White, Black', material: 'Combed Cotton Twill', specifications: 'Double-breasted kitchen uniform' }
  }
];

function seedInitialData() {
  const productCount = db.prepare('SELECT COUNT(*) AS count FROM products').get().count;
  if (productCount === 0) {
    const insertProduct = db.prepare(`
      INSERT INTO products (name, slug, description, price_pkr, category, image_url, image_key, stock, is_active, is_featured, is_bestseller, specs_json)
      VALUES (@name, @slug, @description, @price_pkr, @category, @image_url, NULL, @stock, 1, @is_featured, @is_bestseller, @specs_json)
    `);
    const insertMany = db.transaction((items) => {
      for (const item of items) {
        insertProduct.run({
          name: item.name,
          slug: item.slug,
          description: `${item.name} for industrial, commercial, and workplace safety across Pakistan.`,
          price_pkr: item.price_pkr,
          category: item.category,
          image_url: item.image_url || '/images/products/placeholder.svg',
          stock: 20,
          is_featured: item.is_featured || 0,
          is_bestseller: item.is_bestseller || 0,
          specs_json: JSON.stringify(item.specs || {})
        });
      }
    });
    insertMany(CATALOG_PRODUCTS);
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
  CATALOG_PRODUCTS,
  getShippingSettings,
  initDatabase
};
