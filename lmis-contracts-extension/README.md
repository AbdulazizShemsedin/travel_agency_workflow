# Ethio-LMIS Contracts Collector (Manifest V3)

Dedicated browser extension for scanning Ethiopian LMIS `Contracts` tables and preparing structured batches for **Import Issued Records from LMIS** in the Travel Agency workflow system.

*(Separate from `travel-agency-extension/` ("Travel Agency Assistant"), which remains strictly for candidate selection and form autofill.)*

## Build

```bash
cd lmis-contracts-extension
node generate_icons.mjs
npm run typecheck
npm run build
```

## Load in Chrome / Edge

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `lmis-contracts-extension/dist`.
