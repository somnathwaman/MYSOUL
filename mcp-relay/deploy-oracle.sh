#!/usr/bin/env bash
set -euo pipefail

# One-command Oracle VPS (Ubuntu 22.04/24.04 ARM64 or x86_64) installer for MYSOUL mcp-relay.
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/somnathwaman/MYSOUL/main/mcp-relay/deploy-oracle.sh | bash -s -- 137.23.45.234
# Or locally inside the repo:
#   bash deploy-oracle.sh 137.23.45.234

VPS_IP="${1:-}"
REPO_URL="https://github.com/somnathwaman/MYSOUL.git"
REPO_DIR="$HOME/MYSOUL"

echo "=== MYSOUL Oracle VPS Deploy ==="

if [ -z "$VPS_IP" ]; then
  VPS_IP="$(curl -fsSL https://ifconfig.me || curl -fsSL https://api.ipify.org || true)"
fi
if [ -z "$VPS_IP" ]; then
  echo "ERROR: Could not detect public IP. Pass it as an argument: bash deploy-oracle.sh <ORACLE_IP>"
  exit 1
fi
VPS_DOMAIN="${VPS_IP}.sslip.io"
echo "Target domain: https://${VPS_DOMAIN}"

echo "[1/5] Installing base packages (git, curl, openssl)..."
sudo apt-get update -qq
DEBIAN_FRONTEND=noninteractive sudo apt-get install -y -qq git curl ca-certificates openssl

echo "[2/5] Opening TCP ports 80 and 443 in OS firewall..."
if command -v iptables >/dev/null 2>&1; then
  sudo iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 1 -p tcp --dport 80 -j ACCEPT
  sudo iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 1 -p tcp --dport 443 -j ACCEPT
  if command -v netfilter-persistent >/dev/null 2>&1; then
    sudo netfilter-persistent save >/dev/null 2>&1 || true
  fi
fi
if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q "Status: active"; then
  sudo ufw allow 80/tcp >/dev/null
  sudo ufw allow 443/tcp >/dev/null
fi

echo "[3/5] Installing Docker (if missing)..."
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
fi
sudo systemctl enable --now docker >/dev/null 2>&1 || true

echo "[4/5] Fetching MYSOUL repository..."
if [ -d "$REPO_DIR/.git" ]; then
  git -C "$REPO_DIR" pull --ff-only
else
  git clone "$REPO_URL" "$REPO_DIR"
fi

cd "$REPO_DIR/mcp-relay"

if [ ! -f .env ]; then
  API_KEY="$(openssl rand -hex 24)"
  cat > .env <<EOF
VPS_DOMAIN=${VPS_DOMAIN}
API_KEY=${API_KEY}
EOF
  echo "Created .env with new API_KEY."
else
  echo "Keeping existing .env file."
  API_KEY="$(grep '^API_KEY=' .env | cut -d= -f2-)"
  VPS_DOMAIN="$(grep '^VPS_DOMAIN=' .env | cut -d= -f2-)"
fi

echo "[5/5] Building and starting mcp-relay + Caddy auto-HTTPS..."
sudo docker compose up -d --build

sleep 3
echo ""
echo "============================================================"
echo "MYSOUL Relay is UP (make sure TCP 80 & 443 are open in OCI VCN Security List!)"
echo "------------------------------------------------------------"
echo "Dashboard URL : https://${VPS_DOMAIN}/dashboard"
echo "MCP Endpoint  : https://${VPS_DOMAIN}/mcp"
echo "REST API      : https://${VPS_DOMAIN}/api/tools"
echo "Phone App URL : https://${VPS_DOMAIN}"
echo "API_KEY       : ${API_KEY}"
echo "------------------------------------------------------------"
echo "Antigravity ~/.gemini/config/mcp_config.json snippet:"
cat <<EOF
{
  "mcpServers": {
    "mysoul-phone": {
      "serverUrl": "https://${VPS_DOMAIN}/mcp",
      "headers": {
        "Authorization": "Bearer ${API_KEY}"
      }
    }
  }
}
EOF
echo "============================================================"
echo "Check health: curl https://${VPS_DOMAIN}/health"
echo "View logs   : cd $REPO_DIR/mcp-relay && sudo docker compose logs -f"
