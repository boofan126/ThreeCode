/*
 * 三位码 · 解码器 (纯 JS, 无 opencv 依赖, 完全离线)
 * ----------------------------------------------------------------
 * 与 three_code_v3.py 解码逻辑逐函数对应：
 *   _detect_finders  → detectFinders (连通域白孔 + 质心暗 + 封闭性 三重判定)
 *   _detect_and_warp → 多 FS 候选 + 单应矩阵(Homography)透视校正
 *   _decode_grid     → 逐模块双线性采样 + 颜色条反推三色参考 + 判色
 *   base3ToData / unpackPayload (core.js)
 * 输入：{data:Uint8ClampedArray RGBA, width, height}；输出：原文文本。
 */
(function (global) {
  'use strict';
  const CORE = (typeof require !== 'undefined') ? require('./core.js')
    : (typeof globalThis !== 'undefined' ? globalThis : self).ThreeCodeCore;
  const FINDER_SIZE = CORE.FINDER_SIZE;

  function dist3(a, b) {
    const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }

  function toGray(img) {
    const { width: w, height: h, data } = img;
    const gray = new Float32Array(w * h);
    const white = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      gray[p] = lum;
      white[p] = lum >= 128 ? 1 : 0;
    }
    return { gray, white, w, h };
  }

  // 4-邻域 flood fill 找白色连通块
  function findWhiteBlobs(white, w, h) {
    const visited = new Uint8Array(w * h);
    const blobs = [];
    const stack = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (white[idx] && !visited[idx]) {
          stack.length = 0; stack.push(idx); visited[idx] = 1;
          let minx = x, miny = y, maxx = x, maxy = y, sx = 0, sy = 0, area = 0;
          const pts = [];
          while (stack.length) {
            const cur = stack.pop();
            const cy = (cur / w) | 0, cx = cur % w;
            pts.push(cur); area++; sx += cx; sy += cy;
            if (cx < minx) minx = cx; if (cx > maxx) maxx = cx;
            if (cy < miny) miny = cy; if (cy > maxy) maxy = cy;
            if (cx > 0) { const n = cur - 1; if (white[n] && !visited[n]) { visited[n] = 1; stack.push(n); } }
            if (cx < w - 1) { const n = cur + 1; if (white[n] && !visited[n]) { visited[n] = 1; stack.push(n); } }
            if (cy > 0) { const n = cur - w; if (white[n] && !visited[n]) { visited[n] = 1; stack.push(n); } }
            if (cy < h - 1) { const n = cur + w; if (white[n] && !visited[n]) { visited[n] = 1; stack.push(n); } }
          }
          blobs.push({ area, bw: maxx - minx + 1, bh: maxy - miny + 1,
                       cx: Math.round(sx / area), cy: Math.round(sy / area),
                       minx, miny, maxx, maxy });
        }
      }
    }
    return blobs;
  }

  // 白孔定位法检测四角回字
  function detectFinders(img) {
    const { gray, white, w, h } = toGray(img);
    const blobs = findWhiteBlobs(white, w, h);
    const cornersImg = [[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]];
    const holeCands = [];
    const at = (x, y) => (x >= 0 && x < w && y >= 0 && y < h) ? gray[y * w + x] : -1;
    for (const b of blobs) {
      if (b.area < 9) continue;
      const side = (b.bw + b.bh) / 2;
      if (side <= 0) continue;
      const ar = Math.max(b.bw, b.bh) / Math.min(b.bw, b.bh);
      if (ar > 1.6) continue;
      let dk = 0, tot = 0;
      for (let yy = b.cy - 1; yy <= b.cy + 1; yy++)
        for (let xx = b.cx - 1; xx <= b.cx + 1; xx++) {
          const v = at(xx, yy); if (v < 0) continue; tot++; if (v < 128) dk++;
        }
      if (tot === 0 || dk < Math.ceil(tot / 2)) continue;
      const checks = [at(b.cx, b.miny - 1), at(b.cx, b.maxy + 1),
                      at(b.minx - 1, b.cy), at(b.maxx + 1, b.cy)];
      const present = checks.filter(v => v >= 0).length;
      const dk2 = checks.filter(v => v >= 0 && v < 128).length;
      if (present < 2 || dk2 < present - 1) continue;
      holeCands.push([b.cx, b.cy, side]);
    }
    if (holeCands.length < 4) return null;
    const used = new Set(); const result = {}; const names = ['tl', 'tr', 'br', 'bl'];
    for (let k = 0; k < 4; k++) {
      const [cx0, cy0] = cornersImg[k];
      let best = -1, bd = Infinity;
      for (let idx = 0; idx < holeCands.length; idx++) {
        if (used.has(idx)) continue;
        const [cx, cy] = holeCands[idx];
        const d = (cx - cx0) ** 2 + (cy - cy0) ** 2;
        if (d < bd) { bd = d; best = idx; }
      }
      if (best < 0) return null;
      used.add(best);
      const [cx, cy, side] = holeCands[best];
      result[names[k]] = [cx, cy, side, FINDER_SIZE];
    }
    return result;
  }

  // 解 8x8 线性方程组 (高斯消元) → 单应矩阵 h33=1
  function solve8(A, B) {
    const n = 8;
    const M = A.map((row, i) => row.concat(B[i]));
    for (let col = 0; col < n; col++) {
      let piv = col;
      for (let r = col + 1; r < n; r++)
        if (Math.abs(M[r][col]) > Math.abs(M[piv][col])) piv = r;
      [M[col], M[piv]] = [M[piv], M[col]];
      const d = M[col][col] || 1e-9;
      for (let j = col; j <= n; j++) M[col][j] /= d;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const f = M[r][col]; if (f === 0) continue;
        for (let j = col; j <= n; j++) M[r][j] -= f * M[col][j];
      }
    }
    return M.map(row => row[n]);
  }

  // 求 H: dst(模块中心) → src(原图 finder 中心)
  function solveHomography(src, dst) {
    const A = [], B = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [X, Y] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -X * x, -X * y]); B.push(X);
      A.push([0, 0, 0, x, y, 1, -Y * x, -Y * y]); B.push(Y);
    }
    const h = solve8(A, B);
    return [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], 1]];
  }

  function applyH(H, X, Y) {
    const d = H[2][0] * X + H[2][1] * Y + H[2][2];
    return [(H[0][0] * X + H[0][1] * Y + H[0][2]) / d,
            (H[1][0] * X + H[1][1] * Y + H[1][2]) / d];
  }

  function decodeGridPure(data, w, h, sampleAt, ch, m, tc, trr, fs, finderPts) {
    const off = fs / 2 * m;
    const W = tc * m, Hh = trr * m;
    const dst = [[off, off], [W - off, off], [W - off, Hh - off], [off, Hh - off]];
    const H = solveHomography(dst, finderPts);
    const sample = (r, c) => {
      const [u, v] = applyH(H, (c + 0.5) * m, (r + 0.5) * m);
      let px = sampleAt(u, v);
      if (ch) px = [px[2], px[1], px[0]];   // 通道顺序重试
      return px;
    };
    function inFinder(r, c) {
      const top = r < fs, bot = r >= trr - fs, left = c < fs, right = c >= tc - fs;
      return (top && left) || (top && right) || (bot && left) || (bot && right);
    }
    const barCols = tc - 2 * fs;
    const seg = Math.floor(barCols / 3);
    const blackS = [], whiteS = [], thirdS = [];
    for (let r = 0; r < trr; r++)
      for (let c = 0; c < tc; c++)
        if (r < fs && c >= fs && c < tc - fs && !inFinder(r, c)) {
          const off2 = c - fs, px = sample(r, c);
          if (off2 < seg) blackS.push(px);
          else if (off2 < 2 * seg) whiteS.push(px);
          else thirdS.push(px);
        }
    if (!blackS.length) throw new Error('未找到颜色定义条');
    const mean = arr => [
      arr.reduce((a, p) => a + p[0], 0) / arr.length,
      arr.reduce((a, p) => a + p[1], 0) / arr.length,
      arr.reduce((a, p) => a + p[2], 0) / arr.length
    ];
    const blackRef = mean(blackS), whiteRef = mean(whiteS), thirdRef = mean(thirdS);
    const bw = dist3(blackRef, whiteRef);
    const threshold = Math.max(bw * 0.40, 30);
    let s = '';
    for (let r = 0; r < trr; r++)
      for (let c = 0; c < tc; c++) {
        if (inFinder(r, c)) continue;
        if (r < fs && c >= fs && c < tc - fs) continue;
        const px = sample(r, c);
        const db = dist3(px, blackRef), dw = dist3(px, whiteRef), dt = dist3(px, thirdRef);
        const mn = Math.min(db, dw, dt);
        if (mn === db && db < threshold) s += '1';
        else if (mn === dw && dw < threshold) s += '0';
        else if (mn === dt && dt < threshold) s += '2';
        else if (db <= dw && db <= dt) s += '1';
        else if (dw <= db && dw <= dt) s += '0';
        else s += '2';
      }
    const raw = CORE.base3ToData(s);
    if (globalThis.__DEBUG__)
      console.log('[grid] fs=' + fs + ' tc=' + tc + ' trr=' + trr +
        ' b3len=' + s.length + ' head=' + s.slice(0, 24));
    return CORE.unpackPayload(raw).text;
  }

  function decodeImageData(img) {
    const data = img.data, w = img.width, h = img.height;
    const finders = detectFinders(img);
    if (!finders) throw new Error('未检测到三位码（请正对码或选择清晰图片）');
    const holeSides = ['tl', 'tr', 'br', 'bl'].map(k => finders[k][2]);
    const avgHole = holeSides.reduce((a, b) => a + b, 0) / 4;
    const finderPts = [
      [finders.tl[0], finders.tl[1]], [finders.tr[0], finders.tr[1]],
      [finders.br[0], finders.br[1]], [finders.bl[0], finders.bl[1]]
    ];
    // 水平跨度用 顶边 tl→tr，竖直跨度用 左边 tl→bl (注意 br 是对角线，不能用)
    const dx = Math.hypot(finderPts[1][0] - finderPts[0][0], finderPts[1][1] - finderPts[0][1]);
    const dy = Math.hypot(finderPts[3][0] - finderPts[0][0], finderPts[3][1] - finderPts[0][1]);

    const sampleAt = (u, v) => {
      if (u < 0) u = 0; if (v < 0) v = 0;
      if (u > w - 1.001) u = w - 1.001; if (v > h - 1.001) v = h - 1.001;
      const x0 = Math.floor(u), y0 = Math.floor(v), x1 = Math.ceil(u), y1 = Math.ceil(v);
      const fx = u - x0, fy = v - y0;
      const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4, i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
      const lp = (a, b, t) => a + (b - a) * t;
      return [
        lp(lp(data[i00], data[i10], fx), lp(data[i01], data[i11], fx), fy),
        lp(lp(data[i00 + 1], data[i10 + 1], fx), lp(data[i01 + 1], data[i11 + 1], fx), fy),
        lp(lp(data[i00 + 2], data[i10 + 2], fx), lp(data[i01 + 2], data[i11 + 2], fx), fy)
      ];
    };

    const fsSet = new Set();
    [5, 7, 9, 11].forEach(fsOpt => {
      const mm = avgHole / (fsOpt - 2);
      if (mm >= 4 && mm <= 120) fsSet.add(fsOpt);
    });
    if (fsSet.size === 0) fsSet.add(7);

    let lastErr = null;
    for (const ch of [false, true]) {
      for (const fs of Array.from(fsSet).sort((a, b) => a - b)) {
        const mm = Math.max(avgHole / (fs - 2), 4.0);
        const estC = Math.max(Math.round(dx / mm) + fs, 1);
        const estR = Math.max(Math.round(dy / mm) + fs, 1);
          for (let dc = -3; dc <= 3; dc++)
          for (let dr = -3; dr <= 3; dr++) {
            const tc = estC + dc, trr = estR + dr;
            if (tc < fs + 2 || trr < fs + 2) continue;
            try {
              return decodeGridPure(data, w, h, sampleAt, ch, mm, tc, trr, fs, finderPts);
            } catch (e) { lastErr = e; }
          }
      }
    }
    throw lastErr || new Error('解码失败');
  }

  function decodeCanvas(canvas) {
    const ctx = canvas.getContext('2d');
    return decodeImageData(ctx.getImageData(0, 0, canvas.width, canvas.height));
  }

  const api = { decodeImageData, decodeCanvas, detectFinders };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  (typeof globalThis !== 'undefined' ? globalThis : self).ThreeCodeDecoder = api;
})(typeof self !== 'undefined' ? self : this);
