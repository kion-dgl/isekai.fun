# TRUCK-KUN: ISEKAI STAGE (`isekai.meme`)

Initial D-inspired Three.js touge drift game where you drive Truck-kun across 4 escalating stages of Mt. Timeline and lovingly isekai your X moots.

## Local Development

```bash
npm install
npm run dev -- --host
```

## Optional Audio Drop-ins
- `public/audio/eurobeat.mp3` — bundled default Eurobeat track (players can also upload their own MP3/WAV from the start screen)
- `public/audio/wilhelm.mp3` — optional real Wilhelm scream audio clip for the 5% rare scream roll (uses formant synth fallback if omitted)

## Deploy to Cloudflare Workers (`isekai.meme`)

This project deploys as a Cloudflare Worker with Static Assets via `wrangler.jsonc` and `.github/workflows/deploy.yml`.

### Auto-deploy on Push to `main` (GitHub Actions)
1. Add two repository secrets in GitHub (**Settings → Secrets and variables → Actions**):
   - `CLOUDFLARE_API_TOKEN` (Cloudflare API token with **Workers Scripts: Edit** + **Zone / DNS** permissions)
   - `CLOUDFLARE_ACCOUNT_ID` (`87a8805ab173068072a78d2a18d036a6`)
2. Every push to `main` builds `dist/` and runs `wrangler deploy` automatically to `https://isekai.meme`.

### Manual CLI Deploy
```bash
npm run build && npx wrangler deploy
```
