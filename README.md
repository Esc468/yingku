# 映库 CineBase

> 纯静态影视聚合站：浏览最新上线的 **电影 / 剧集 / 动漫 / 综艺 / 短剧 / MV**，即点即看。
> 无后端、无数据库，直接部署在 GitHub Pages，数据由 GitHub Actions 定时更新。

**仓库**：https://github.com/Esc468/yingku　　**站点**：https://esc468.github.io/yingku/

## 功能

| 模块 | 说明 |
| --- | --- |
| 首页 | 大图轮播推荐（从电影/剧集/动漫/综艺里挑）、右侧「刚刚更新」榜单、7 个分类横滑片单 |
| 片库 | 分类 / 类型 / 年份 / 地区筛选，最新·评分·名称排序，分页 |
| 搜索 | 本地索引秒搜（片名、类型、地区、年份），按 `/` 直达搜索框 |
| 播放页 | HLS(m3u8) 播放、多线路切换、剧集选择、自动连播、断点续播 |
| 个人 | 收藏、观看历史、继续观看（浏览器本地存储，不上传服务器） |
| 响应式 | 桌面 / 平板 / 手机三端适配 |

## 技术栈

- 原生 HTML + CSS + JavaScript，**零构建、零依赖**（只有 hls.js 走 CDN）
- 数据抓取：`scripts/crawl.py`（标准库实现，抓苹果 CMS v10 采集接口）
- 数据快照：`data/*.json`（当前约 1090 条、3MB），站点用 `fetch` 读本地 JSON，因此**不依赖接口 CORS**
- 自动更新 + 部署：`.github/workflows/deploy.yml`，每 6 小时抓一次、提交数据并发布 Pages

## 部署到 GitHub Pages

1. 仓库保持 **Public**（私有仓库用 Pages 需付费套餐）。
2. **首次需要手动开启一次**：打开 `Settings → Pages → Build and deployment`，把 `Source` 选为 **GitHub Actions** 后记得点 **Save**。
   原因：Actions 自带的 `GITHUB_TOKEN` 只有仓库读写权限，没有「创建 Pages 站点」所需的 admin 权限，这一步无法全自动。
3. 开启后**不需要手动找 Run workflow**——默认分支上任何一次 push 都会自动触发 `Build & Deploy`，也可以等下一个整点的定时任务。
   1～2 分钟后访问 `https://<你的用户名>.github.io/<仓库名>/` 即可。
4. 若 Actions 里看不到「Run workflow」按钮：先点左侧工作流名 `Build & Deploy` 进入它自己的页面，按钮在右上角。

## 更新数据

### 自动（推荐）
`.github/workflows/deploy.yml` 默认每 6 小时跑一次；想立刻更新，随便改一个文件 push 上去即可触发。

### 手动
```bash
python3 scripts/crawl.py          # 全量抓取，约 1 分钟
python3 scripts/crawl.py --quick  # 每类只抓 1 页，调试用
```

## 换数据源

打开 `scripts/crawl.py`，改这两个位置即可：

```python
SOURCES = ["https://你的采集接口/api.php/provide/vod/"]   # 苹果CMS v10 / MacCMS 均可
PLAN = { "movie": ([6,7,8,...], 2) }                      # 每个分类抓几页
```

`BLOCK_IDS` 里是屏蔽的分类 id（成人 / 擦边内容默认不采集）。

## 播放说明（重要）

采集站给的 `m3u8` 多在不带 `Access-Control-Allow-Origin` 的 CDN 上，浏览器用 hls.js 拉流会被 CORS 拦。

站内已做三级兜底：

1. **自动换线路**：一条线路失败自动切下一条（数据里已按片名补了第二路备用源）。
2. **代理播放**：播放失败面板里点「设置代理」，填入形如 `https://corsproxy.io/?url=` 的前缀，会把清单与分片的请求都转发过去（实验性，取决于代理是否放行）。
3. **复制地址 / 新窗口打开**：把 m3u8 丢给 VLC、PotPlayer、Infuse 等本地播放器，一定能播。

想要稳定在线播放，正规做法是自建一个反代（Cloudflare Worker / Vercel Edge Function 都行），把 `<视频地址>` 转成 `你的代理?url=<视频地址>`，再填进上面的「设置代理」。

## 目录结构

```
.
├── index.html               首页
├── list.html                片库 / 搜索 / 筛选
├── play.html                播放页
├── assets/css/app.css       全站样式
├── assets/js/core.js        数据层 + 卡片 / 头部 / 存储
├── assets/js/home.js        首页逻辑
├── assets/js/list.js        片库逻辑
├── assets/js/play.js        播放器逻辑
├── data/                    数据快照（自动生成）
├── scripts/crawl.py         抓取脚本
└── .github/workflows/       部署 + 定时更新数据
```

## 免责声明

本项目是**前端演示 / 技术学习**性质的聚合界面：仓库内不存储、不转码、不上传任何视频文件，
片名、海报、播放地址均来自第三方公开采集接口，版权归原权利人所有。
请勿用于商业用途；如权利人希望下线相关内容，请提交 Issue，维护者会移除对应条目。
