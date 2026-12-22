Artifact
Artifact updated by agent
CS439 – Cloud Computing | Assignment No. 2
Development and Deployment of an E-Commerce Website Using AWS
Title Page
Project Name: SafeKart – Safety Signs, PPE & Industrial Workwear E-Commerce Store
Course: CS439 – Cloud Computing
Assignment: Assignment No. 2 (Practical / Group-based)
Total Marks: 50
Live Website URL: http://52.64.185.69
Admin Dashboard URL: http://52.64.185.69:8080
GitHub Repository: https://github.com/dawoodmubeen/safekart.git
Group Members:
[Student Name 1] – [Student ID 1]
[Student Name 2] – [Student ID 2]
[Student Name 3] – [Student ID 3]
[Student Name 4] – [Student ID 4]
Instructor: [Instructor Name]
Submission Date: [Date]
1. Project Overview

SafeKart (Your Safety, Our Priority.) is a functional e-commerce web application tailored for the Pakistani market, specializing in workplace safety signs, fire safety equipment, Personal Protective Equipment (PPE), road safety products, and industrial workwear.

Instead of hosting the store on physical on-premises servers, SafeKart is deployed on Amazon Web Services (AWS) using Amazon EC2 for compute, Amazon S3 for object storage (product images and private payment proof uploads), and Amazon CloudWatch for monitoring and custom application metrics.

2. Website Functionalities
Storefront (Port 3000, proxied via Nginx on Port 80)
Homepage: Branded header with SafeKart logo and search bar, coral navigation bar, hero section with call-to-action buttons, trust bar (Cash on Delivery, Fast Shipping, Secure Ordering, Easy Returns), 5 category cards, and a clean product grid with 20 safety products.
Categories (20 Seeded Products, 4 per category):
Safety Signs: No Smoking Sign, CCTV Camera in Operation Sign, Push/Pull Sign, How to Use Fire Extinguisher Sign
Fire Safety: DCP Fire Extinguisher, AFFF Fire Extinguisher 10L, CO2 Fire Extinguisher 5kg, LED Exit Lights
PPE Equipment: Vaultex Safety Helmet, Electric Safety Gloves, Kevlar Anti-Cut Gloves, Protective Goggles
Road Safety: Traffic Cones, Reflective Road Studs / Cat Eyes, Anti-Slip Tape, Reflective Safety Tape
Industrial Workwear: Mesh Safety Vests, Hi-Vis Two-Tone Vests, Industrial Aprons, Chef Coats
Product Detail Pages: Image gallery, PKR pricing, product description, category-specific attributes (e.g., sign dimensions, material, language, sizes, colours), quantity selector, Add to Cart, Buy Now, and related products.
Shopping Cart: Session-based cart with live item count badge, quantity update, item removal, subtotal, shipping calculation (flat Rs. 200, free over Rs. 5,000, admin-configurable), and total.
Checkout & Payment: Server-side validation (Pakistani mobile number and email), order code generation (SS-XXXXX), stock decrement inside a SQLite transaction, Cash on Delivery (COD), and Bank Transfer / JazzCash / Easypaisa with payment proof upload.
Order Confirmation Page: Displays order code, status, items, and total.
Separate Admin Dashboard (Port 3001, proxied via Nginx on Port 8080)
Authentication: bcryptjs password hashing, rate-limited login, and 8-hour rolling session expiry.
Dashboard Overview: Live SQL metrics (Total Orders, Pending Verifications, Verified Revenue, Low Stock Items < 5), configurable shipping charges, and recent admin activity logs.
Orders Management: Filter by order_status, search by order code or phone, 20-per-page pagination, presigned S3 URLs (5-minute expiry) for private payment proofs, and actions (Mark Paid, Reject Payment with reason, Mark Shipped with tracking number, Mark Delivered, Cancel with stock restoration).
Products Management: Add, edit, activate/deactivate, delete products, upload multiple gallery images, set primary image, delete gallery images, and edit specifications.
Health Endpoint: /health returns uptime, database connectivity, and S3 reachability.
3. Selected AWS Services & Justification
AWS Service	Role in SafeKart	Justification
Amazon EC2 (mandatory)	Hosts the Node.js 20 storefront (server.js), admin dashboard (admin-server.js), SQLite DB, PM2, and Nginx (ap-southeast-2, instance i-0eaa151eaae5cdc05, Public IP 52.64.185.69).	Eliminates the cost and maintenance of physical servers; provides full control over runtime, reverse proxy, and firewall rules.
Amazon S3	Private bucket safet-store-bucket in ap-southeast-2 for storing product images (products/) and private customer payment proofs (payments/).	Durable, scalable object storage offloads binary uploads from the EC2 root volume and protects payment proofs with private access + presigned URLs.
Amazon CloudWatch	Custom application metrics (OrdersPlaced, PaymentsVerified under namespace Safekart/Ecommerce) and EC2 CPU/resource monitoring.	Enables proactive performance monitoring, operational visibility, and cost/health alerting via alarms and dashboards.
4. System Architecture Diagram

[INSERT SCREENSHOT 1: Architecture Diagram] (You can export the diagram above or draw it in Draw.io / Lucidchart if your instructor prefers an image.)

5. Implementation Steps & Screenshot Placeholders
Step 1: AWS Account, MFA & Billing Review (Task 1)
Created/logged into the AWS account under the Free Plan.
Verified promotional credits and reviewed the AWS Billing Dashboard.
Enabled Multi-Factor Authentication (MFA) on the root account for security.

[INSERT SCREENSHOT 2: AWS Billing & Credits Dashboard]
Capture the Billing Dashboard showing current cost / resource usage and remaining credit balance.

[INSERT SCREENSHOT 3: IAM Root MFA Enabled] (Optional bonus proof for Task 1; hide account/sensitive details if needed.)

Step 2: Amazon EC2 Launch & Security Group (Task 3 & 4)
Launched an Amazon Linux 2023 EC2 instance (i-0eaa151eaae5cdc05) in ap-southeast-2.
Configured the Security Group:
HTTP (Port 80) open to 0.0.0.0/0 for public storefront access.
Port 8080 (for separate admin dashboard, if exposed publicly).
SSH (Port 22) restricted to My IP.
Connected via SSH using the EC2 key pair (.pem file kept private and never uploaded).

[INSERT SCREENSHOT 4: EC2 Instance Summary]
EC2 → Instances → i-0eaa151eaae5cdc05 showing Running state, Public IPv4 (52.64.185.69), instance type, and region (ap-southeast-2).

[INSERT SCREENSHOT 5: EC2 Security Group Inbound Rules]
Show HTTP (80), SSH (22 restricted to My IP), and port 8080 rules.

Step 3: Amazon S3 Bucket Configuration (Task 3)
Created S3 bucket safet-store-bucket in ap-southeast-2.
Enabled Block all public access to protect customer payment proof screenshots.
Configured services/s3.js to upload payment proofs under payments/ and generate 5-minute presigned URLs for the admin dashboard.

[INSERT SCREENSHOT 6: S3 Bucket Overview & Public Access Settings]
S3 → Buckets → safet-store-bucket showing region ap-southeast-2 and "Block all public access: On".

[INSERT SCREENSHOT 7: S3 Objects Inside Bucket] (After uploading a product image or payment proof, capture the products/ and/or payments/ folders.)

Step 4: Amazon CloudWatch Integration (Task 3)
Implemented services/cloudwatch.js using @aws-sdk/client-cloudwatch to publish:
OrdersPlaced when a customer places an order.
PaymentsVerified when an admin marks a payment as verified.
Monitored EC2 instance CPU utilization and configured a CloudWatch dashboard/alarm.

[INSERT SCREENSHOT 8: CloudWatch Metrics / Dashboard / Alarm]
Show EC2 CPU utilization graph and/or your alarm (e.g., CPU > 70%) or custom namespace Safekart/Ecommerce.

Step 5: Server Setup & Application Deployment (Task 4)
Installed Node.js 20, Nginx, and PM2 on the EC2 instance:
bash
sudo dnf install -y nodejs20 nginx
sudo npm install -g pm2
Uploaded the SafeKart application to /var/www/safekart, installed dependencies (npm install --omit=dev), configured .env (with no AWS access keys in code), and seeded the database (npm run seed).
Configured /etc/nginx/conf.d/safekart.conf to reverse proxy port 80 → 127.0.0.1:3000 (storefront) and port 8080 → 127.0.0.1:3001 (admin).
Started both processes with PM2:
bash
pm2 startOrRestart ecosystem.config.js --update-env
pm2 save

[INSERT SCREENSHOT 9: Terminal – PM2 Status & Nginx Running]
SSH terminal showing pm2 list (safekart and safekart-admin both online) and sudo systemctl status nginx (active (running)).

[INSERT SCREENSHOT 10: /health Endpoint JSON Response]
Browser showing http://52.64.185.69/health with status: "ok" and database: "connected".

6. Live Website & Testing Screenshots (Task 5)
Test Case	Action	Expected Result	Status
Browse & Navigation	Open http://52.64.185.69 and filter categories	All 5 categories & 20 safety products render with images and PKR prices	PASS
Product Detail	Click any product card	Shows gallery, PKR price, description, specs, and Add to Cart / Buy Now	PASS
Shopping Cart	Add item, update quantity, remove	Live cart badge updates; shipping calculated properly	PASS
Checkout (Validation)	Submit invalid phone/email	Rejected with server-side validation error	PASS
Checkout (Valid Order)	Submit valid Pakistani phone & email	Order SS-XXXXX created, stock decremented, confirmation shown	PASS
Admin Dashboard	Log in at :8080/login	Displays live SQL stats, orders list, and product management	PASS
Cancel Order	Admin cancels order	Order status updates to cancelled and product stock restores	PASS
Isolation	Visit http://52.64.185.69/admin	Returns 404 on storefront port	PASS

[INSERT SCREENSHOT 11: Live Storefront Homepage] (http://52.64.185.69)
[INSERT SCREENSHOT 12: Product Detail Page] (e.g., No Smoking Sign or DCP Fire Extinguisher)
[INSERT SCREENSHOT 13: Shopping Cart / Checkout / Order Confirmation]
[INSERT SCREENSHOT 14: Admin Dashboard & Orders Page] (http://52.64.185.69:8080)
[INSERT SCREENSHOT 15: GitHub Repository] (https://github.com/dawoodmubeen/safekart)

7. Cost Management (Task 5)
Used a single Free-Tier-eligible EC2 instance running both storefront and admin apps under PM2 to avoid running multiple virtual machines.
Used SQLite on the instance to eliminate RDS database charges while maintaining persistent transactional storage.
Enabled Block all public access on S3 and configured lightweight assets to minimize data transfer costs.
Monitored usage through the AWS Billing Dashboard and planned to stop/terminate unused resources after evaluation.
8. Conclusion

SafeKart successfully demonstrates the end-to-end development and cloud deployment of a functional e-commerce platform using Amazon EC2, Amazon S3, and Amazon CloudWatch. By separating the public storefront and admin dashboard behind Nginx, enforcing CSRF protection and parameterized SQL queries, and following cloud cost-optimization practices, the project meets all objectives of CS439 Assignment No. 2.

Quick Screenshot Checklist Before Submitting to LMS
 Billing & Credits Screenshot (AWS Billing Dashboard)
 EC2 Running Instance Screenshot (i-0eaa151eaae5cdc05, Public IP 52.64.185.69)
 EC2 Security Group Inbound Rules (Port 80 open, Port 22 restricted to My IP)
 S3 Bucket & Block Public Access Screenshot (safet-store-bucket)
 CloudWatch Dashboard / Alarm Screenshot (CPU metrics / alarm)
 PM2 & Nginx Terminal Screenshot (both safekart & safekart-admin online)
 /health JSON Screenshot (http://52.64.185.69/health)
 Live Storefront Screenshots (Homepage, Product Detail, Cart, Order Confirmation)
 Admin Dashboard Screenshot (http://52.64.185.69:8080)
 GitHub Repository Screenshot (https://github.com/dawoodmubeen/safekart)
 Security Check: Confirm no AWS access keys, secret keys, passwords, or .pem file contents appear in any screenshot or the report.
