# Lightkey Patch Sheet

Convert Lightkey show files (.lk / .plist) into DMX patch sheets.

## Web App

A client-side web app that parses Lightkey's binary plist (NSKeyedArchive) format entirely in the browser. No server-side processing needed.

**Features:**
- Drag & drop or file picker for .lk/.plist files
- Binary plist parsing in pure JavaScript (no dependencies)
- Displays patch sheet as a sortable table
- CSV download and clipboard copy
- Dark theme, responsive

### Development

```bash
npm install
npm run dev     # wrangler dev server
npm run deploy  # deploy to Cloudflare Workers
```

### Structure

```
public/          # Static files served by CF Workers
  index.html     # Main page
  style.css      # Dark theme styles
  bplist.js      # Binary plist parser (pure JS, no deps)
  app.js         # Lightkey NSKeyedArchive parser + UI
src/index.ts     # CF Worker (serves static assets from KV)
wrangler.jsonc   # Cloudflare Workers config
```

## CLI Tool

```bash
python3 lightkey2csv.py <show_file> [output.csv]
```

Requires Python 3.x (uses built-in `plistlib`).
