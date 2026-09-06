#!/bin/bash
set -e

# Update and install system dependencies
sudo apt-get update
sudo apt-get upgrade -y
sudo apt-get install -y python3-pip python3-venv nginx certbot python3-certbot-nginx git libgl1-mesa-glx

# Create application directory
sudo mkdir -p /var/www/vcard-backend
sudo chown -R ubuntu:ubuntu /var/www/vcard-backend

echo "System dependencies installed."
echo "Next steps:"
echo "1. Clone or copy your backend code into /var/www/vcard-backend"
echo "2. cd /var/www/vcard-backend && python3 -m venv venv"
echo "3. source venv/bin/activate && pip install -r requirements.txt"
echo "4. Copy your .env and Google Vision JSON credentials into /var/www/vcard-backend"
echo "5. sudo cp deploy/systemd/vcard-backend.service /etc/systemd/system/"
echo "6. sudo systemctl enable --now vcard-backend"
echo "7. sudo cp deploy/nginx/vcard-backend.conf /etc/nginx/sites-available/"
echo "8. sudo ln -s /etc/nginx/sites-available/vcard-backend.conf /etc/nginx/sites-enabled/"
echo "9. sudo nginx -t && sudo systemctl reload nginx"
echo "10. sudo certbot --nginx -d bizscan-api.jsgbiznetwork.com -d bizscan.jsgbiznetwork.com -d vcard-api.jsgbiznetwork.com -d vcard.jsgbiznetwork.com"
