#!/bin/bash
set -e

echo "Building frontend for Test..."
cd frontend
# Use Vite's built-in mode flag to load .env.test variables
npm run build -- --mode test

echo "Syncing to S3 bucket community-genai-test..."
aws s3 sync dist/ s3://community-genai-test/public/vcard/ --delete --exclude "business-logos/*"

echo "Invalidating CloudFront distribution E19GCRSWKDVVVS..."
aws cloudfront create-invalidation --distribution-id E19GCRSWKDVVVS --paths "/public/vcard/*"

echo "Test deployment complete!"
