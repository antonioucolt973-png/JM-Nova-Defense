/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Rocket, Shield, Target, Trophy, AlertTriangle, RefreshCw, Languages, LogIn } from 'lucide-react';

// --- Types ---

type GameState = 'START' | 'PLAYING' | 'WON' | 'LOST' | 'LEVEL_UP';
type Language = 'zh' | 'en';

interface Point {
  x: number;
  y: number;
}

interface EnemyMissile {
  id: number;
  start: Point;
  end: Point;
  current: Point;
  speed: number;
  targetIndex: number; // Index of city or battery
  targetType: 'city' | 'battery';
}

interface PlayerMissile {
  id: number;
  start: Point;
  target: Point;
  current: Point;
  speed: number;
  batteryIndex: number;
}

interface Explosion {
  id: number;
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  growing: boolean;
  color: string;
}

interface City {
  x: number;
  alive: boolean;
}

interface Battery {
  x: number;
  missiles: number;
  maxMissiles: number;
  alive: boolean;
}

// --- Constants ---

const WIN_SCORE_PER_LEVEL = 1000;
const CITY_COUNT = 6;
const BATTERY_CONFIG = [
  { xPercent: 0.1, max: 20 },
  { xPercent: 0.5, max: 40 },
  { xPercent: 0.9, max: 20 },
];

const TEXTS = {
  zh: {
    title: "JM 新星防御",
    start: "开始游戏",
    restart: "再玩一次",
    win: "任务成功！",
    lose: "防御失败",
    score: "得分",
    target: "目标: 1000",
    missiles: "导弹",
    instructions: "点击屏幕拦截敌方火箭。预判它们的路径！",
    successMsg: "你成功保卫了城市！",
    failMsg: "所有炮台已被摧毁。",
    level: "关卡",
    nextLevel: "进入下一关",
    login: "登录以开始",
    loginBtn: "使用 Google 登录",
  },
  en: {
    title: "JM Nova Defense",
    start: "Start Game",
    restart: "Play Again",
    win: "Mission Success!",
    lose: "Defense Failed",
    score: "Score",
    target: "Target: 1000",
    missiles: "Missiles",
    instructions: "Click screen to intercept rockets. Predict their path!",
    successMsg: "You successfully defended the cities!",
    failMsg: "All missile batteries destroyed.",
    level: "Level",
    nextLevel: "Next Level",
    login: "Login to Start",
    loginBtn: "Sign in with Google",
  }
};

// --- Audio Helper ---

const playExplosionSound = (level: number) => {
  const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
  const oscillator = audioCtx.createOscillator();
  const gainNode = audioCtx.createGain();

  oscillator.type = 'sawtooth';
  oscillator.frequency.setValueAtTime(150 - level * 10, audioCtx.currentTime);
  oscillator.frequency.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.5);

  gainNode.gain.setValueAtTime(0.3, audioCtx.currentTime);
  gainNode.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.5);

  oscillator.connect(gainNode);
  gainNode.connect(audioCtx.destination);

  oscillator.start();
  oscillator.stop(audioCtx.currentTime + 0.5);
};

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [gameState, setGameState] = useState<GameState>('START');
  const [lang, setLang] = useState<Language>('zh');
  const [score, setScore] = useState(0);
  const [level, setLevel] = useState(1);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });

  // Game Logic Refs
  const stateRef = useRef({
    enemies: [] as EnemyMissile[],
    playerMissiles: [] as PlayerMissile[],
    explosions: [] as Explosion[],
    cities: [] as City[],
    batteries: [] as Battery[],
    lastEnemySpawn: 0,
    enemySpawnRate: 2000, // ms
    nextId: 0,
    scoreInLevel: 0,
  });

  const t = TEXTS[lang];

  // --- Initialization ---

  const initGame = useCallback((isNewGame: boolean) => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    
    if (isNewGame) {
      const cities: City[] = [];
      const cityWidth = width / (CITY_COUNT + 4);
      for (let i = 0; i < CITY_COUNT; i++) {
        let x = i < 3 ? width * 0.2 + i * cityWidth : width * 0.6 + (i - 3) * cityWidth;
        cities.push({ x, alive: true });
      }
      stateRef.current.cities = cities;
      setScore(0);
      setLevel(1);
    }

    const batteries: Battery[] = BATTERY_CONFIG.map(cfg => ({
      x: width * cfg.xPercent,
      missiles: cfg.max,
      maxMissiles: cfg.max,
      alive: true,
    }));

    stateRef.current = {
      ...stateRef.current,
      enemies: [],
      playerMissiles: [],
      explosions: [],
      batteries,
      lastEnemySpawn: Date.now(),
      enemySpawnRate: Math.max(400, 2000 - (level * 200)),
      nextId: stateRef.current.nextId,
      scoreInLevel: 0,
    };
  }, [level]);

  useEffect(() => {
    const handleResize = () => {
      setDimensions({ width: window.innerWidth, height: window.innerHeight });
      if (gameState === 'START') initGame(true);
    };
    window.addEventListener('resize', handleResize);
    handleResize();
    return () => window.removeEventListener('resize', handleResize);
  }, [gameState, initGame]);

  // --- Game Loop ---

  useEffect(() => {
    if (gameState !== 'PLAYING') return;

    let animationFrameId: number;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const loop = () => {
      update();
      draw();
      animationFrameId = requestAnimationFrame(loop);
    };

    const update = () => {
      const now = Date.now();
      const { width, height } = dimensions;
      const state = stateRef.current;

      // Spawn Enemies
      if (now - state.lastEnemySpawn > state.enemySpawnRate) {
        const targetType = Math.random() > 0.3 ? 'city' : 'battery';
        let targetIndex = 0;
        let targetX = 0;

        const aliveCities = state.cities.filter(c => c.alive);
        const aliveBatteries = state.batteries.filter(b => b.alive);

        if (targetType === 'city' && aliveCities.length > 0) {
          const city = aliveCities[Math.floor(Math.random() * aliveCities.length)];
          targetIndex = state.cities.indexOf(city);
          targetX = city.x;
        } else if (aliveBatteries.length > 0) {
          const b = aliveBatteries[Math.floor(Math.random() * aliveBatteries.length)];
          targetIndex = state.batteries.indexOf(b);
          targetX = b.x;
        } else {
          // No targets left
          return;
        }

        state.enemies.push({
          id: state.nextId++,
          start: { x: Math.random() * width, y: 0 },
          end: { x: targetX, y: height - 40 },
          current: { x: Math.random() * width, y: 0 },
          speed: 1 + (level * 0.3) + (state.scoreInLevel / 1000),
          targetIndex,
          targetType: targetType as any,
        });
        state.lastEnemySpawn = now;
      }

      // Update Enemies
      state.enemies.forEach((enemy, index) => {
        const dx = enemy.end.x - enemy.start.x;
        const dy = enemy.end.y - enemy.start.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const vx = (dx / dist) * enemy.speed;
        const vy = (dy / dist) * enemy.speed;

        enemy.current.x += vx;
        enemy.current.y += vy;

        if (enemy.current.y >= enemy.end.y) {
          if (enemy.targetType === 'city') {
            state.cities[enemy.targetIndex].alive = false;
          } else {
            state.batteries[enemy.targetIndex].alive = false;
          }
          playExplosionSound(level);
          state.explosions.push({
            id: state.nextId++,
            x: enemy.current.x,
            y: enemy.current.y,
            radius: 2,
            maxRadius: 40,
            growing: true,
            color: '#ff4d4d'
          });
          state.enemies.splice(index, 1);
        }
      });

      // Update Player Missiles
      state.playerMissiles.forEach((m, index) => {
        const dx = m.target.x - m.start.x;
        const dy = m.target.y - m.start.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const vx = (dx / dist) * m.speed;
        const vy = (dy / dist) * m.speed;

        m.current.x += vx;
        m.current.y += vy;

        const distToTarget = Math.sqrt(Math.pow(m.target.x - m.current.x, 2) + Math.pow(m.target.y - m.current.y, 2));
        if (distToTarget < m.speed) {
          playExplosionSound(level);
          state.explosions.push({
            id: state.nextId++,
            x: m.target.x,
            y: m.target.y,
            radius: 2,
            maxRadius: 50 + (level * 10),
            growing: true,
            color: `hsl(${200 + level * 20}, 100%, 70%)`
          });
          state.playerMissiles.splice(index, 1);
        }
      });

      // Update Explosions
      state.explosions.forEach((exp, index) => {
        if (exp.growing) {
          exp.radius += 2;
          if (exp.radius >= exp.maxRadius) exp.growing = false;
        } else {
          exp.radius -= 1.5;
          if (exp.radius <= 0) state.explosions.splice(index, 1);
        }

        state.enemies.forEach((enemy, eIdx) => {
          const dist = Math.sqrt(Math.pow(enemy.current.x - exp.x, 2) + Math.pow(enemy.current.y - exp.y, 2));
          if (dist < exp.radius) {
            state.enemies.splice(eIdx, 1);
            state.scoreInLevel += 20;
            setScore(s => s + 20);
            
            if (state.scoreInLevel >= WIN_SCORE_PER_LEVEL) {
              setGameState('LEVEL_UP');
            }

            state.explosions.push({
              id: state.nextId++,
              x: enemy.current.x,
              y: enemy.current.y,
              radius: 2,
              maxRadius: 30,
              growing: true,
              color: '#fff'
            });
          }
        });
      });

      if (state.batteries.every(b => !b.alive)) {
        setGameState('LOST');
      }
    };

    const draw = () => {
      const { width, height } = dimensions;
      const state = stateRef.current;
      ctx.clearRect(0, 0, width, height);

      ctx.fillStyle = '#05050a';
      ctx.fillRect(0, 0, width, height);

      ctx.fillStyle = '#101020';
      ctx.fillRect(0, height - 40, width, 40);

      // Draw Enemies (No trails, 3x size = 6px)
      state.enemies.forEach(enemy => {
        ctx.fillStyle = '#ff4d4d';
        ctx.beginPath();
        ctx.arc(enemy.current.x, enemy.current.y, 6, 0, Math.PI * 2);
        ctx.fill();
        // Glow
        ctx.shadowBlur = 10;
        ctx.shadowColor = '#ff4d4d';
        ctx.stroke();
        ctx.shadowBlur = 0;
      });

      // Draw Player Missiles (No trails, 3x size = 6px)
      state.playerMissiles.forEach(m => {
        ctx.fillStyle = '#4d94ff';
        ctx.beginPath();
        ctx.arc(m.current.x, m.current.y, 6, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#4d94ff';
        ctx.beginPath();
        ctx.moveTo(m.target.x - 8, m.target.y - 8);
        ctx.lineTo(m.target.x + 8, m.target.y + 8);
        ctx.moveTo(m.target.x + 8, m.target.y - 8);
        ctx.lineTo(m.target.x - 8, m.target.y + 8);
        ctx.stroke();
      });

      // Draw Explosions
      state.explosions.forEach(exp => {
        const gradient = ctx.createRadialGradient(exp.x, exp.y, 0, exp.x, exp.y, exp.radius);
        gradient.addColorStop(0, '#fff');
        gradient.addColorStop(0.3, exp.color);
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = gradient;
        ctx.beginPath();
        ctx.arc(exp.x, exp.y, exp.radius, 0, Math.PI * 2);
        ctx.fill();
      });

      // Draw Cities
      state.cities.forEach(city => {
        if (city.alive) {
          ctx.fillStyle = '#00d1ff';
          ctx.fillRect(city.x - 15, height - 60, 30, 20);
          ctx.fillStyle = '#fff';
          ctx.fillRect(city.x - 10, height - 55, 5, 5);
          ctx.fillRect(city.x + 5, height - 55, 5, 5);
        } else {
          ctx.fillStyle = '#222';
          ctx.fillRect(city.x - 15, height - 45, 30, 5);
        }
      });

      // Draw Batteries
      state.batteries.forEach((b) => {
        if (b.alive) {
          ctx.fillStyle = '#4d94ff';
          ctx.beginPath();
          ctx.moveTo(b.x - 20, height - 40);
          ctx.lineTo(b.x, height - 70);
          ctx.lineTo(b.x + 20, height - 40);
          ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 14px monospace';
          ctx.textAlign = 'center';
          ctx.fillText(`${b.missiles}`, b.x, height - 75);
        } else {
          ctx.fillStyle = '#444';
          ctx.beginPath();
          ctx.moveTo(b.x - 20, height - 40);
          ctx.lineTo(b.x, height - 50);
          ctx.lineTo(b.x + 20, height - 40);
          ctx.fill();
        }
      });
    };

    loop();
    return () => cancelAnimationFrame(animationFrameId);
  }, [gameState, dimensions, level]);

  // --- Handlers ---

  const handleCanvasClick = (e: React.MouseEvent | React.TouchEvent) => {
    if (gameState !== 'PLAYING') return;
    if (e.cancelable) e.preventDefault();

    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();

    let clientX, clientY;
    if ('touches' in e) {
      clientX = e.touches[0].clientX - rect.left;
      clientY = e.touches[0].clientY - rect.top;
    } else {
      clientX = (e as React.MouseEvent).clientX - rect.left;
      clientY = (e as React.MouseEvent).clientY - rect.top;
    }

    const state = stateRef.current;
    let bestBatteryIdx = -1;
    let minDist = Infinity;

    state.batteries.forEach((b, i) => {
      if (b.alive && b.missiles > 0) {
        const dist = Math.abs(b.x - clientX);
        if (dist < minDist) {
          minDist = dist;
          bestBatteryIdx = i;
        }
      }
    });

    if (bestBatteryIdx !== -1) {
      const b = state.batteries[bestBatteryIdx];
      b.missiles--;
      state.playerMissiles.push({
        id: state.nextId++,
        start: { x: b.x, y: dimensions.height - 70 },
        target: { x: clientX, y: clientY },
        current: { x: b.x, y: dimensions.height - 70 },
        speed: 10,
        batteryIndex: bestBatteryIdx,
      });
    }
  };

  const startNewGame = () => {
    initGame(true);
    setGameState('PLAYING');
  };

  const nextLevel = () => {
    setLevel(l => l + 1);
    initGame(false);
    setGameState('PLAYING');
  };

  return (
    <div className="relative w-full h-screen overflow-hidden bg-slate-950 font-sans text-white select-none">
      <canvas
        ref={canvasRef}
        width={dimensions.width}
        height={dimensions.height}
        onMouseDown={handleCanvasClick}
        onTouchStart={handleCanvasClick}
        className="block cursor-crosshair"
      />

      {/* HUD */}
      <div className="absolute top-0 left-0 w-full p-4 flex justify-between items-start pointer-events-none">
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-4 bg-black/60 backdrop-blur-xl border border-white/10 p-4 rounded-2xl shadow-2xl">
            <div className="flex flex-col">
              <span className="text-xs text-white/40 uppercase font-bold tracking-widest">{t.score}</span>
              <span className="text-3xl font-black text-blue-400">{score}</span>
            </div>
            <div className="w-px h-8 bg-white/10" />
            <div className="flex flex-col">
              <span className="text-xs text-white/40 uppercase font-bold tracking-widest">{t.level}</span>
              <span className="text-3xl font-black text-emerald-400">{level}</span>
            </div>
          </div>
        </div>

        <button 
          onClick={() => setLang(l => l === 'zh' ? 'en' : 'zh')}
          className="pointer-events-auto flex items-center gap-2 bg-white/5 hover:bg-white/10 p-3 rounded-xl transition-all border border-white/10 backdrop-blur-md"
        >
          <Languages className="w-5 h-5" />
          <span className="text-sm uppercase font-black">{lang}</span>
        </button>
      </div>

      {/* Overlays */}
      <AnimatePresence>
        {gameState === 'START' && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 flex items-center justify-center bg-slate-950/90 backdrop-blur-md z-50"
          >
            <div className="text-center p-12 max-w-lg">
              <motion.div initial={{ y: 20 }} animate={{ y: 0 }} className="mb-12">
                <h1 className="text-8xl font-black tracking-tighter mb-4 bg-gradient-to-b from-white to-white/30 bg-clip-text text-transparent">
                  {t.title}
                </h1>
                <p className="text-xl text-white/50 font-medium">{t.instructions}</p>
              </motion.div>
              
              <button
                onClick={startNewGame}
                className="group relative px-16 py-5 bg-blue-600 text-white font-black text-xl rounded-2xl overflow-hidden transition-all hover:scale-105 hover:bg-blue-500 shadow-[0_0_40px_rgba(37,99,235,0.4)]"
              >
                {t.start}
              </button>
            </div>
          </motion.div>
        )}

        {gameState === 'LEVEL_UP' && (
          <motion.div 
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            className="absolute inset-0 flex items-center justify-center bg-emerald-950/90 backdrop-blur-xl z-50"
          >
            <div className="text-center p-12">
              <Trophy className="w-24 h-24 text-yellow-400 mx-auto mb-6" />
              <h2 className="text-6xl font-black mb-4">{t.win}</h2>
              <p className="text-2xl text-white/60 mb-12">{t.successMsg}</p>
              <button
                onClick={nextLevel}
                className="px-12 py-5 bg-white text-black font-black text-xl rounded-2xl hover:bg-emerald-400 transition-all hover:scale-105"
              >
                {t.nextLevel}
              </button>
            </div>
          </motion.div>
        )}

        {gameState === 'LOST' && (
          <motion.div 
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            className="absolute inset-0 flex items-center justify-center bg-red-950/90 backdrop-blur-xl z-50"
          >
            <div className="text-center p-12">
              <AlertTriangle className="w-24 h-24 text-red-500 mx-auto mb-6" />
              <h2 className="text-6xl font-black mb-4">{t.lose}</h2>
              <p className="text-2xl text-white/60 mb-12">{t.failMsg}</p>
              <button
                onClick={startNewGame}
                className="px-12 py-5 bg-white text-black font-black text-xl rounded-2xl hover:bg-red-400 transition-all hover:scale-105"
              >
                {t.restart}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Login Overlay */}
      <AnimatePresence>
        {!isLoggedIn && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 flex items-center justify-center bg-slate-950 z-[100]"
          >
            <div className="text-center p-12 bg-white/5 backdrop-blur-3xl border border-white/10 rounded-[3rem] shadow-2xl max-w-md w-full mx-4">
              <div className="w-24 h-24 bg-blue-600 rounded-3xl flex items-center justify-center mx-auto mb-8 shadow-[0_0_50px_rgba(37,99,235,0.3)]">
                <Shield className="w-12 h-12 text-white" />
              </div>
              <h1 className="text-4xl font-black mb-4 tracking-tighter">{t.title}</h1>
              <p className="text-white/50 mb-12 font-medium">{t.login}</p>
              
              <button
                onClick={() => setIsLoggedIn(true)}
                className="w-full flex items-center justify-center gap-3 px-8 py-5 bg-white text-black font-black text-lg rounded-2xl hover:bg-blue-400 hover:text-white transition-all hover:scale-[1.02] active:scale-[0.98]"
              >
                <LogIn className="w-6 h-6" />
                {t.loginBtn}
              </button>
              
              <div className="mt-8 text-[10px] text-white/20 uppercase tracking-[0.2em] font-bold">
                Secure Terminal Access
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
