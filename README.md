# Safekart (SafetStores)

E-commerce web application built for Pakistan with Node.js 20, Express, EJS, SQLite (`better-sqlite3`), AWS S3, and AWS CloudWatch.

## Local Setup

```bash
npm install
cp .env.example .env
# Edit .env with your local settings
npm run seed
npm start
```

Visit `http://localhost:3000`.

## AWS EC2 Deployment

1. **S3 Bucket**: Create a private S3 bucket in your target region.
2. **IAM Role**: Attach an IAM Role to your EC2 instance with `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` on `arn:aws:s3:::<S3_BUCKET_NAME>/*`, plus `cloudwatch:PutMetricData`.
3. **Environment**: Copy `.env.example` to `.env` and fill in `SESSION_SECRET`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `AWS_REGION`, `S3_BUCKET_NAME`, `CLOUDWATCH_ENABLED=true`, and your JazzCash/Easypaisa/Bank details.
4. **Nginx & PM2**:
   - Copy `nginx.conf` to `/etc/nginx/sites-available/safekart` and enable it.
   - Start with `pm2 start ecosystem.config.js`.
   - Use `./deploy.sh` for future updates.

## CloudWatch Agent on EC2 (Memory Metrics)

```bash
sudo yum install -y amazon-cloudwatch-agent
sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-config-wizard
sudo systemctl enable amazon-cloudwatch-agent
sudo systemctl start amazon-cloudwatch-agent
```
