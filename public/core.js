/*
 * 三位码 · 共享编解码核心 (JS)
 * ----------------------------------------------------------------
 * 与 Python 端 three_code_v3.py 逐字节对齐：
 *   MAGIC 0xA3B2 / VERSION 1 / 头部 '>2sBHBBB' / CRC32
 *   base-3 大整数编解码 (BigInt) / compute_finder_size / 矩阵布局
 *
 * 纯数据层，不依赖 opencv / canvas，可在浏览器与 Node 共用。
 * 浏览器: window.ThreeCodeCore ; Node: require('./core.js')
 */
(function (global) {
  'use strict';

  const MAGIC = [0xA3, 0xB2];
  const VERSION = 1;
  const FINDER_SIZE = 7;          // 基准值，编码时按总模块数自适应

  // ───────── CRC32 (标准, 与 zlib.crc32 一致) ─────────
  const CRC_TABLE = (function () {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  // ───────── 自适应回字边长 ─────────
  function computeFinderSize(totalModules) {
    let fs = Math.round(totalModules / 7.0);
    if (fs < 5) fs = 5;
    if (fs > 11) fs = 11;
    if (fs % 2 === 0) fs += 1;
    if (fs > 11) fs = 11;
    return fs;
  }

  // 最小内高 Hm，使 payload 容量 >= n
  function minHm(n, fs, Wm) {
    const denom = Wm + 2 * fs;
    const need = n - fs * Wm;
    if (need <= 0) return 1;
    return Math.max(Math.ceil(need / denom), 1);
  }

  // 正方形优化：选数据区内宽 Wm
  function chooseSquareWidth(n) {
    if (n <= 0) return 1;
    const fs0 = FINDER_SIZE;
    let best = 1, bestScore = Infinity;
    const lo = Math.max(1, Math.floor(Math.sqrt(n)) >> 1);
    const hi = Math.min(n, Math.floor(Math.sqrt(n)) * 2 + 4);
    for (let Wm = lo; Wm <= hi; Wm++) {
      const Hm = minHm(n, fs0, Wm);
      const cf = 2 * fs0 + Wm, rf = 2 * fs0 + Hm;
      const aspect = Math.max(cf, rf) / Math.min(cf, rf);
      if (aspect < bestScore) { bestScore = aspect; best = Wm; }
    }
    return best;
  }

  // ───────── base-3 大整数编解码 ─────────
  function intToBase3(num) {
    if (num === 0n) return '0';
    const digits = [];
    let x = num;
    while (x > 0n) {
      digits.push(String(Number(x % 3n)));
      x = x / 3n;
    }
    return digits.reverse().join('');
  }
  function base3ToInt(s) {
    let x = 0n;
    for (const ch of s) x = x * 3n + BigInt(ch.charCodeAt(0) - 48);
    return x;
  }
  function dataToBase3(bytes) {
    let num = 0n;
    for (let i = 0; i < bytes.length; i++) num = (num * 256n) + BigInt(bytes[i]);
    return intToBase3(num);
  }
  function base3ToData(s) {
    const num = base3ToInt(s);
    if (num === 0n) return new Uint8Array([0]);
    const bitLen = num.toString(2).length;
    const byteLen = Math.ceil(bitLen / 8);
    const out = new Uint8Array(byteLen);
    let x = num;
    for (let i = byteLen - 1; i >= 0; i--) {
      out[i] = Number(x & 0xFFn);
      x = x / 256n;
    }
    return out;
  }

  // ───────── 数据头封装 / 解封 ─────────
  function packPayload(text, third) {
    const data = new TextEncoder().encode(text);
    const dataLen = data.length;
    const header = new Uint8Array(8);
    header[0] = 0xA3; header[1] = 0xB2;
    header[2] = VERSION;
    header[3] = (dataLen >> 8) & 0xFF;
    header[4] = dataLen & 0xFF;
    header[5] = third[0]; header[6] = third[1]; header[7] = third[2];
    const body = new Uint8Array(8 + data.length + 4);
    body.set(header, 0);
    body.set(data, 8);
    const crc = crc32(body.subarray(0, 8 + data.length));
    body[8 + data.length]     = (crc >>> 24) & 0xFF;
    body[8 + data.length + 1] = (crc >>> 16) & 0xFF;
    body[8 + data.length + 2] = (crc >>> 8) & 0xFF;
    body[8 + data.length + 3] = crc & 0xFF;
    return body;
  }

  function indexOfMagic(raw) {
    for (let i = 0; i + 1 < raw.length; i++) {
      if (raw[i] === 0xA3 && raw[i + 1] === 0xB2) return i;
    }
    return -1;
  }

  function unpackPayload(raw) {
    if (raw.length < 12) throw new Error('payload too short');
    if (!(raw[0] === 0xA3 && raw[1] === 0xB2)) {
      const off = indexOfMagic(raw);
      if (off < 0) throw new Error('magic not found');
      raw = raw.subarray(off);
    }
    const ver = raw[2];
    if (ver !== VERSION) throw new Error('version mismatch');
    const dataLen = (raw[3] << 8) | raw[4];
    const r = raw[5], g = raw[6], b = raw[7];
    const dataEnd = 8 + dataLen;
    if (raw.length < dataEnd + 4) throw new Error('truncated');
    const crcStored = ((raw[dataEnd] << 24) | (raw[dataEnd + 1] << 16) |
                      (raw[dataEnd + 2] << 8) | raw[dataEnd + 3]) >>> 0;
    const crcCalc = crc32(raw.subarray(0, dataEnd));
    if (crcStored !== crcCalc) throw new Error('crc mismatch');
    const data = raw.subarray(8, dataEnd);
    const text = new TextDecoder().decode(data);
    return { text, third: [r, g, b] };
  }

  // ───────── 生成模块矩阵 (纯数据, 0/1/2) ─────────
  // 0 = 白, 1 = 黑, 2 = 第三色
  const WHITE = 0, BLACK = 1, THIRD = 2;

  function generateMatrix(text, third, opts) {
    opts = opts || {};
    const square = opts.square !== false;     // 默认开启正方形优化
    const fixedWidth = opts.fixedWidth || 32;
    const payload = packPayload(text, third);
    const base3 = dataToBase3(payload);
    const n = base3.length;

    let Wm = square ? chooseSquareWidth(n) : fixedWidth;

    const fs0 = FINDER_SIZE;
    const Hm0 = minHm(n, fs0, Wm);
    let fs = computeFinderSize(Math.max(2 * fs0 + Wm, 2 * fs0 + Hm0));
    let Hm = minHm(n, fs, Wm);
    fs = computeFinderSize(Math.max(2 * fs + Wm, 2 * fs + Hm));

    const totalCols = 2 * fs + Wm;
    const totalRows = 2 * fs + Hm;

    const matrix = [];
    for (let r = 0; r < totalRows; r++) matrix.push(new Array(totalCols).fill(WHITE));

    function inFinder(r, c) {
      const top = r < fs, bot = r >= totalRows - fs;
      const left = c < fs, right = c >= totalCols - fs;
      return (top && left) || (top && right) || (bot && left) || (bot && right);
    }

    const payloadCells = [];
    const colorbarCells = [];
    for (let r = 0; r < totalRows; r++) {
      for (let c = 0; c < totalCols; c++) {
        if (inFinder(r, c)) continue;
        if (r < fs && c >= fs && c < totalCols - fs) { colorbarCells.push([r, c]); continue; }
        payloadCells.push([r, c]);
      }
    }

    let s = base3;
    const N = payloadCells.length;
    if (n < N) s = '0'.repeat(N - n) + s;

    const colorMap = { '0': WHITE, '1': BLACK, '2': THIRD };
    for (let i = 0; i < s.length; i++) {
      const rc = payloadCells[i];
      matrix[rc[0]][rc[1]] = colorMap[s[i]];
    }

    // 颜色定义条：满宽三段 黑/白/第三色
    const barCols = totalCols - 2 * fs;
    const seg = Math.floor(barCols / 3);
    for (const rc of colorbarCells) {
      const off = rc[1] - fs;
      let v;
      if (off < seg) v = BLACK;
      else if (off < 2 * seg) v = WHITE;
      else v = THIRD;
      matrix[rc[0]][rc[1]] = v;
    }

    // 四角回字 (外黑环 + 白孔 + 内黑点)
    function drawFinder(tr, lc) {
      for (let dr = 0; dr < fs; dr++) {
        for (let dc = 0; dc < fs; dc++) {
          const onEdge = (dr === 0 || dr === fs - 1 || dc === 0 || dc === fs - 1);
          const inCore = (dr >= 2 && dr <= fs - 3 && dc >= 2 && dc <= fs - 3);
          matrix[tr + dr][lc + dc] = (onEdge || inCore) ? BLACK : WHITE;
        }
      }
    }
    drawFinder(0, 0);
    drawFinder(0, totalCols - fs);
    drawFinder(totalRows - fs, 0);
    drawFinder(totalRows - fs, totalCols - fs);

    return {
      matrix, totalRows, totalCols, fs, Hm, Wm,
      base3Len: n, payloadLen: payload.length
    };
  }

  const api = {
    MAGIC, VERSION, FINDER_SIZE, WHITE, BLACK, THIRD,
    crc32, computeFinderSize, minHm, chooseSquareWidth,
    intToBase3, base3ToInt, dataToBase3, base3ToData,
    packPayload, unpackPayload, generateMatrix
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ThreeCodeCore = api;
})(typeof self !== 'undefined' ? self : this);
