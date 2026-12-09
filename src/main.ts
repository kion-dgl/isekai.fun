import './style.css';
import { GameEngine } from './game/GameEngine';
import { HudController } from './ui/HudController';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const speedlinesCanvas = document.getElementById('speedlines-canvas') as HTMLCanvasElement;

let hud: HudController;

const engine = new GameEngine(canvas, speedlinesCanvas, {
  onTelemetry: (snap) => hud.onTelemetry(snap),
  onIsekai: (ev) => hud.onIsekai(ev),
  onStageAdvance: (stage, timeAddedSec, checkpointBonus) =>
    hud.onStageAdvance(stage, timeAddedSec, checkpointBonus),
  onCliffFallStart: (spot) => hud.onCliffFallStart(spot),
  onRunComplete: (summary) => hud.onRunComplete(summary),
  onQuickRestartRequest: () => hud.quickRestart(),
});

hud = new HudController(engine);
