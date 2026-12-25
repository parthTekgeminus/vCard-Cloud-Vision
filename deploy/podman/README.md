# BizScan IP-Address Deployment (Oracle Linux 8 + Podman)

Isolated single-pod deployment (`bizscan-pod`) for co-hosting alongside existing host services (such as C2M/Oracle/WebLogic) without modifying host Python (`3.6.8`), Node (`v10`), or C2M ports.

## Safety Guardrails
- Never stop, restart, or bind over existing C2M ports (`1521`, `1527`, `5500`, `5556`, `6500`, `6501`, `7001`, `7574`, `31657`, `31955`).
- Only mount subdirectories under `/opt/bizscan/` with Podman SELinux labels (`:Z`). Never pass `:Z` on `/etc` or system paths.
- Frontend builds default `VITE_API_URL=same-origin` so the browser calls `/api/*` on whichever IP address (`https://<SERVER_IP>`) served the page.

## 1. Pre-Flight & External Allowlists
```bash
# Confirm outbound public IP (allowlist in MongoDB Atlas Network Access & MSG91)
curl -s https://ifconfig.me && echo

# Confirm 80/443 are free
ss -tlnp | grep -E ':(80|443)\b' || echo "Ports 80 and 443 are free"

# Confirm image pulls succeed
podman pull docker.io/library/python:3.14-slim
```

## 2. Clone Repository & Prepare Secrets
```bash
mkdir -p /opt/bizscan/{repo,secrets,certs,acme/.well-known/acme-challenge,data/uploads}
chmod 700 /opt/bizscan/secrets /opt/bizscan/certs
chmod -R 755 /opt/bizscan/acme

git clone -b test https://github.com/parthTekgeminus/vCard-Cloud-Vision.git /opt/bizscan/repo
cp /opt/bizscan/repo/deploy/podman/backend.env.example /opt/bizscan/secrets/backend.env
chmod 600 /opt/bizscan/secrets/backend.env

# Copy your Google Cloud Vision service-account JSON and fill /opt/bizscan/secrets/backend.env
chmod 600 /opt/bizscan/secrets/luminous-span-462510-t3-9007fbb85038.json
```

## 3. Generate IP-SAN TLS Certificate (Required for HTTPS, Camera Capture & PWA)
Choose **Option A (Recommended for public IPs with port 80 reachable from the internet)** for browser-trusted HTTPS and PWA installation, or **Option B** only as a temporary self-signed bootstrap.

### Option A: Browser-Trusted Let's Encrypt Short-Lived IP Certificate (~6 days, auto-renews)
Let's Encrypt supports raw public IPv4 addresses via the `shortlived` profile + HTTP-01 validation on port `80` (make sure port `80` is open inbound and `bizscan-web` mounts `/opt/bizscan/acme`):

```bash
SERVER_IP="<SERVER_IP>"
curl -fsSL https://get.acme.sh | sh -s email=<YOUR_ADMIN_EMAIL>

# After bizscan-web is running with the updated nginx.ip.conf and /opt/bizscan/acme mount:
~/.acme.sh/acme.sh --issue --server letsencrypt \
  -d "${SERVER_IP}" \
  -w /opt/bizscan/acme \
  --certificate-profile shortlived \
  --days 3

~/.acme.sh/acme.sh --install-cert -d "${SERVER_IP}" \
  --key-file /opt/bizscan/certs/privkey.pem \
  --fullchain-file /opt/bizscan/certs/fullchain.pem \
  --reloadcmd "chmod 600 /opt/bizscan/certs/privkey.pem && podman exec bizscan-web nginx -s reload"
```

### Option B: Self-Signed IP-SAN Certificate (Bootstrap / Firewalled Hosts Only)
Modern browsers reject duplicate X.509 extensions (which OpenSSL 1.1.1k on Oracle Linux 8 emits if `-addext "basicConstraints=..."` is mixed with `/etc/pki/tls/openssl.cnf` `[v3_ca]`) and cap validity under 398 days. Use a standalone config file instead (`-days 365`):

```bash
SERVER_IP="<SERVER_IP>"
cat > /opt/bizscan/certs/openssl-ip.cnf <<EOF
[req]
default_bits       = 2048
prompt             = no
default_md         = sha256
distinguished_name = dn
x509_extensions    = v3_req

[dn]
CN = ${SERVER_IP}

[v3_req]
basicConstraints     = critical, CA:FALSE
keyUsage             = critical, digitalSignature, keyEncipherment
extendedKeyUsage     = serverAuth
subjectKeyIdentifier = hash
subjectAltName       = @alt_names

[alt_names]
IP.1 = ${SERVER_IP}
IP.2 = 127.0.0.1
EOF

openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout /opt/bizscan/certs/privkey.pem \
  -out /opt/bizscan/certs/fullchain.pem \
  -config /opt/bizscan/certs/openssl-ip.cnf \
  -extensions v3_req
chmod 600 /opt/bizscan/certs/privkey.pem
```

> **Note on browser trust for camera scanning & PWA install:** With this valid self-signed IP cert, Chrome shows `NET::ERR_CERT_AUTHORITY_INVALID` with **Advanced → Proceed to `<SERVER_IP>` (unsafe)**, allowing login and gallery/file uploads. Live `getUserMedia` camera prompts and PWA `sw.js` installation still require trusting the cert (or an internal `mkcert` root CA) on client devices.

## 4. Build Images & Start `bizscan-pod`
```bash
podman build -t bizscan-backend:latest \
  -f /opt/bizscan/repo/deploy/podman/Containerfile.backend \
  /opt/bizscan/repo/backend

podman build -t bizscan-web:latest \
  --build-arg VITE_API_URL=same-origin \
  -f /opt/bizscan/repo/deploy/podman/Containerfile.frontend \
  /opt/bizscan/repo/frontend

# Bind to a specific IP with -p ${SERVER_IP}:80:80 -p ${SERVER_IP}:443:443, or 0.0.0.0 for all server IPs:
podman pod create --name bizscan-pod -p 80:80 -p 443:443

podman run -d --name bizscan-backend --pod bizscan-pod \
  --restart=always \
  --replace \
  --memory=2g --cpus=2 \
  -v /opt/bizscan/secrets/backend.env:/app/.env:ro,Z \
  -v /opt/bizscan/secrets/luminous-span-462510-t3-9007fbb85038.json:/app/secrets/luminous-span-462510-t3-9007fbb85038.json:ro,Z \
  -v /opt/bizscan/data/uploads:/app/uploads:Z \
  bizscan-backend:latest

podman run -d --name bizscan-inngest --pod bizscan-pod \
  --restart=always \
  --replace \
  --memory=512m --cpus=1 \
  docker.io/inngest/inngest \
  inngest dev --no-discovery -u http://127.0.0.1:8000/api/inngest

podman run -d --name bizscan-web --pod bizscan-pod \
  --restart=always \
  --replace \
  --memory=256m --cpus=1 \
  -v /opt/bizscan/repo/deploy/podman/nginx.ip.conf:/etc/nginx/conf.d/default.conf:ro,Z \
  -v /opt/bizscan/certs:/etc/nginx/certs:ro,Z \
  -v /opt/bizscan/acme:/usr/share/nginx/acme:ro,Z \
  bizscan-web:latest
```

## 5. Persist Pod Across Server Reboots (Oracle Linux 8 / Podman 4.9)
```bash
cd /etc/systemd/system
podman generate systemd --new --files --name bizscan-pod
podman pod stop bizscan-pod && podman pod rm bizscan-pod
systemctl daemon-reload
systemctl enable --now pod-bizscan-pod.service
```

## 6. To check live logs in a Podman container,run 
```bash
podman logs -f <container_name_or_id>.
```
**The -f (or --follow) flag streams new log output in real time as it is generated.**

Useful Variations

- Show only recent lines before streaming:
```bash
podman logs -f --tail 50 <container_name_or_id>
```

- Include timestamps:
```bash
podman logs -f -t <container_name_or_id>
```

- Stream logs from a specific time window (e.g., last 10 minutes):
```bash
podman logs -f --since 10m <container_name_or_id>
```

- Stream logs for all containers in a pod:
```bash
podman pod logs -f <pod_name_or_id>
```

## 7. Verify Health & Endpoints
```bash
podman pod ps
podman ps --pod
podman logs --tail 50 bizscan-backend

curl -sk -o /dev/null -w "site:       %{http_code}\n" https://127.0.0.1/
curl -sk -o /dev/null -w "login SPA:  %{http_code}\n" https://127.0.0.1/login
curl -sk -o /dev/null -w "auth guard: %{http_code}\n" https://127.0.0.1/api/auth/me
curl -sk -o /dev/null -w "no schema:  %{http_code}\n" https://127.0.0.1/openapi.json
curl -sk https://127.0.0.1/api/health
```
