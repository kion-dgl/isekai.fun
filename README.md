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

## Deploy to Cloudflare Pages (`isekai.meme`)

### Option 1: GitHub Actions (`.github/workflows/deploy.yml`)
1. Create a Cloudflare Pages project named `isekai-meme` and attach your custom domain `isekai.meme`.
2. Add two repository secrets in GitHub (**Settings → Secrets and variables → Actions**):
   - `CLOUDFLARE_API_TOKEN` (API token with **Cloudflare Pages: Edit** permission)
   - `CLOUDFLARE_ACCOUNT_ID` (from your Cloudflare dashboard sidebar)
3. Every push to `main` automatically builds and deploys `dist/` to Cloudflare Pages.

### Option 2: Native Cloudflare Pages Git Integration
1. In Cloudflare Dashboard → **Workers & Pages → Create → Pages → Connect to Git**.
2. Select `kion-dgl/isekai.fun`, branch `main`, build command `npm run build`, output directory `dist`.
3. Attach custom domain `isekai.meme` under **Custom domains**.
