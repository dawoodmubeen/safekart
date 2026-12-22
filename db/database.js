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

const CATALOG_PRODUCTS = [
  // A. Safety Signs
  { name: 'No Smoking Sign', slug: 'no-smoking-sign', price_pkr: 350, category: 'safety-signs', is_bestseller: 1, is_featured: 1, specs: { dimensions: '8 x 12 inches', material: 'PVC', language: 'English / Urdu', customizable: 'Yes' } },
  { name: 'CCTV Camera in Operation Sign', slug: 'cctv-camera-in-operation-sign', price_pkr: 350, category: 'safety-signs', is_bestseller: 1, specs: { dimensions: '8 x 12 inches', material: 'PVC', language: 'English / Urdu', customizable: 'Yes' } },
  { name: 'No Admission Without Permission Sign', slug: 'no-admission-without-permission-sign', price_pkr: 350, category: 'safety-signs', specs: { dimensions: '8 x 12 inches', material: 'PVC', language: 'English / Urdu', customizable: 'Yes' } },
  { name: 'Push/Pull Sign', slug: 'push-pull-sign', price_pkr: 160, category: 'safety-signs', is_bestseller: 1, specs: { dimensions: '3 x 9 inches', material: 'Acrylic / PVC', language: 'English', customizable: 'Yes' } },
  { name: 'How to Use Fire Extinguisher Sign', slug: 'how-to-use-fire-extinguisher-sign', price_pkr: 350, category: 'safety-signs', is_featured: 1, specs: { dimensions: '8 x 12 inches', material: 'PVC', language: 'English / Urdu', customizable: 'Yes' } },
  { name: 'Warning CCTV System Sign', slug: 'warning-cctv-system-sign', price_pkr: 0, category: 'safety-signs', specs: { dimensions: '8 x 12 inches', material: 'Reflective PVC', language: 'English', customizable: 'Yes' } },
  { name: 'No Parking in Front of Gate Sign', slug: 'no-parking-in-front-of-gate-sign', price_pkr: 0, category: 'safety-signs', specs: { dimensions: '12 x 18 inches', material: 'PVC', language: 'English / Urdu', customizable: 'Yes' } },
  { name: 'No Unauthorized Entry Sign', slug: 'no-unauthorized-entry-sign', price_pkr: 0, category: 'safety-signs', specs: { dimensions: '8 x 12 inches', material: 'PVC', language: 'English / Urdu', customizable: 'Yes' } },
  { name: 'Toilet Sign', slug: 'toilet-sign', price_pkr: 350, category: 'safety-signs', specs: { dimensions: '6 x 8 inches', material: 'PVC', language: 'English', customizable: 'Yes' } },
  { name: 'Keep Your Workplace Clean & Tidy Sign', slug: 'keep-your-workplace-clean-tidy-sign', price_pkr: 100, category: 'safety-signs', specs: { dimensions: '8 x 12 inches', material: 'PVC', language: 'English / Urdu', customizable: 'Yes' } },
  { name: 'Emergency Exit Sign', slug: 'emergency-exit-sign', price_pkr: 0, category: 'safety-signs', is_featured: 1, specs: { dimensions: '8 x 16 inches', material: 'Glow-in-Dark PVC', language: 'English / Urdu', customizable: 'Yes' } },
  { name: 'Fire Exit Sign', slug: 'fire-exit-sign', price_pkr: 0, category: 'safety-signs', specs: { dimensions: '8 x 16 inches', material: 'Glow-in-Dark PVC', language: 'English / Urdu', customizable: 'Yes' } },
  { name: 'High Voltage Warning Sign', slug: 'high-voltage-warning-sign', price_pkr: 0, category: 'safety-signs', specs: { dimensions: '8 x 12 inches', material: 'Reflective PVC', language: 'English / Urdu', customizable: 'Yes' } },
  { name: 'Danger Sign', slug: 'danger-sign', price_pkr: 0, category: 'safety-signs', specs: { dimensions: '8 x 12 inches', material: 'PVC', language: 'English / Urdu', customizable: 'Yes' } },
  { name: 'First Aid Sign', slug: 'first-aid-sign', price_pkr: 0, category: 'safety-signs', specs: { dimensions: '8 x 12 inches', material: 'PVC', language: 'English / Urdu', customizable: 'Yes' } },
  { name: 'Mandatory PPE Sign', slug: 'mandatory-ppe-sign', price_pkr: 0, category: 'safety-signs', specs: { dimensions: '10 x 14 inches', material: 'PVC', language: 'English / Urdu', customizable: 'Yes' } },

  // B. Fire Safety Equipment
  { name: 'DCP Fire Extinguisher', slug: 'dcp-fire-extinguisher', price_pkr: 2800, category: 'fire-safety', is_bestseller: 1, is_featured: 1, specs: { specifications: 'Dry Chemical Powder ABC type, pressure gauge included' } },
  { name: 'AFFF Fire Extinguisher 10L', slug: 'afff-fire-extinguisher-10l', price_pkr: 8800, category: 'fire-safety', is_featured: 1, specs: { specifications: '10 Liter Aqueous Film Forming Foam for Class A & B fires' } },
  { name: 'Clean Agent Fire Extinguisher 1kg', slug: 'clean-agent-fire-extinguisher-1kg', price_pkr: 22500, category: 'fire-safety', specs: { specifications: '1kg residue-free clean agent for server rooms & electronics' } },
  { name: 'CO2 Fire Extinguisher 5kg', slug: 'co2-fire-extinguisher-5kg', price_pkr: 14500, category: 'fire-safety', is_featured: 1, specs: { specifications: '5kg Carbon Dioxide cylinder with discharge horn for electrical fires' } },
  { name: 'Fire Balls', slug: 'fire-balls', price_pkr: 0, category: 'fire-safety', specs: { specifications: 'Auto-activating dry powder fire extinguisher ball' } },
  { name: 'Smoke Alarms', slug: 'smoke-alarms', price_pkr: 0, category: 'fire-safety', specs: { specifications: 'Photoelectric smoke detector with loud 85dB alarm' } },
  { name: 'LED Exit Lights', slug: 'led-exit-lights', price_pkr: 2200, category: 'fire-safety', is_bestseller: 1, specs: { specifications: 'Emergency battery-backup LED exit signage light' } },
  { name: 'Fire Extinguisher Accessories', slug: 'fire-extinguisher-accessories', price_pkr: 0, category: 'fire-safety', specs: { specifications: 'Wall brackets, discharge hoses, safety pins, and gauges' } },

  // C. Personal Protective Equipment (PPE)
  { name: 'Vaultex Safety Helmet', slug: 'vaultex-safety-helmet', price_pkr: 350, category: 'ppe', is_bestseller: 1, is_featured: 1, specs: { sizes: 'Universal Adjustable', colors: 'Yellow, White, Blue, Red', material: 'HDPE', specifications: '6-point suspension' } },
  { name: 'JSP Vented Helmet', slug: 'jsp-vented-helmet', price_pkr: 0, category: 'ppe', specs: { sizes: 'Universal Adjustable', colors: 'White, Yellow', material: 'ABS / HDPE', specifications: 'Vented crown for airflow' } },
  { name: 'Electric Safety Gloves', slug: 'electric-safety-gloves', price_pkr: 750, category: 'ppe', is_bestseller: 1, specs: { sizes: 'Large, XL', colors: 'Red / Orange', material: 'Insulated Rubber', specifications: 'Electrical shock protection' } },
  { name: 'Kevlar Anti-Cut Gloves', slug: 'kevlar-anti-cut-gloves', price_pkr: 650, category: 'ppe', is_bestseller: 1, specs: { sizes: 'Medium, Large, XL', colors: 'Yellow / Grey', material: 'Kevlar Fiber', specifications: 'Cut and abrasion resistant' } },
  { name: 'Safety Shoes', slug: 'safety-shoes', price_pkr: 0, category: 'ppe', is_featured: 1, specs: { sizes: '40 - 45 EU', colors: 'Black, Brown', material: 'Leather + Steel Toe', specifications: 'Oil-resistant anti-slip sole' } },
  { name: 'High Visibility Vests', slug: 'high-visibility-vests', price_pkr: 0, category: 'ppe', specs: { sizes: 'M, L, XL, XXL', colors: 'Neon Yellow, Orange', material: 'Polyester', specifications: '2-inch reflective strips' } },
  { name: 'Protective Goggles', slug: 'protective-goggles', price_pkr: 0, category: 'ppe', specs: { sizes: 'Universal', colors: 'Clear, Smoked', material: 'Polycarbonate', specifications: 'Anti-fog & impact resistant' } },
  { name: 'Ear Protection', slug: 'ear-protection', price_pkr: 0, category: 'ppe', specs: { sizes: 'Adjustable', colors: 'Black / Yellow', material: 'ABS + Foam', specifications: 'Noise reduction earmuffs & plugs' } },
  { name: 'Face Shields', slug: 'face-shields', price_pkr: 0, category: 'ppe', specs: { sizes: 'Universal', colors: 'Clear Visor', material: 'Polycarbonate', specifications: 'Full-face splash & grinding shield' } },
  { name: 'Respiratory Masks', slug: 'respiratory-masks', price_pkr: 0, category: 'ppe', specs: { sizes: 'Universal', colors: 'Grey / Black', material: 'Silicone + Carbon Filter', specifications: 'Dust, fume, and chemical filtration' } },

  // D. Road Safety Products
  { name: 'Traffic Cones', slug: 'traffic-cones', price_pkr: 0, category: 'road-safety', is_featured: 1, specs: { specifications: 'Heavy-base PVC road cone with reflective collar' } },
  { name: 'Reflective Road Studs / Cat Eyes', slug: 'reflective-road-studs-cat-eyes', price_pkr: 0, category: 'road-safety', specs: { specifications: 'Die-cast aluminum / ABS dual-sided road reflector' } },
  { name: 'Anti-Slip Tape', slug: 'anti-slip-tape', price_pkr: 0, category: 'road-safety', specs: { specifications: 'High-traction grit tape for stairs, ramps, and floors' } },
  { name: 'Reflective Safety Tape', slug: 'reflective-safety-tape', price_pkr: 0, category: 'road-safety', specs: { specifications: 'High-intensity micro-prismatic conspicuity tape' } },
  { name: 'Road Safety Barriers', slug: 'road-safety-barriers', price_pkr: 0, category: 'road-safety', specs: { specifications: 'Water/sand-fillable interlocking traffic barrier' } },
  { name: 'Traffic Warning Signs', slug: 'traffic-warning-signs', price_pkr: 0, category: 'road-safety', specs: { specifications: 'Reflective aluminum/PVC road & construction warning signage' } },

  // E. Industrial Workwear
  { name: 'Mesh Safety Vests', slug: 'mesh-safety-vests', price_pkr: 850, category: 'industrial-workwear', is_bestseller: 1, specs: { sizes: 'M, L, XL, XXL', colors: 'Neon Green, Orange', material: 'Breathable Mesh', specifications: 'Lightweight summer visibility vest' } },
  { name: 'Workers Vests', slug: 'workers-vests', price_pkr: 0, category: 'industrial-workwear', specs: { sizes: 'M, L, XL, XXL', colors: 'Navy, Orange, Yellow', material: 'Cotton / Poly-Cotton', specifications: 'Multi-pocket utility vest' } },
  { name: 'Hi-Vis Two-Tone Vests', slug: 'hi-vis-two-tone-vests', price_pkr: 6400, category: 'industrial-workwear', is_featured: 1, specs: { sizes: 'M, L, XL, XXL', colors: 'Yellow/Navy, Orange/Navy', material: 'Heavy-Duty Polyester', specifications: 'Two-tone executive site vest' } },
  { name: 'Industrial Aprons', slug: 'industrial-aprons', price_pkr: 1250, category: 'industrial-workwear', specs: { sizes: 'Free Size', colors: 'Black, Navy, White', material: 'Heavy Canvas / PVC', specifications: 'Splash & abrasion resistant apron' } },
  { name: 'Chef Coats', slug: 'chef-coats', price_pkr: 4400, category: 'industrial-workwear', specs: { sizes: 'S, M, L, XL, XXL', colors: 'White, Black', material: 'Combed Cotton Twill', specifications: 'Double-breasted kitchen uniform' } },
  { name: 'Safety Uniforms', slug: 'safety-uniforms', price_pkr: 0, category: 'industrial-workwear', specs: { sizes: 'S, M, L, XL, XXL', colors: 'Navy, Khaki, Grey', material: 'Cotton Drill', specifications: 'Industrial coverall & 2-piece uniform' } },
  { name: 'Custom Branded Uniforms', slug: 'custom-branded-uniforms', price_pkr: 0, category: 'industrial-workwear', specs: { sizes: 'Custom / Bulk', colors: 'Custom', material: 'Cotton / Poly-Cotton', specifications: 'Company logo embroidery & printing available' } }
];

function seedInitialData() {
  const productCount = db.prepare('SELECT COUNT(*) AS count FROM products').get().count;
  if (productCount === 0) {
    const insertProduct = db.prepare(`
      INSERT INTO products (name, slug, description, price_pkr, category, image_url, image_key, stock, is_active, is_featured, is_bestseller, specs_json)
      VALUES (@name, @slug, @description, @price_pkr, @category, '/images/products/placeholder.svg', NULL, @stock, 1, @is_featured, @is_bestseller, @specs_json)
    `);
    const insertMany = db.transaction((items) => {
      for (const item of items) {
        insertProduct.run({
          name: item.name,
          slug: item.slug,
          description: `${item.name} for industrial, commercial, and workplace safety across Pakistan.`,
          price_pkr: item.price_pkr,
          category: item.category,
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
