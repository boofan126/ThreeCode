# 三位码 H5 工具 · 部署说明

纯浏览器离线的「三位码」（三色自定义码）移动端工具：支持**生成**与**扫码解码**，
主打「数据不出端」——不依赖任何后端、CDN 或外部 API。

- 生成：把文本编码为三色矩阵（黑/白/第三色），可保存 PNG。
- 扫码：调用摄像头实时识别，或「选择图片」解码本地码图。
- 中英双语界面，全程本地计算，图像不出设备。

## 目录结构

```
three-code-h5/
├── render.yaml      # Render 静态站点配置（仓库根）
├── README.md        # 本说明
├── .gitignore
└── public/          # 实际托管的静态资源
    ├── index.html   # 移动端主页（生成 + 扫描）
    ├── core.js      # 编解码核心（CRC32 / base-3 BigInt / 矩阵布局）
    ├── decoder.js   # 纯 JS 解码器（回字检测 + 单应校正 + 判色，无 opencv）
    ├── main.js      # UI 逻辑 / canvas / 摄像头 / i18n
    └── 404.html     # 自定义 404 页
```

## 本地预览

直接双击 `public/index.html` 即可在浏览器打开（生成功能完整可用）。
摄像头扫码需在 **HTTPS 或 localhost** 安全上下文下运行，例如：

```bash
cd public && python3 -m http.server 8000
# 浏览器访问 http://localhost:8000
```

## 部署到 Render（静态站点，零构建）

1. 把本仓库推送到 GitHub（根目录需含 `render.yaml` 与 `public/`）。
2. 进入 Render 控制台 → **New → Static Site** → 连接该仓库。
3. **Root Directory** 设为仓库根（`.`）；Render 会自动读取 `render.yaml`。
4. 配置项由 `render.yaml` 接管：
   - `type: static`
   - `staticDir: "public"`（仅托管 `public/` 下的网页资源）
   - `buildCommand: ""`（无需构建）
5. 点击 **Deploy**，完成后获得 `https://<service-name>.onrender.com`。

### 部署要点
- Render 静态站点**默认提供 HTTPS**，扫码所需的 `getUserMedia`（摄像头）必须在
  安全上下文下才能调用，Render 天然满足，手机端可直接扫码。
- 项目**无任何外部资源引用**，不存在混合内容（mixed content）或 CORS 问题。
- 自定义 `404.html` 位于 `public/`，Render 会自动识别并提供品牌化 404 页。
- 无环境变量、无运行时、无服务端 → 无冷启动或休眠顾虑。

> 若把网页文件直接放在仓库根（不使用 `public/` 子目录），将 `render.yaml` 的
> `staticDir` 改为 `"."` 即可（即原方案 A）。

## 算法兼容性
- 与电脑端 `three_code_v3.py` 逐字节对齐：`MAGIC 0xA3B2`、`VERSION 1`、
  头部 `>2sBHBBB`、CRC32、base-3 大整数编码、矩阵布局一致。
- 双方生成的码可互相扫码解码。
