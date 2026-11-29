# ShopSense — AI-Powered Inventory & Hyperlocal Promo Assistant

ShopSense is a lightweight, accessible, full-stack web application built for independent local shops (neighborhood grocery stores, bakeries, pharmacies, and boutiques) to convert daily stock tracking into automated inventory triage and ready-to-share hyperlocal promotions.

## Core Capabilities

1. **Inventory Input & Strict Client/Server Validation**
   - Single-item entry form and multi-line structured text-paste import (`Item Name, Quantity, Unit Price, Expiry/Restock Date`).
   - Enforces client- and server-side validation to reject negative quantities/prices, reject malformed or impossible calendar dates (e.g. `2026-02-30`), sanitize HTML/script injection, and prevent CSV formula injection.
   - Persists inventory and store profile in SQLite (`node:sqlite`).

2. **AI-Driven Stock Triage**
   - Automatically classifies inventory into:
     - **Urgent Clearance**: Items approaching expiry or carrying excessive stock levels.
     - **Restock Alerts**: Fast-moving or critical items at or below safety thresholds.
     - **Smart Bundling**: Slow-selling items automatically paired with the shop's highest-velocity popular items.
     - **Healthy Stock**: Balanced inventory levels.
   - Integrates with Google Gemini (`gemini-2.5-flash`) via `process.env.GEMINI_API_KEY` on the server with automatic deterministic fallback.

3. **Hyperlocal Promo Generator**
   - Generates concise, ready-to-copy promotions formatted for **WhatsApp Broadcasts** and **Printable In-Store Counter Signboards**.
   - Supports **English**, **Hindi (हिन्दी)**, and **Marathi (मराठी)** across **Friendly Neighborly**, **Urgent Clearance**, and **Regulars / VIP** tones.

4. **Accessible, Counter-Ready Web Interface**
   - Semantic HTML landmarks, ARIA labels and live announcements, keyboard navigation (`Escape` closes modals, visible focus outlines), and high-contrast typography.

---

## Local Development & Testing

```bash
npm install
npm test
npm run build
npm start
```

For development with hot reload:

```bash
# Terminal 1 (API server on port 8080)
npm run dev:server

# Terminal 2 (Vite client on port 5173 with /api proxy)
npm run dev:client
```

---

## Deploy to Google Cloud Run

ShopSense runs as a unified Express 5 + `node:sqlite` full-stack container (`Dockerfile`, `PORT=8080`, `SHOPSENSE_DB_PATH=/tmp/shopsense.db`). Static frontend hosts like Vercel only serve the Vite `dist/` bundle and return `404` on `/api/*` because the persistent Express server and on-disk SQLite (`node:sqlite`) require a container runtime.

Deploy directly from source to Google Cloud Run (using `--max-instances=1` so all requests share the same container SQLite database):

```bash
gcloud run deploy shopsense \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --max-instances=1 \
  --set-env-vars "SHOPSENSE_DB_PATH=/tmp/shopsense.db,GEMINI_API_KEY=your_key_if_available"
```

> **Note:** On Cloud Run, `/tmp/shopsense.db` is ephemeral across container restarts/redeploys and automatically seeds starter inventory if empty. For multi-instance scaling or durable cross-restart persistence, mount Cloud Storage / persistent volume or back `db.ts` with an external database.

---

## Submission Checklist Notes
- **Single-branch repository**: Push only the `main` branch (`git push -u origin main`) and submit the URL ending in `.git`.
- **Under 10 MB**: No datasets, media binaries, or build outputs are committed (`.gitignore` excludes `node_modules`, `dist`, `dist-server`, `data`).
- **No hardcoded secrets**: `GEMINI_API_KEY` is read strictly from server environment variables.
