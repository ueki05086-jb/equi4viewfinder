/**
 * Generates a mathematically exact, seamless 3:1 (360° x 120°) equirectangular
 * architectural studio calibration panorama using analytical 3D ray-box intersection.
 * Straight room edges curve naturally in equirectangular space and snap perfectly straight
 * when re-projected into 4:3 rectilinear views — allowing immediate visual verification
 * of zero distortion, exact horizon alignment, and seamless ±180° wrap-around.
 */
export function generateCalibrationPanorama(width = 2400, height = 800): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const img = ctx.createImageData(width, height);
  const data = img.data;

  // Room dimensions: square studio centered at origin (half-extent 4.0m)
  // Camera at eye level y = 0, floor at y = -2.2m, ceiling at y = +2.6m
  const R = 4.0;
  const yFloor = -2.2;
  const yCeil = 2.6;
  const maxLatRad = (60 * Math.PI) / 180; // Exact 3:1 vertical range [-60°, +60°]

  const clampByte = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

  for (let py = 0; py < height; py++) {
    const vTop = (py + 0.5) / height;
    const lat = (0.5 - vTop) * (2 * maxLatRad);
    const cosLat = Math.cos(lat);
    const sinLat = Math.sin(lat);

    for (let px = 0; px < width; px++) {
      const u = (px + 0.5) / width;
      const lon = (u - 0.5) * 2 * Math.PI;

      // Unit ray direction matching ProjectionEngine (+Z front, +X right, +Y up)
      const dx = cosLat * Math.sin(lon);
      const dy = sinLat;
      const dz = cosLat * Math.cos(lon);

      // Analytical ray-box intersection
      const tPosX = dx > 1e-6 ? R / dx : Infinity;
      const tNegX = dx < -1e-6 ? -R / dx : Infinity;
      const tPosZ = dz > 1e-6 ? R / dz : Infinity;
      const tNegZ = dz < -1e-6 ? -R / dz : Infinity;
      const tCeil = dy > 1e-6 ? yCeil / dy : Infinity;
      const tFloor = dy < -1e-6 ? yFloor / dy : Infinity;

      const tMin = Math.min(tPosX, tNegX, tPosZ, tNegZ, tCeil, tFloor);
      const hx = dx * tMin;
      const hy = dy * tMin;
      const hz = dz * tMin;

      // Ambient attenuation / subtle architectural lighting
      const distShade = Math.max(0.58, 1.0 - tMin * 0.052);
      let r = 0;
      let g = 0;
      let b = 0;

      if (tMin === tFloor) {
        // Architectural concrete & inlaid studio tile floor
        const tx = Math.floor((hx + 100) * 1.0);
        const tz = Math.floor((hz + 100) * 1.0);
        const checker = (tx + tz) & 1;
        const fx = ((hx + 100) * 1.0) % 1;
        const fz = ((hz + 100) * 1.0) % 1;
        const grout = fx < 0.032 || fx > 0.968 || fz < 0.032 || fz > 0.968;

        const base = checker ? 44 : 33;
        r = base + (grout ? -14 : 0);
        g = base + 2 + (grout ? -14 : 0);
        b = base + 7 + (grout ? -14 : 0);
      } else if (tMin === tCeil) {
        // Coffered studio ceiling with warm architectural linear light panels
        const fx = ((hx + 100) * 0.5) % 1;
        const fz = ((hz + 100) * 0.5) % 1;
        const beam = fx < 0.06 || fx > 0.94 || fz < 0.06 || fz > 0.94;
        const panelGlow = fx > 0.28 && fx < 0.72 && fz > 0.28 && fz < 0.72;
        if (beam) {
          r = 28; g = 30; b = 36;
        } else if (panelGlow) {
          r = 165; g = 152; b = 132;
        } else {
          r = 56; g = 58; b = 65;
        }
      } else {
        // 4 Gallery walls: each wall carries a refined distinct architectural tint
        let wallCoord = 0;
        let wallR = 0;
        let wallG = 0;
        let wallB = 0;

        if (tMin === tPosZ) {
          // Front wall (0°) — Warm graphite / subtle amber architectural accent band
          wallCoord = hx;
          wallR = 88; wallG = 80; wallB = 72;
        } else if (tMin === tPosX) {
          // Right wall (90°) — Cool slate blue-grey
          wallCoord = -hz;
          wallR = 62; wallG = 77; wallB = 92;
        } else if (tMin === tNegZ) {
          // Back wall (180°) — Muted sage charcoal
          wallCoord = -hx;
          wallR = 64; wallG = 82; wallB = 76;
        } else {
          // Left wall (270°) — Soft dusty stone
          wallCoord = hz;
          wallR = 84; wallG = 70; wallB = 82;
        }

        // Architectural vertical paneling (1m rhythm)
        const fu = ((wallCoord + 100) * 1.0) % 1;
        const fv = ((hy + 100) * 1.0) % 1;
        const seamV = fu < 0.025 || fu > 0.975;
        const seamH = fv < 0.022 || fv > 0.978;

        // Vertical recessed gallery window / framed panel in each wall
        const inFrame = Math.abs(wallCoord) < 1.35 && hy > -0.7 && hy < 1.65;
        const onFrameBorder =
          Math.abs(wallCoord) <= 1.48 &&
          hy >= -0.82 &&
          hy <= 1.77 &&
          !inFrame;

        // Baseboard & crown trim
        const baseboard = hy < yFloor + 0.16;
        const crown = hy > yCeil - 0.16;

        // Vertical studio corner pillars
        const corner = Math.abs(wallCoord) > R - 0.22;

        if (baseboard || crown || corner) {
          r = 34; g = 36; b = 42;
        } else if (onFrameBorder) {
          r = 205; g = 158; b = 78;
        } else if (inFrame) {
          // Soft daylight gradient inside wall opening so wall identity & depth read clearly
          const grad = (hy + 0.7) / 2.35;
          r = wallR * 1.45 + grad * 48;
          g = wallG * 1.45 + grad * 42;
          b = wallB * 1.45 + grad * 36;
          // Window mullion crosshair
          if (Math.abs(wallCoord) < 0.035 || Math.abs(hy - 0.45) < 0.035) {
            r = 40; g = 42; b = 48;
          }
        } else {
          r = wallR; g = wallG; b = wallB;
        }

        if (seamV || seamH) {
          r -= 14; g -= 14; b -= 14;
        }

        // Exact horizon line band at y = 0 (lat = 0°)
        if (Math.abs(hy) < 0.024) {
          r = 232; g = 172; b = 68;
        }
      }

      // Subtle architectural seam at exact ±45° corner diagonal lines on horizon
      const idx = (py * width + px) * 4;
      data[idx] = clampByte(r * distShade);
      data[idx + 1] = clampByte(g * distShade);
      data[idx + 2] = clampByte(b * distShade);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);

  // Add subtle, crisp cardinal direction labels & degree calibration ticks directly in equirectangular space
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const cardinals = [
    { deg: 0, title: 'FRONT 0°', sub: 'N · 正面基準' },
    { deg: 90, title: 'RIGHT 90°', sub: 'E · 右側面' },
    { deg: 180, title: 'BACK 180°', sub: 'S · 背面 (±180°境界)' },
    { deg: -180, title: 'BACK 180°', sub: 'S · 背面 (±180°境界)' },
    { deg: -90, title: 'LEFT 270°', sub: 'W · 左側面' },
  ];

  // Subtle longitude tick marks every 15° along the horizon
  for (let deg = -180; deg <= 180; deg += 15) {
    const x = ((deg + 180) / 360) * width;
    const isMajor = deg % 45 === 0;
    ctx.strokeStyle = isMajor ? 'rgba(229, 169, 60, 0.72)' : 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = isMajor ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(x, height * 0.5 - (isMajor ? 22 : 10));
    ctx.lineTo(x, height * 0.5 + (isMajor ? 22 : 10));
    ctx.stroke();

    if (deg % 45 === 0 && deg !== -180 && deg !== 180) {
      const displayDeg = deg < 0 ? deg + 360 : deg;
      ctx.font = '600 18px "JetBrains Mono", monospace';
      ctx.fillStyle = 'rgba(255, 240, 200, 0.85)';
      ctx.fillText(`${displayDeg}°`, x, height * 0.5 - 38);
    }
  }

  for (const c of cardinals) {
    const x = ((c.deg + 180) / 360) * width;
    const y = height * 0.44;
    ctx.fillStyle = 'rgba(12, 14, 18, 0.68)';
    ctx.fillRect(x - 105, y - 34, 210, 68);
    ctx.strokeStyle = 'rgba(229, 169, 60, 0.7)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x - 105, y - 34, 210, 68);

    ctx.font = '700 22px "JetBrains Mono", monospace';
    ctx.fillStyle = '#F7F3EA';
    ctx.fillText(c.title, x, y - 8);
    ctx.font = '500 13px "Noto Sans JP", sans-serif';
    ctx.fillStyle = '#E5A93C';
    ctx.fillText(c.sub, x, y + 17);
  }

  // Subtle corner note so users recognize sample calibration mode
  ctx.font = '500 13px "JetBrains Mono", monospace';
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.fillText('360° × 120° EQUIRECTANGULAR TEST ROOM  ·  LAT -60° TO +60°', width * 0.5, height - 24);

  return canvas;
}
