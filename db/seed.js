require('dotenv').config();
const bcrypt = require('bcryptjs');
const { db, CATALOG_PRODUCTS } = require('./database');

function resetAndSeed() {
  console.log('Resetting SafeKart database...');

  db.exec(`
    DELETE FROM order_items;
    DELETE FROM orders;
    DELETE FROM product_images;
    DELETE FROM products;
    DELETE FROM admin_logs;
    DELETE FROM admin_users;
    DELETE FROM sqlite_sequence WHERE name IN ('order_items', 'orders', 'product_images', 'products', 'admin_logs', 'admin_users');
  `);

  const insertProduct = db.prepare(`
    INSERT INTO products (name, slug, description, price_pkr, category, image_url, image_key, stock, is_active, is_featured, is_bestseller, specs_json)
    VALUES (@name, @slug, @description, @price_pkr, @category, @image_url, NULL, @stock, 1, @is_featured, @is_bestseller, @specs_json)
  `);

  for (const item of CATALOG_PRODUCTS) {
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

  const username = process.env.ADMIN_USERNAME || 'admin';
  const password = process.env.ADMIN_PASSWORD || 'admin123';
  const hash = bcrypt.hashSync(password, 10);
  db.prepare('INSERT INTO admin_users (username, password_hash) VALUES (?, ?)').run(username, hash);

  console.log(`Seeded ${CATALOG_PRODUCTS.length} safety products across 5 categories and 1 admin user.`);
}

resetAndSeed();
