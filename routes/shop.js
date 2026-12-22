const express = require('express');
const { db } = require('../db/database');

const router = express.Router();

const CATEGORIES = [
  { slug: 'safety-signs', label: 'Safety Signs', subtitle: 'Workplace & warning signage' },
  { slug: 'fire-safety', label: 'Fire Safety', subtitle: 'Extinguishers, alarms & lights' },
  { slug: 'ppe', label: 'PPE Equipment', subtitle: 'Helmets, gloves, shoes & masks' },
  { slug: 'road-safety', label: 'Road Safety', subtitle: 'Cones, studs, tape & barriers' },
  { slug: 'industrial-workwear', label: 'Industrial Workwear', subtitle: 'Vests, uniforms & aprons' }
];

const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.slug, c]));

// Homepage
router.get('/', (req, res) => {
  const bestSellers = db
    .prepare('SELECT * FROM products WHERE is_active = 1 AND is_bestseller = 1 ORDER BY id ASC LIMIT 8')
    .all();

  const featuredProducts = db
    .prepare('SELECT * FROM products WHERE is_active = 1 AND is_featured = 1 ORDER BY id ASC LIMIT 8')
    .all();

  res.render('index', {
    title: 'SafeKart - Safety Signs, PPE & Industrial Workwear Pakistan',
    categories: CATEGORIES,
    categoryMap: CATEGORY_MAP,
    bestSellers,
    featuredProducts
  });
});

// Shop page with category filter & search
router.get('/shop', (req, res) => {
  const category = (req.query.category || '').trim().toLowerCase();
  const q = (req.query.q || '').trim();

  let sql = 'SELECT * FROM products WHERE is_active = 1';
  const params = [];

  if (category && CATEGORY_MAP[category]) {
    sql += ' AND category = ?';
    params.push(category);
  }

  if (q) {
    sql += ' AND (name LIKE ? OR description LIKE ?)';
    params.push(`%${q}%`, `%${q}%`);
  }

  sql += ' ORDER BY is_bestseller DESC, is_featured DESC, id ASC';
  const products = db.prepare(sql).all(...params);

  res.render('shop', {
    title: `${category && CATEGORY_MAP[category] ? CATEGORY_MAP[category].label : 'All Products'} - SafeKart`,
    products,
    categories: CATEGORIES,
    categoryMap: CATEGORY_MAP,
    selectedCategory: category,
    searchQuery: q
  });
});

// Product detail page
router.get('/product/:slug', (req, res) => {
  const product = db
    .prepare('SELECT * FROM products WHERE slug = ? AND is_active = 1')
    .get(req.params.slug);

  if (!product) {
    return res.status(404).render('error', {
      title: 'Product Not Found',
      message: 'This product is unavailable or does not exist.',
      statusCode: 404
    });
  }

  const gallery = db
    .prepare('SELECT * FROM product_images WHERE product_id = ? ORDER BY is_primary DESC, sort_order ASC, id ASC')
    .all(product.id);

  const images =
    gallery.length > 0
      ? gallery
      : [{ image_url: product.image_url || '/images/products/placeholder.svg', is_primary: 1 }];

  let specs = {};
  try {
    specs = JSON.parse(product.specs_json || '{}');
  } catch (e) {
    specs = {};
  }

  const related = db
    .prepare('SELECT * FROM products WHERE category = ? AND id != ? AND is_active = 1 LIMIT 4')
    .all(product.category, product.id);

  res.render('product', {
    title: `${product.name} - SafeKart`,
    product,
    images,
    specs,
    categoryLabel: CATEGORY_MAP[product.category]?.label || product.category,
    related
  });
});

module.exports = router;
module.exports.CATEGORIES = CATEGORIES;
module.exports.CATEGORY_MAP = CATEGORY_MAP;
