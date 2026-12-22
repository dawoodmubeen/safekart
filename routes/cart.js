const express = require('express');
const { db, getShippingSettings } = require('../db/database');

const router = express.Router();

function calculateCartTotals(cart) {
  const { shippingFlatPkr, freeShippingThresholdPkr } = getShippingSettings();
  const subtotal = cart.reduce((sum, item) => sum + item.price_pkr * item.quantity, 0);
  const shipping = subtotal === 0 ? 0 : subtotal >= freeShippingThresholdPkr ? 0 : shippingFlatPkr;
  return {
    subtotal,
    shipping,
    total: subtotal + shipping,
    freeShippingThresholdPkr
  };
}

// View cart
router.get('/', (req, res) => {
  const cart = req.session.cart || [];
  const totals = calculateCartTotals(cart);

  res.render('cart', {
    title: 'Shopping Cart - SafeKart',
    cart,
    totals
  });
});

// Add to cart (supports buy_now=1)
router.post('/add', (req, res) => {
  const productId = parseInt(req.body.product_id, 10);
  const quantity = Math.max(1, parseInt(req.body.quantity, 10) || 1);
  const buyNow = req.body.buy_now === '1';

  const product = db
    .prepare('SELECT * FROM products WHERE id = ? AND is_active = 1')
    .get(productId);

  if (!product) {
    req.session.flash = { type: 'error', text: 'Product not found or unavailable.' };
    return res.redirect('/shop');
  }

  const cart = req.session.cart || [];
  const existing = cart.find((item) => item.product_id === product.id);
  const newQty = (existing ? existing.quantity : 0) + quantity;

  if (newQty > product.stock) {
    req.session.flash = {
      type: 'error',
      text: `Only ${product.stock} unit(s) of "${product.name}" available in stock.`
    };
    return res.redirect(req.get('Referrer') || `/product/${product.slug}`);
  }

  if (existing) {
    existing.quantity = newQty;
    existing.price_pkr = product.price_pkr;
  } else {
    cart.push({
      product_id: product.id,
      name: product.name,
      slug: product.slug,
      price_pkr: product.price_pkr,
      image_url: product.image_url,
      quantity
    });
  }

  req.session.cart = cart;
  if (buyNow) {
    return res.redirect('/checkout');
  }

  req.session.flash = { type: 'success', text: `Added "${product.name}" to your cart.` };
  res.redirect('/cart');
});

// Update cart quantity
router.post('/update', (req, res) => {
  const productId = parseInt(req.body.product_id, 10);
  const quantity = parseInt(req.body.quantity, 10);

  const cart = req.session.cart || [];
  const idx = cart.findIndex((item) => item.product_id === productId);

  if (idx === -1) {
    return res.redirect('/cart');
  }

  if (!Number.isInteger(quantity) || quantity <= 0) {
    cart.splice(idx, 1);
    req.session.cart = cart;
    req.session.flash = { type: 'success', text: 'Item removed from cart.' };
    return res.redirect('/cart');
  }

  const product = db
    .prepare('SELECT stock, name, is_active FROM products WHERE id = ?')
    .get(productId);

  if (!product || !product.is_active) {
    cart.splice(idx, 1);
    req.session.cart = cart;
    req.session.flash = { type: 'error', text: 'Product is no longer available.' };
    return res.redirect('/cart');
  }

  if (quantity > product.stock) {
    req.session.flash = {
      type: 'error',
      text: `Only ${product.stock} unit(s) of "${product.name}" in stock.`
    };
    return res.redirect('/cart');
  }

  cart[idx].quantity = quantity;
  req.session.cart = cart;
  res.redirect('/cart');
});

// Remove from cart
router.post('/remove', (req, res) => {
  const productId = parseInt(req.body.product_id, 10);
  req.session.cart = (req.session.cart || []).filter((item) => item.product_id !== productId);
  req.session.flash = { type: 'success', text: 'Item removed from cart.' };
  res.redirect('/cart');
});

module.exports = router;
module.exports.calculateCartTotals = calculateCartTotals;
