require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { db } = require('../db/database');
const s3Service = require('../services/s3');

const IMAGES_DIR = path.join(__dirname, 'product-images');
const MIME_MAP = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

async function main() {
  if (!fs.existsSync(IMAGES_DIR)) {
    fs.mkdirSync(IMAGES_DIR, { recursive: true });
    console.log(`Created ${IMAGES_DIR}. Place <product-slug>.jpg|png|webp files there and re-run.`);
    return;
  }

  const files = fs.readdirSync(IMAGES_DIR).filter((f) => {
    const ext = path.extname(f).toLowerCase();
    return Boolean(MIME_MAP[ext]);
  });

  const products = db.prepare('SELECT id, slug, image_key FROM products').all();
  const bySlug = new Map(products.map((p) => [p.slug, p]));
  const matchedSlugs = new Set();

  const summary = {
    uploaded: [],
    skipped: [],
    missing: []
  };

  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    const slug = path.basename(file, ext);
    const product = bySlug.get(slug);

    if (!product) {
      summary.skipped.push({ file, reason: 'No matching product slug in DB' });
      continue;
    }

    matchedSlugs.add(slug);

    if (!s3Service.isConfigured()) {
      summary.skipped.push({ file, reason: 'S3_BUCKET_NAME not configured' });
      continue;
    }

    const filePath = path.join(IMAGES_DIR, file);
    const buffer = fs.readFileSync(filePath);
    const key = `products/${slug}-${Date.now()}${ext === '.jpeg' ? '.jpg' : ext}`;

    try {
      const uploaded = await s3Service.uploadBuffer(key, buffer, MIME_MAP[ext], { acl: 'public-read' });
      if (product.image_key && product.image_key !== key) {
        try {
          await s3Service.deleteObject(product.image_key);
        } catch (delErr) {
          console.warn(`Warning: could not delete old key ${product.image_key}: ${delErr.message}`);
        }
      }
      db.prepare('UPDATE products SET image_url = ?, image_key = ? WHERE id = ?').run(
        uploaded.url,
        uploaded.key,
        product.id
      );
      summary.uploaded.push({ file, slug, key: uploaded.key });
    } catch (err) {
      summary.skipped.push({ file, reason: `S3 error: ${err.message}` });
    }
  }

  for (const p of products) {
    if (!matchedSlugs.has(p.slug)) {
      summary.missing.push({ slug: p.slug, reason: 'No image file found in scripts/product-images/' });
    }
  }

  console.log('\n=== Upload Summary ===');
  console.log(`Uploaded (${summary.uploaded.length}):`);
  console.table(summary.uploaded);
  console.log(`Skipped (${summary.skipped.length}):`);
  console.table(summary.skipped);
  console.log(`Missing (${summary.missing.length}):`);
  console.table(summary.missing);
}

main().catch((err) => {
  console.error('Upload script failed:', err);
  process.exit(1);
});
