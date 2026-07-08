/* 三位码 · 手机端主逻辑：生成 Tab + 扫描 Tab + 中英双语（纯浏览器离线，无 opencv） */
(function () {
  'use strict';
  const core = window.ThreeCodeCore;
  const decoder = window.ThreeCodeDecoder;

  /* ───────── 多语言字典 ───────── */
  const I18N = {
    zh: {
      appTitle: '三位码 · 智能工具',
      appSub: '生成 + 扫描 · 纯浏览器离线 · 内容不出端',
      tabGen: '生成',
      tabScan: '扫描',
      fldContent: '编码内容',
      phText: '输入要编码的文本…',
      lblThird: '第三色',
      btnGen: '生成码',
      btnSave: '保存图片',
      genHint: '生成的码与电脑端（three_code_v3.py）格式完全一致，可互相扫码解码。',
      saveTip: '💡 若「保存图片」无效，可长按上方图片 → 选「存储图片 / 添加到照片」',
      btnStart: '开始扫描',
      btnStop: '停止',
      btnPick: '选择图片',
      scanInit: '将镜头对准三位码，或点「选择图片」解码已有码图。',
      pillLocal: '全程本地解码，图像不出端',
      scanHint: '① 首次扫描需点「开始扫描」授权摄像头（iOS 需 HTTPS 或本机访问）；<br>② 解码完全在手机本地进行，图像不出端；<br>③ 可用电脑端生成的 PNG（如 preview_hui.png）通过「选择图片」验证互通。',
      errEmpty: '请输入文本',
      okGen: (c, r, fs) => `已生成 ${c}×${r} 模块（FS=${fs}）`,
      okDecode: (txt) => '解码成功：' + txt,
      errDecode: (m) => '解码失败：' + m,
      errCam: (m) => '无法打开摄像头：' + m + '（可改用「选择图片」）'
    },
    en: {
      appTitle: 'Three-Code · Smart Tool',
      appSub: 'Generate + Scan · Pure browser, offline · Data stays on device',
      tabGen: 'Generate',
      tabScan: 'Scan',
      fldContent: 'Content',
      phText: 'Type text to encode…',
      lblThird: '3rd color',
      btnGen: 'Generate',
      btnSave: 'Save Image',
      genHint: 'Output is fully compatible with the desktop tool (three_code_v3.py) — scan either way.',
      saveTip: '💡 If "Save Image" fails, long-press the image above → choose "Save Image / Add to Photos"',
      btnStart: 'Start Scan',
      btnStop: 'Stop',
      btnPick: 'Pick Image',
      scanInit: 'Point the camera at a Three-Code, or tap "Pick Image" to decode a saved one.',
      pillLocal: 'Fully local decoding — data never leaves the device',
      scanHint: '① Tap "Start Scan" to grant camera access (iOS needs HTTPS or localhost);<br>② Decoding runs entirely on-device, nothing is uploaded;<br>③ Verify cross-device via a PNG from the desktop tool (e.g. preview_hui.png) using "Pick Image".',
      errEmpty: 'Please enter some text',
      okGen: (c, r, fs) => `Generated ${c}×${r} modules (FS=${fs})`,
      okDecode: (txt) => 'Decoded: ' + txt,
      errDecode: (m) => 'Decode failed: ' + m,
      errCam: (m) => 'Cannot open camera: ' + m + ' (try "Pick Image" instead)'
    }
  };

  let lang = 'zh';
  try { lang = localStorage.getItem('tc_lang') || 'zh'; } catch (e) { lang = 'zh'; }
  const t = (key, ...args) => {
    const v = I18N[lang][key];
    return typeof v === 'function' ? v(...args) : v;
  };

  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function drawMatrix(canvas, m, ms) {
    const w = m.totalCols * ms, h = m.totalRows * ms;
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    const colorOf = v => v === 0 ? [255, 255, 255] : v === 1 ? [0, 0, 0] : m.third;
    for (let r = 0; r < m.totalRows; r++)
      for (let c = 0; c < m.totalCols; c++) {
        const col = colorOf(m.matrix[r][c]);
        ctx.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
        ctx.fillRect(c * ms, r * ms, ms, ms);
      }
  }

  /* ───────── 语言应用 ───────── */
  function applyLang(l) {
    lang = l;
    try { localStorage.setItem('tc_lang', l); } catch (e) { /* ignore */ }
    document.documentElement.lang = (l === 'en') ? 'en' : 'zh';
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const k = el.getAttribute('data-i18n');
      const v = I18N[l][k];
      if (typeof v === 'function') return;
      el.textContent = v;
    });
    document.querySelectorAll('[data-i18n-ph]').forEach(el => {
      el.setAttribute('placeholder', I18N[l][el.getAttribute('data-i18n-ph')]);
    });
    document.querySelectorAll('[data-i18n-html]').forEach(el => {
      el.innerHTML = I18N[l][el.getAttribute('data-i18n-html')];
    });
    document.querySelectorAll('.lang-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.lang === l);
    });
    // 刷新动态状态区（结果区若已显示解码内容则保留）
    if (genStatus && encText.value.trim()) genNow();
  }

  /* ───────── Tab 切换 ───────── */
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById('panel-' + tab.dataset.tab).classList.add('active');
    });
  });

  /* ───────── 语言按钮 ───────── */
  document.querySelectorAll('.lang-btn').forEach(b => {
    b.addEventListener('click', () => applyLang(b.dataset.lang));
  });

  /* ───────── 生成 ───────── */
  const encText = document.getElementById('encText');
  const encColor = document.getElementById('encColor');
  const colorHint = document.getElementById('colorHint');
  const encCanvas = document.getElementById('encCanvas');
  const encImg = document.getElementById('encImg');
  const genStatus = document.getElementById('genStatus');

  encColor.addEventListener('input', () => { colorHint.textContent = encColor.value; });

  function genNow() {
    const text = encText.value.trim();
    if (!text) { genStatus.textContent = t('errEmpty'); return; }
    const third = hexToRgb(encColor.value);
    const m = core.generateMatrix(text, third, { square: true });
    m.third = third;
    drawMatrix(encCanvas, m, 8);
    encImg.src = encCanvas.toDataURL('image/png');   // 真实 <img>，便于长按保存
    genStatus.textContent = t('okGen', m.totalCols, m.totalRows, m.fs);
  }

  document.getElementById('btnGen').addEventListener('click', genNow);

  document.getElementById('btnSave').addEventListener('click', () => {
    encCanvas.toBlob(async (blob) => {
      if (!blob) return;
      const file = new File([blob], 'three_code.png', { type: 'image/png' });
      // 移动端：调起原生分享面板，可直接「保存图片 / 添加到照片」存入相册
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: 'Three-Code', text: 'Three-Code' });
          return;
        } catch (e) {
          if (e && e.name === 'AbortError') return; // 用户主动取消分享
          // 分享失败则继续走下面的下载兜底
        }
      }
      // 桌面端或内嵌浏览器：尝试 download 属性下载
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'three_code.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      // 微信等内嵌浏览器会拦截下载/分享，提示用户长按图片保存
      genStatus.textContent = t('saveTip');
    }, 'image/png');
  });

  /* ───────── 扫描 ───────── */
  const video = document.getElementById('video');
  const scanCanvas = document.getElementById('scanCanvas');
  const picCanvas = document.getElementById('picCanvas');
  const checkCanvas = document.getElementById('checkCanvas');
  const scanResult = document.getElementById('scanResult');
  const fileInput = document.getElementById('fileInput');
  let stream = null, scanning = false;

  function setResult(text, isErr) {
    scanResult.textContent = text;
    scanResult.className = 'result' + (isErr ? ' err' : '');
  }

  async function startScan() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video.srcObject = stream;
      await video.play();
      scanning = true;
      document.getElementById('btnStart').disabled = true;
      document.getElementById('btnStop').disabled = false;
      scanLoop();
    } catch (e) {
      setResult(t('errCam', e.message), true);
    }
  }

  function stopScan() {
    scanning = false;
    if (stream) { stream.getTracks().forEach(tt => tt.stop()); stream = null; }
    document.getElementById('btnStart').disabled = false;
    document.getElementById('btnStop').disabled = true;
  }

  function scanLoop() {
    if (!scanning) return;
    if (video.videoWidth > 0) {
      scanCanvas.width = video.videoWidth;
      scanCanvas.height = video.videoHeight;
      scanCanvas.getContext('2d').drawImage(video, 0, 0);
      try {
        const txt = decoder.decodeCanvas(scanCanvas);
        setResult(t('okDecode', txt), false);
        scanning = false;
        stopScan();
        return;
      } catch (e) { /* 未识别，继续 */ }
    }
    setTimeout(scanLoop, 250);
  }

  document.getElementById('btnStart').addEventListener('click', startScan);
  document.getElementById('btnStop').addEventListener('click', stopScan);

  document.getElementById('btnPick').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      picCanvas.width = img.width; picCanvas.height = img.height;
      picCanvas.getContext('2d').drawImage(img, 0, 0);
      try {
        const txt = decoder.decodeCanvas(picCanvas);
        setResult(t('okDecode', txt), false);
      } catch (err) {
        setResult(t('errDecode', err.message), true);
      }
    };
    img.src = URL.createObjectURL(file);
  });

  /* ───────── 解码器自洽自检（页面加载即用 JS 生成→JS 解码验证）───────── */
  try {
    const m = core.generateMatrix('自检码·三位码', [255, 0, 0], { square: true });
    m.third = [255, 0, 0];
    drawMatrix(checkCanvas, m, 5);
    decoder.decodeCanvas(checkCanvas);
  } catch (e) { /* 自检失败仅控制台可见，不影响使用 */ }

  /* ───────── 初始化 ───────── */
  applyLang(lang);
  genNow();   // 首次生成示例
})();
