# 成语接龙｜项目规约


## 游戏定位与核心循环

- **定位**　喜爱汉语文字游戏的玩家在碎片时间中通过选择同音、同调或同字接龙获得边玩边学的落印反馈。
- **核心循环**　观察尾音 → 点选四字 → 自动落印 → 在稳接与暴击间取舍。
- **平台与技术栈**　TapTap Play · HTML5 · WebGL2 · Web Audio。

## 目录与入口

- `mygame/idiom-chain/` 是独立 Git 仓库与独立 Cindy 项目。开发、插件调用、审核与实测均在此项目中进行。
- `AGENTS.md` 为本规约，`docs/one-pager.md` 定义本期范围与验收条件，`docs/style-anchor.md` 记录视觉和交互锚点。
- 启动入口 index.html，玩法代码 src/，素材 dict-core.json 与 packs/，构建产物 根目录 game.js，验真证据 本地 .evidence/ 与 .xd-quality/。

## 分支与交接

- 主干为 main（尚未创建），开发分支按 feat/idiom-chain-mvp 命名。额外工作树放在工作室根目录下的 `_worktrees/idiom-chain/<branch>/`。切换任务先核对项目、路径、分支和写入者。
- 同一 worktree 同时只允许一名写入者。审核与实测期间开发不得改代码、提交或覆写构建产物，待占用结束再继续。
- 未参与本次实现的会话负责独立只读首审。交接版本、验收条件与试玩入口，不预填开发自评或预设结论。真机或实玩后由白阁老汇总证据，交 Lee 验收。
- 立项方向、重大改动、美术定调、Git 提交、合并主干、推送、打 Tag、删除目录以及下列平台高危操作均须 Lee 明确确认。优先用官方 Cindy 插件，禁止用外部脚本或 CLI 绕过工作流和安全门禁。

## TapTap Play｜启动、预览、构建与验真

- [ ] **初始化与本地启动**　首次用 `init_game`，愿望来源填 `wishId` 本项目省略。日常用 `preview_game` 启动本地实时预览，进入 一心二用。
- [ ] **适配与实玩**　先看单屏，再用 `wall` 检查 5 种尺寸，最后手机扫码完成 接龙、扩盘、结算与重开。
- [ ] **构建**　本机 npm run build 生成两层词库和 game.js。
- [ ] **验真**　运行 `check_game` 与 `verify_game`。迭代快测用 `quick: true`，正式验收跑全尺寸并记录 本地 .xd-quality/report.json。
- **红线**　封面先 `draft` 预览，Lee 确认后再 `apply`。发布、送审推荐、回滚及回复玩家（含愿望原帖）须分别取得 Lee 明确授权。

## 当前里程碑与已知禁区

- **当前里程碑**　一命接龙。在 320×568 至桌面横屏 完成 连续五次接龙 后，应观察到 十二字盘，失误一次进入结算。
- **已知禁区**　无联网玩法、不得操作同级游戏目录；词源已替换为 MIT 许可 `pwxcoo/chinese-xinhua`（见 `docs/LEXICON_LICENSE.md`），正式封面草稿 `cover-draft.webp` 待 Lee 确认 `apply`。
