# 词库开源许可与构建溯源说明

《成语接龙》（Idiom Chain）运行期词库（`dict-core.json`、`packs/dict-full.json`）已彻底脱离任何商业或操作系统内置词典，完全基于公开、MIT 许可的开源中华成语数据集离线确定性构建。

## 1. 开源词源信息

- **上游仓库**：[pwxcoo/chinese-xinhua](https://github.com/pwxcoo/chinese-xinhua)
- **数据文件**：`data/idiom.json`（全量 30,895 条中华成语词条）
- **锁定版本（Commit SHA）**：`fe6d6c2e8baa82187f4c96bbe042e43f96c05666`（上游提交时间 `2019-01-17T03:55:09Z`）
- **获取日期**：`2026-12-26`
- **本地离线快照**：`tools/vendor/chinese-xinhua-idiom.json.gz`
  - SHA-256：`8ee0364038c56385e71b13247ff754a92f79384fa969d1829cb6471adc34865b`
- **上游许可证副本**：`tools/vendor/chinese-xinhua-LICENSE.txt`
  - SHA-256：`4cc347022d0f50a5ddd45de1caf34aa1cf6ad71e68fa712b0fd30ab9b05e2da8`

## 2. 补充起手常用语

上游 `chinese-xinhua/data/idiom.json` 未收录获批开场演示的两个四字常用语，由项目自有文案以极简原创释义补齐（见 `tools/lexicon.py` 中 `CUSTOM`）：

1. `一心二用`（`yī xīn èr yòng`）— 现代常用语
2. `涌泉相报`（`yǒng quán xiāng bào`）— 俗谚「滴水之恩，当涌泉相报」

其余全部成语词条（含 `暴风骤雨`、`鱼跃龙门` 及全量 3,000 条词库主体）均直接来自 `pwxcoo/chinese-xinhua`。

## 3. 清洗与稳定 ID 规则

- 清洗上游 OCR 符号（将 `◇` 规范为 `。后`，剔除孤立未配对的右引号 `”`/`’` 与异常符号），空或 `"无"` 出处统一标注为 `常用成语`，超长出处按句界裁剪至 ≤ 84 字。
- 简义 `b`（≤ 18 字）自动过滤单字字义注解片段与义项序号，优先提取完整比喻/释义主句。
- `tools/ids.txt` 采用只追加不重排策略，保证已有词条 ID 跨词源替换与版本升级永久不变，核心词库（380 条）与全量词库（3,000 条）ID 严格对齐且均满足正反向强连通与排除自身最小出度 ≥ 3。

## 4. 复现构建

```sh
cd /Users/zhangmiaomiao/Documents/ai-cindy/mygame/idiom-chain
python3 tools/lexicon.py
```

脚本优先读取并校验 `tools/vendor/chinese-xinhua-idiom.json.gz` 的 SHA-256；若本地无缓存文件，自动按锁定 Commit 从 GitHub / jsDelivr 拉取并生成一致产物，不读取任何本机系统词典。

## 5. 上游许可证原文（MIT License）

```text
MIT License

Copyright (c) 2018 PWXCOO

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
