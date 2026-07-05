# Longbridge Sidecar for n8n (Zeabur)

Tiny HTTP service wrapping the official `longbridge` SDK so n8n can fetch
market data with a plain HTTP call (no Code-node sandbox restrictions).

## Deploy on Zeabur (same project as your n8n service)
1. Push this folder to a GitHub repo.
2. Zeabur -> your project -> Add Service -> Git -> select the repo.
   Zeabur detects the Dockerfile and builds it.
3. On THIS service, add Variables:
   - LONGBRIDGE_APP_KEY
   - LONGBRIDGE_APP_SECRET
   - LONGBRIDGE_ACCESS_TOKEN
   (You can now remove these + NODE_FUNCTION_ALLOW_EXTERNAL from the n8n service.)
4. Note the service name (e.g. `longbridge-sidecar`). Inside the project's
   private network it is reachable at:
       http://<service-name>.zeabur.internal:8080
5. In the n8n workflow, open the "Longbridge Market Data" node and make sure
   SIDECAR_URL at the top matches that hostname/port.

## Test
Temporarily expose a public domain on the service (or use n8n) and hit:
   /healthz               -> "ok"
   /market-data?symbol=PANW.US
Errors come back as HTTP 200 with `ok: false` and the reason inside
`market_data` (fail-soft by design).

## Notes
- Access Token expires ~every 3 months: reset at open.longbridge.com User Center.
- Symbols use Longbridge format: AAPL.US, 700.HK (n8n adds the suffix).
- Rate limit ~10 req/sec; the SDK self-throttles quote calls.
