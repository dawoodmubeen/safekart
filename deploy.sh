#!/usr/bin/env bash
set -euo pipefail

git pull origin main
npm ci --omit=dev
pm2 restart ecosystem.config.js --update-env
