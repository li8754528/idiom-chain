# 成语接龙 · Idiom Chain

TapTap Play 本地试玩版。入口是项目根的 `index.html`，使用官方 Play 工作台打开该目录进行预览。无需联网获取运行资源。没有提交、远程仓库和正式封面。

## 本地复验

在本机项目目录执行。使用 Node 22、系统 Command Line Tools 的 Python 3.9 和 Git，以及系统 Chrome。npm 依赖用锁文件固定，当前设备已有离线缓存。

```sh
export PATH="/Library/Developer/CommandLineTools/usr/bin:$PATH"
npm install --offline --ignore-scripts --no-audit --no-fund
npm run build
npm test
npm run browser
```

在独立游戏项目内运行 Play 插件的 `check_game` 和 `verify_game(fresh=true)`。在父项目派单中须显式指定 `dir=idiom-chain` 并核对返回的 gameDir。CLI 由插件托管。独立审核期间仅读取现有代码和证据，复跑会覆盖产物与截图。

- `tools/lexicon.py` 读取 MIT 许可的开源成语数据集 `pwxcoo/chinese-xinhua`（锁定提交 `fe6d6c2e8baa82187f4c96bbe042e43f96c05666`，离线快照带 SHA-256 校验，见 `docs/LEXICON_LICENSE.md`），仅选四字四音节有效词条，并补充获批的两条起手常用语（`一心二用`、`涌泉相报`）。按音节剔除出度不足者，保留双向可达交集、正反生成树和每音至少三条非自环边，确保缩表后仍强连通。首字三重索引在运行时建立；简义过滤单字注解与义项号，优先提取核心比喻/释义主句。
- `tools/ids.txt` 是脚本维护的只追加不重排表，行号减一即持久 ID。旧词源替换后保留 2,796/3,000 条原有 ID，新增词仅顺延追加，核心库与全量库 ID 严格一致。`dict-core.json` 与 `packs/dict-full.json` 均为确定性开源构建产物，可直接离线运行与分发。
- `tools/build.mjs` 将 `src/main.js` 及依赖合入 `game.js`，用 gzip 逐个计算入口文件，双语按同时加载计上界。场景和材质在 `scene.js`、`mesh.js`、`theme.js`，逻辑和存档在 `engine.js`，音效在 `audio.js`。
- `tools/check.test.mjs` 直接导入实现和生成词库。`tools/browser.mjs` 用隔离的无头 Chrome 读取生产产物，在浏览器内拦截请求返回本地文件，无需启动服务器。503 为全量词库故障注入。另由 tools/regression.mjs 注入 404、损坏 JSON、8 秒超时和长帧，复测故障前后续局、提示、后台切换和重复回溯。每个定位器超时 4.5 秒，整个实测限时 100 秒，脚本结束关闭浏览器。
- `.evidence/` 保留本机复验截图、构建日志和散列，`.xd-quality/` 保留官方自检结果。两者与开发文件均不进入 Play 包。存档保留已落印历史和可复现字盘，不保留未落印的暂选字。第 36、46、56 步分别为 10、9、8 秒。

## 资源与限制

自写 WebGL2 实例化印面和 Canvas 山水、粒子、系统字体、Web Audio 合成音效。无外部字体、图片下载或音频文件。官方模板提供 xd-i18n.js，随包 xd-play.js 1.8.0 仅作接口参考，宿主用键盘映射手柄。cover.webp 为本地程序化测试字卡。

词库主体来自 MIT 许可的公开开源项目 `pwxcoo/chinese-xinhua`（完整许可与溯源见 `docs/LEXICON_LICENSE.md`），已彻底脱离任何商业或系统内置词典。正式封面草稿 `cover-draft.webp`（`600×800` WebP）已提交 `set_cover(action="draft")` 待 Lee 确认，现有 `cover.webp` 暂作本地检查保留；未执行 `apply`、提交、发布或推荐送审。


## 首审返修复验

- 提示仅影响当前步。音韵关系保留，奖励固定 100 分，无额外回时、暴击音画或震动。第十连仍补提示。
- 全量词库不可用且原续局含全量词时，界面提示原档已保留。核心库临时局可以正常操作和结算，仍更新图鉴、星标与最佳分，原续局槽保留供下次加载完整词库后恢复。每次有效计时最多推进 100ms，重复演出遇到的首个超长帧不计时。
- 系统换韵词按落印顺序进入历史，roots 保存系统词 ID，不计步、不计分。旧档若仅记录了当前换韵尾词，恢复时将其补录。旧档从未保存过的更早换韵词无法回溯。
- 窄竖屏提示与回退位于提示行两端。极短横屏扩盘后按 6 列 2 行排布，方向键随列数调整。
