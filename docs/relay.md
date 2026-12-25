# Self-Hosting a Relay for AKOS Alpine Linux Networking

Browsers cannot open raw TCP, UDP, or ICMP sockets directly, so `v86`'s VirtIO network card routes Ethernet frames over a WebSocket/Wisp relay (`net_device`). Public relays (`wisps://wisp.mercurywork.shop/v86/` and `wss://relay.widgetry.org/`) are convenient for demos, but they may rate-limit or experience downtime.

## Option 1: Local / Self-Hosted Websockproxy (Fastest)

Run the official lightweight relay from [`copy/v86`](https://github.com/copy/v86) on your own server or workstation:

```bash
git clone https://github.com/humphd/websockproxy.git
cd websockproxy
npm install
node index.js --port 8080
```

Then in AKOS:
1. Open **Terminal → Alpine Linux** (before booting, or click **Stop**).
2. Under **Network Backend (`net_device`)**, select **Custom Relay URL…**.
3. Enter `ws://localhost:8080/` (local) or `wss://relay.yourdomain.com/` (deployed over HTTPS).
4. Click **Check Relay** and boot Alpine Linux 3.25.

## Option 2: TLS Reverse Proxy (Caddy)

Deployed HTTPS sites (like Vercel) require `wss://` or `wisps://` (mixed-content blocks `ws://`). With [Caddy](https://caddyserver.com/):

```caddyfile
relay.yourdomain.com {
    reverse_proxy 127.0.0.1:8080
}
```

## Security & Limits
- Do **not** transmit sensitive passwords, tokens, or SSH keys through public relays.
- Raw `ping` (ICMP) is not forwarded over browser HTTP/WebSocket relays; verify connectivity with `apk update` or `curl -I https://dl-cdn.alpinelinux.org`.
- For private LAN testing or offline work, select **Offline** in the Network Backend dropdown.
