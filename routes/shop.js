const express = require('express');
const { db } = require('../db/database');

const router = express.Router();

const CATEGORIES = [
  { slug: 'safety-equipment', label: 'Safety Equipment' },
  { slug: 'hand-tools', label: 'Hand Tools' },
  { slug: 'power-tools', label: 'Power Tools' }
];

const VALID_CATEGORY_SLUGS = new Set(CATEGORIES.map((c) => c.slug));

// Homepage
router.get('/', (req, res) => {
  const featuredProducts = db
    .prepare('SELECT * FROM products WHERE is_active = 1 ORDER BY id ASC LIMIT 8')
    .all();

  res.render('index', {
    title: `${res.locals.storeName} - Safety Equipment & Industrial Tools Pakistan`,
    featuredProducts,
    categories: CATEGORIES
  });
});

// Shop page with category filter & search
router.get('/shop', (req, res) => {
  const category = (req.query.category || '').trim().toLowerCase();
  const q = (req.query.q || '').trim();

  let sql = 'SELECT * FROM products WHERE is_active = 1';
  const params = [];

  if (category && VALID_CATEGORY_SLUGS.has(category)) {
    sql += ' AND category = ?';
    params.push(category);
  }

  if (q) {
    sql += ' AND (name LIKE ? OR description LIKE ?)';
    params.push(`%${q}%`, `%${q}%`);
  }

  sql += ' ORDER BY id ASC';
  const products = db.prepare(sql).all(...params);

  res.render('shop', {
    title: `Shop - ${res.locals.storeName}`,
    products,
    categories: CATEGORIES,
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

  const related = db
    .prepare('SELECT * FROM products WHERE category = ? AND id != ? AND is_active = 1 LIMIT 4')
    .all(product.category, product.id);

  res.render('product', {
    title: `${product.name} - ${res.locals.storeName}`,
    product,
    related
  });
});

module.exports = router;
