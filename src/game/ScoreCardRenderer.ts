import { RunSummary } from '../types';

export interface ScoreCardContext {
  summary: RunSummary;
  isPersonalBest: boolean;
  previousBestScore: number | null;
  playerHandle?: string;
  playerAvatarUrl?: string | null;
  globalRank?: number;
  totalPlayers?: number;
}

export interface RenderedScoreCard {
  blob: Blob;
  url: string;
}

const CARD_W = 1200;
const CARD_H = 675;

/**
 * Renders a razor-sharp 1200x675 (16:9) visual X Score Card PNG in <80ms
 * ready to preview inline, copy to clipboard (Cmd+V straight into X!), or download.
 */
export async function renderScoreCardPng(ctxInfo: ScoreCardContext): Promise<RenderedScoreCard> {
  const { summary, isPersonalBest, playerHandle, playerAvatarUrl, globalRank, totalPlayers } = ctxInfo;
  const isClear = summary.outcome === 'cleared';

  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d')!;

  // Load Goddess art (on Clear), player avatar, and up to 3 moot avatars in parallel!
  const uniqueMoots = Array.from(
    new Map(summary.events.map((e) => [e.moot.handle.toLowerCase(), e.moot])).values()
  ).slice(0, 3);

  const [goddessImg, playerImg, ...mootImgs] = await Promise.all([
    isClear ? loadImageSafe('/img/goddess.jpg') : Promise.resolve(null),
    playerAvatarUrl ? loadImageSafe(`/api/avatar?url=${encodeURIComponent(playerAvatarUrl)}`) : Promise.resolve(null),
    ...uniqueMoots.map((m) => (m.avatarUrl ? loadImageSafe(m.avatarUrl) : Promise.resolve(null))),
  ]);

  // 1. Background
  if (isClear && goddessImg) {
    ctx.drawImage(goddessImg, 0, 0, CARD_W, CARD_H);
    const scrim = ctx.createLinearGradient(0, 0, CARD_W, 0);
    scrim.addColorStop(0.0, 'rgba(10, 12, 30, 0.14)');
    scrim.addColorStop(0.38, 'rgba(10, 12, 30, 0.72)');
    scrim.addColorStop(0.75, 'rgba(8, 11, 26, 0.92)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, CARD_W, CARD_H);
  } else {
    const bg = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
    bg.addColorStop(0, '#121836');
    bg.addColorStop(0.55, '#2b123d');
    bg.addColorStop(1, '#090d1c');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, CARD_W, CARD_H);

    // Subtle manga diagonal speedlines
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.09)';
    ctx.lineWidth = 3;
    for (let i = -200; i < CARD_W + 200; i += 44) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i - 180, CARD_H);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Outer arcade frame border
  ctx.strokeStyle = isClear ? '#ffd13b' : '#ff2a55';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, CARD_W - 8, CARD_H - 8);

  // Content panel bounds (shifted right on Clear so the Goddess shines clearly on the left!)
  const panelX = isClear && goddessImg ? 450 : 54;
  const panelW = CARD_W - panelX - 48;

  // 2. Top Eyebrow + NEW PERSONAL BEST Ribbon
  ctx.textAlign = 'left';
  ctx.fillStyle = '#00e5ff';
  ctx.font = '900 18px system-ui, sans-serif';
  ctx.fillText('TRUCK-KUN: ISEKAI STAGE  •  isekai.meme', panelX, 56);

  if (isPersonalBest) {
    const badgeW = 285;
    const bx = panelX + panelW - badgeW;
    ctx.fillStyle = '#ffd13b';
    ctx.beginPath();
    ctx.roundRect(bx, 28, badgeW, 38, 999);
    ctx.fill();
    ctx.fillStyle = '#140e02';
    ctx.font = 'italic 900 17px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('🔥 NEW PERSONAL BEST!', bx + badgeW / 2, 53);
    ctx.textAlign = 'left';
  }

  // 3. Status Stamp + Headline + Grade Box
  const stampText = isClear ? 'CLEAR' : 'FAIL';
  ctx.fillStyle = isClear ? '#ffd13b' : '#ff2a55';
  ctx.beginPath();
  ctx.roundRect(panelX, 82, 134, 46, 10);
  ctx.fill();
  ctx.fillStyle = isClear ? '#150f03' : '#ffffff';
  ctx.font = 'italic 900 28px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(stampText, panelX + 67, 114);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 900 44px system-ui, sans-serif';
  ctx.fillText(isClear ? 'ALL 4 STAGES CLEARED!' : 'MISSION FAILED', panelX + 150, 120);

  // Grade Box (top-right inside panel)
  const gx = panelX + panelW - 104;
  const gy = 80;
  ctx.fillStyle = 'rgba(255, 209, 59, 0.14)';
  ctx.beginPath();
  ctx.roundRect(gx, gy, 104, 106, 14);
  ctx.fill();
  ctx.strokeStyle = '#ffd13b';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#00e5ff';
  ctx.font = '900 14px system-ui, sans-serif';
  ctx.fillText('RANK', gx + 52, gy + 24);
  ctx.fillStyle = '#ffd13b';
  ctx.font = 'italic 900 58px system-ui, sans-serif';
  ctx.fillText(summary.grade, gx + 52, gy + 84);

  // 4. Player Identity + Global Ranking Badge
  ctx.textAlign = 'left';
  let identityX = panelX;
  if (playerImg) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(identityX + 22, 162, 22, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(playerImg, identityX, 140, 44, 44);
    ctx.restore();
    ctx.strokeStyle = '#00e5ff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(identityX + 22, 162, 22, 0, Math.PI * 2);
    ctx.stroke();
    identityX += 54;
  }

  const whoLabel = playerHandle ? `@${playerHandle}` : `${summary.stageLabel} (${summary.stageNumber}/4)`;
  ctx.fillStyle = '#d6e8ff';
  ctx.font = '800 24px system-ui, sans-serif';
  ctx.fillText(whoLabel, identityX, 170);

  if (globalRank && totalPlayers) {
    const tierText =
      globalRank === 1
        ? `👑 #1 OF ${totalPlayers} GLOBAL`
        : globalRank <= 3
          ? `👑 TOP 3 (#${globalRank} OF ${totalPlayers})`
          : globalRank <= 10
            ? `🔥 TOP 10 (#${globalRank} OF ${totalPlayers})`
            : globalRank <= 100
              ? `⚡ TOP 100 (#${globalRank} OF ${totalPlayers})`
              : `#${globalRank} OF ${totalPlayers} GLOBAL`;
    ctx.fillStyle = '#ffd13b';
    ctx.font = '900 22px system-ui, sans-serif';
    ctx.fillText(tierText, panelX, 212);
  } else {
    ctx.fillStyle = '#93a4c7';
    ctx.font = '700 20px system-ui, sans-serif';
    ctx.fillText(`${summary.stageLabel} (${summary.stageNumber}/4 • ${summary.progressPct}%)`, panelX, 212);
  }

  // 5. Giant Total Score
  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 900 84px system-ui, sans-serif';
  ctx.fillText(`${summary.score.toLocaleString()}`, panelX, 304);
  const scoreWidth = ctx.measureText(`${summary.score.toLocaleString()}`).width;
  ctx.fillStyle = '#00e5ff';
  ctx.font = 'italic 900 30px system-ui, sans-serif';
  ctx.fillText('PTS', panelX + scoreWidth + 12, 300);

  // 6. 4 Clean Stat Pills showing exact point contributions
  const bd = summary.breakdown;
  const stats = [
    { label: 'MOOTS', val: `${summary.isekaiCount}`, pts: `+${bd.mootPoints.toLocaleString()}` },
    { label: 'DRIFT', val: `${summary.driftSeconds}s`, pts: `+${bd.driftPoints.toLocaleString()}` },
    { label: 'TOP SPEED', val: `${summary.topSpeedKmh} km/h`, pts: `+${bd.speedBonus.toLocaleString()}` },
    { label: 'TIME', val: `${summary.timeElapsedSec}s`, pts: `+${(bd.timeBonus + bd.clearBonus).toLocaleString()}` },
  ];

  const gap = 12;
  const pillW = (panelW - gap * 3) / 4;
  stats.forEach((st, i) => {
    const sx = panelX + i * (pillW + gap);
    const sy = 336;
    ctx.fillStyle = 'rgba(8, 12, 28, 0.84)';
    ctx.beginPath();
    ctx.roundRect(sx, sy, pillW, 110, 12);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#93a4c7';
    ctx.font = '900 13px system-ui, sans-serif';
    ctx.fillText(st.label, sx + 12, sy + 26);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'italic 900 28px system-ui, sans-serif';
    ctx.fillText(st.val, sx + 12, sy + 64);

    ctx.fillStyle = '#00e5ff';
    ctx.font = '800 14px system-ui, sans-serif';
    ctx.fillText(st.pts, sx + 12, sy + 92);
  });

  // 7. Moots Isekai'd Strip (with real X PFPs!)
  const mootBarY = 470;
  ctx.fillStyle = 'rgba(8, 12, 28, 0.78)';
  ctx.beginPath();
  ctx.roundRect(panelX, mootBarY, panelW, 82, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 42, 133, 0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#ff6fb0';
  ctx.font = '900 13px system-ui, sans-serif';
  ctx.fillText('LOVINGLY SENT TO ANOTHER WORLD:', panelX + 16, mootBarY + 24);

  if (uniqueMoots.length === 0) {
    ctx.fillStyle = '#93a4c7';
    ctx.font = 'italic 700 18px system-ui, sans-serif';
    ctx.fillText('Zero moots hit — merciful touge run!', panelX + 16, mootBarY + 58);
  } else {
    let mx = panelX + 16;
    uniqueMoots.forEach((m, idx) => {
      const img = mootImgs[idx];
      if (img) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(mx + 16, mootBarY + 54, 16, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(img, mx, mootBarY + 38, 32, 32);
        ctx.restore();
        ctx.strokeStyle = m.accentColor;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(mx + 16, mootBarY + 54, 16, 0, Math.PI * 2);
        ctx.stroke();
        mx += 40;
      }
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 19px system-ui, sans-serif';
      const label = m.handle.length > 15 ? `${m.handle.slice(0, 14)}…` : m.handle;
      ctx.fillText(label, mx, mootBarY + 61);
      mx += ctx.measureText(label).width + 20;
    });
  }

  // 8. Bottom Viral CTA Bar
  const footY = 574;
  const footGrad = ctx.createLinearGradient(panelX, footY, panelX + panelW, footY);
  footGrad.addColorStop(0, '#ff2a85');
  footGrad.addColorStop(1, '#7a2bff');
  ctx.fillStyle = footGrad;
  ctx.beginPath();
  ctx.roundRect(panelX, footY, panelW, 56, 12);
  ctx.fill();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'italic 900 26px system-ui, sans-serif';
  ctx.fillText('BEAT MY SCORE & CLAIM THE CROWN  👉  isekai.meme', panelX + panelW / 2, footY + 37);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Failed to render score card'))), 'image/png');
  });

  return {
    blob,
    url: URL.createObjectURL(blob),
  };
}

function loadImageSafe(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
