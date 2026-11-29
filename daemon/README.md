# SM Panel Remote Compute Daemon (`zkdaemon`)

`zkdaemon` connects **outbound** to SM Panel over an authenticated WebSocket (`/daemon` namespace). It never opens a listening port and requires zero inbound firewall rules, port forwarding, or reverse proxies—making it work seamlessly behind NAT, on home connections, inside GitHub Codespaces, or on locked-down cloud VMs.

## Quick Automated Install (Recommended)

Copy the one-line command generated on **Admin → Nodes** when creating a node, or run inside the unzipped daemon bundle:

```bash
sudo bash install.sh <zkn_token> <https://your-panel-url>
```

## Manual Run (Zero Build Step)

Requires **Node.js v20+**:

```bash
node . --token zkn_xxx --panel https://panel.example.com
```

Or via environment variables:

```bash
ZK_PANEL_URL="https://panel.example.com" ZK_TOKEN="zkn_xxx" node index.js
```

## Configuration File

`config.json` (mode `0600`) next to `index.js`:

```json
{
  "panelUrl": "https://panel.example.com",
  "token": "zkn_...",
  "dataDir": "./servers"
}
```
