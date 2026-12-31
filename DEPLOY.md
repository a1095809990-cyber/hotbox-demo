# HOTBOX（僵尸危机：余温街区）线上部署说明

这是一个**零外部依赖**的纯 Node.js + 原生 WebSocket（RFC 6455）网页 4 人联机游戏，**不需要 `npm install`**。

## 1. 需要部署的文件（共 8 个运行文件 + 可选 `package.json`）

- `index.html`
- `style.css`
- `audio.js`
- `data.js`
- `systems.js`
- `net.js`
- `game.js`
- `server.js`
- `package.json`（可选，方便云平台识别 Node.js 项目）

> `test_regression.js` 与 `test_multitab_net.js` 为本地测试脚本，部署时无需上传。

## 2. 运行要求与端口

- **Runtime**：Node.js >= 18（已在本机 Node.js v24.24.0 实测通过）
- **Build Command**：留空（无需安装依赖）
- **Start Command**：`node server.js`（或 `npm start`）
- **环境变量**：
  - `PORT`（默认 `4173`）
  - `HOST`（默认 `0.0.0.0`）
- **健康检查路径**：`GET /health` → 返回 `{"ok":true,"rooms":0}`
- **WebSocket 路径**：`/ws`（前端 `net.js` 自动根据页面协议切换 `ws://` 与 `wss://`，无硬编码域名或 IP）

## 3. 推荐部署方式

### 方式 A：阿里云 ECS / 轻量应用服务器
1. 控制台安全组 / 防火墙放行 `4173/TCP`（如配置域名 HTTPS，则放行 `80/TCP`、`443/TCP`）。
2. 上传上述运行文件到服务器（如 `/opt/hotbox-demo`）。
3. 启动并常驻：
   ```bash
   cd /opt/hotbox-demo
   pm2 start server.js --name hotbox
   pm2 save
   ```
4. 直接访问：`http://<公网IP>:4173`（无需备案即可用房间码联机）。
5. **如绑定域名并开启 HTTPS（Nginx 必须透传 WebSocket 头）**：
   ```nginx
   location / {
     proxy_pass http://127.0.0.1:4173;
     proxy_http_version 1.1;
     proxy_set_header Upgrade $http_upgrade;
     proxy_set_header Connection "upgrade";
     proxy_set_header Host $host;
     proxy_set_header X-Forwarded-Proto $scheme;
     proxy_read_timeout 3600s;
   }
   ```
   > `proxy_read_timeout` 建议调大，避免联机空闲连接被过早断开。

### 方式 B：云 PaaS 一键部署（Render / Railway / Zeabur / Fly.io）
- 推送上述文件到 Git 仓库，创建 Web Service。
- Build Command 留空，Start Command 填 `node server.js`，Health Check 填 `/health`。
- 平台会自动提供 HTTPS 域名并代理 WebSocket（前端自动走 `wss://`）。

### 方式 C：临时公网试玩（无需服务器）
```bash
cloudflared tunnel --url http://127.0.0.1:4173
```

## 4. 部署后验收清单
1. 访问 `https://你的域名/health`（或 `http://IP:4173/health`），确认返回 `{"ok":true,...}`。
2. 打开首页，确认能看到经典方块画风与守望先锋风格全屏大厅。
3. 浏览器开 2 个页面：A 点击【4人联机大厅】→【创建 4 人联机房】拿到 4 位房间码，B 打开 `?room=房间码` 加入，确认右上角 4 人栏同步并能开局。
4. 在非 HTTPS 的 `http://IP` 下若浏览器限制自动写入剪贴板，手动复制地址栏或输入 4 位房间码进房同样正常。

## 5. 架构备注
- 联机为**房主权威模式**（单房 4 人实测带宽约 `15 KB/s`，内存占用极低）。
- 房主浏览器切后台可能被节流降频，联机时保持房主页面在前台即可。
