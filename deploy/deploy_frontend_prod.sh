#!/bin/bash
set -e

echo "Building frontend for Production..."
cd frontend
npm run build

echo "Syncing to S3 bucket community-genai..."
# We use --delete but exclude business-logos/ so we don't drop uploaded images
aws s3 sync dist/ s3://community-genai/public/vcard/ --delete --exclude "business-logos/*"

echo "Invalidating CloudFront distribution E24ZLMXW0CU26W..."
aws cloudfront create-invalidation --distribution-id E24ZLMXW0CU26W --paths "/public/vcard/*"

echo "Production deployment complete!"
