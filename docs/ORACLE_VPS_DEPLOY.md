# Oracle VPS Deployment Guide (`mcp-relay`)

## 1. Open Ports on Oracle Cloud
Make sure **TCP 80** and **TCP 443** are open in **both**:
1. **Oracle Cloud Console → VCN → Security Lists** (Ingress Rules for `0.0.0.0/0` on ports `80` and `443`)
2. **VPS OS firewall** (Ubuntu `ufw` or `iptables`):
   ```bash
   sudo iptables -I INPUT -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save || true
   ```

## 2. Clone & Configure
```bash
git clone https://github.com/somnathwaman/MYSOUL.git
cd MYSOUL/mcp-relay
cp .env.example .env
```

Edit `.env`:
```env
VPS_DOMAIN=<YOUR_ORACLE_IP>.sslip.io
API_KEY=<generate with: openssl rand -hex 24>
```
*(You can replace `<YOUR_ORACLE_IP>.sslip.io` with your own domain later — Caddy handles TLS automatically.)*

## 3. Start Relay + Auto-HTTPS Caddy
```bash
docker compose up -d --build
docker compose logs -f
```

## 4. Verify
```bash
curl https://<YOUR_ORACLE_IP>.sslip.io/health
```
Expected: `{"ok":true,"phoneConnected":false,"uptimeSec":...}`

Open the live Web Dashboard:
`https://<YOUR_ORACLE_IP>.sslip.io/dashboard`
Unlock using your `API_KEY`.

## 5. Connect Multiple AI Systems
* **Antigravity / Claude / Cursor (MCP Streamable HTTP):**
  * URL: `https://<YOUR_ORACLE_IP>.sslip.io/mcp`
  * Header: `Authorization: Bearer <API_KEY>`
  * Or CLI: `agy mcp add mysoul-phone https://<YOUR_ORACLE_IP>.sslip.io/mcp --header "Authorization: Bearer <API_KEY>"`
* **REST API (n8n, Python, curl, webhooks):**
  * List tools: `GET https://<YOUR_ORACLE_IP>.sslip.io/api/tools`
  * Run tool: `POST https://<YOUR_ORACLE_IP>.sslip.io/api/tools/device_info`
  * Auth: `Authorization: Bearer <API_KEY>` (or `?token=<API_KEY>`)
