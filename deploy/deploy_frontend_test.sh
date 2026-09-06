#!/bin/bash
set -e
 
echo "Building frontend for Test..."
cd frontend
# Use Vite's built-in mode flag to load .env.test variables
npm run build -- --mode test
 
echo "Syncing to S3 bucket vcard-jsgbiznetwork..."
aws s3 sync dist/ s3://vcard-jsgbiznetwork/ --delete
 
echo "Invalidating CloudFront distribution EHWSX911XH2UH..."
aws cloudfront create-invalidation --distribution-id EHWSX911XH2UH --paths "/*"
 
echo "Test deployment complete!"
