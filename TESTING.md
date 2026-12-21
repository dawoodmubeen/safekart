# Safekart End-to-End Testing Checklist

Run both apps locally:
- Storefront: `npm start` (`http://localhost:3000`)
- Admin Dashboard: `npm run start:admin` (`http://localhost:3001`)

## 1. Storefront UI & Browsing
- [ ] Visit `/` and confirm sticky header, hero CTA, category strip (`Safety Equipment`, `Hand Tools`, `Power Tools`), and product cards load.
- [ ] Verify stock badges (`In stock`, `Low stock`, `Out of stock`), PKR formatting with commas, and fallback placeholder image.
- [ ] Resize viewport to `360px`, `768px`, and `1100px` and test the mobile menu toggle.
- [ ] Visit `/shop?category=safety-equipment`, `/shop?category=hand-tools`, and `/shop?category=power-tools`.
- [ ] Open `/product/:slug` and confirm description, stock badge, and quantity selector.

## 2. Cart & Checkout
- [ ] Add an item to cart (`POST /cart/add`), verify the header cart badge updates.
- [ ] Update quantity (`POST /cart/update`), remove an item (`POST /cart/remove`), and confirm empty cart state renders.
- [ ] Test `/checkout` with invalid phone/email (expect HTTP 400 validation errors).
- [ ] Test `/checkout` with valid Pakistani phone (`03001234567`) and valid email; confirm order `SS-XXXXX` is created and stock decrements.

## 3. Payment Proof Upload & S3 Verification
- [ ] Upload a JPG/PNG (< 5 MB) on `/pay/:orderCode`.
- [ ] Confirm the S3 object exists under `payments/` via `HeadObject`:
  ```bash
  aws s3api head-object --bucket <S3_BUCKET_NAME> --key <payment_proof_key>
  ```
- [ ] Confirm direct public HTTP access to the `payments/` object URL returns `403 Forbidden`.
- [ ] Confirm the database `orders` row stores the exact `payment_proof_key`.
- [ ] Confirm re-upload is rejected once `payment_status` is `verified` or `order_status` is no longer `pending_verification`.

## 4. Product Images Upload & S3 Verification
- [ ] Upload a product image (JPG/PNG/WEBP, max 5 MB) in Admin `/products` or via `npm run upload:images`.
- [ ] Confirm the S3 object exists under `products/` via `HeadObject`:
  ```bash
  aws s3api head-object --bucket <S3_BUCKET_NAME> --key <image_key>
  ```
- [ ] Confirm the `products` row in SQLite has matching `image_url` and `image_key`.
- [ ] Confirm the image URL loads in the browser on the storefront and admin products list.

## 5. Admin Dashboard (Port 3001)
- [ ] Confirm `/admin` returns `404` on the storefront port (`http://localhost:3000/admin`).
- [ ] Test wrong password (rejected) then valid password (redirects to `/`) at `http://localhost:3001/login`.
- [ ] Verify dashboard stat cards match real SQL queries (total orders, pending verifications, verified revenue, low stock `< 5`).
- [ ] Filter orders by status, search by order code or phone, and check pagination (20 per page).
- [ ] Open order detail and verify presigned S3 URL (5-minute expiry) displays the proof image or `View proof` link.
- [ ] Test **Mark Paid** and verify storefront `/order/:orderCode` updates to `paid` / `verified`.
- [ ] Test **Reject Payment** with reason, then confirm customer can re-upload proof on `/pay/:orderCode`.
- [ ] Test **Mark Shipped** without tracking number (blocked), then with tracking number (succeeds).
- [ ] Test **Cancel Order** and confirm stock is restored in Admin `/products`.
- [ ] Confirm every admin action creates a row in `admin_logs`.

## 6. Health Checks
- [ ] `GET http://localhost:3000/health` returns JSON with `database: "connected"` and `s3` status.
- [ ] `GET http://localhost:3001/health` returns JSON with `database: "connected"` and `s3` status.
