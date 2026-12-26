# coding: utf-8
"""Build deterministic core/full idiom dictionaries from MIT-licensed pwxcoo/chinese-xinhua."""
import gzip
import hashlib
import json
import re
import unicodedata as ud
import urllib.request
from collections import Counter, defaultdict, deque
from pathlib import Path

SOURCE_REPO = "https://github.com/pwxcoo/chinese-xinhua"
SOURCE_COMMIT = "fe6d6c2e8baa82187f4c96bbe042e43f96c05666"
SOURCE_URLS = [
    f"https://raw.githubusercontent.com/pwxcoo/chinese-xinhua/{SOURCE_COMMIT}/data/idiom.json",
    f"https://cdn.jsdelivr.net/gh/pwxcoo/chinese-xinhua@{SOURCE_COMMIT}/data/idiom.json",
]
CACHE_PATH = Path("tools/vendor/chinese-xinhua-idiom.json.gz")
CACHE_SHA256 = "8ee0364038c56385e71b13247ff754a92f79384fa969d1829cb6471adc34865b"


def bare(p):
    return ud.normalize(
        "NFC",
        "".join(
            c for c in ud.normalize("NFD", p) if c not in "\u0304\u0301\u030c\u0300"
        ),
    )


OCR_SUBS = (
    ("★子", "。猴子"),
    ("★", ""),
    ("⊥", "。和"),
    ("∶", "。好"),
    ("→", "。胡"),
    ("≤", "。很"),
    ("×", "。毫"),
    ("☆", "。侯"),
    ("∠", "。合"),
    ("∥", "。何"),
    ("￠", "。洪"),
    ("≌", "；赫"),
    ("＝", "等于"),
    ("０", "〇"),
    ("．", "。"),
)
ALLOWED_TEXT = re.compile(
    r"^[\u4e00-\u9fff\u3007○0-9a-zA-Z，。、；：？！“”‘’「」『』《》（）〈〉·—…\-\s①②③④⑤⑥⑦⑧⑨⑩\[\]()～.]+$"
)
FORBIDDEN_OCR = set("⊥∶→≤×☆∠∥≌◇★￠＝０．'\"?")


def strip_unmatched_quotes(text, left, right):
    keep = [True] * len(text)
    stack = []
    for i, ch in enumerate(text):
        if ch == left:
            stack.append(i)
        elif ch == right:
            if stack:
                stack.pop()
            else:
                keep[i] = False
    for i in stack:
        keep[i] = False
    return "".join(ch for i, ch in enumerate(text) if keep[i])


def clean_text(s):
    s = re.sub(r"\s+", " ", (s or "").replace("\u3000", " ")).strip()
    # Upstream OCR encodes "。后" as "◇" and other "。<char>" transitions as math symbols.
    s = re.sub(r"[。；，]?\s*◇\s*", "。后", s)
    for bad, good in OCR_SUBS:
        if bad in s:
            if good[0] in "。；":
                s = re.sub(r"[。；，]?\s*" + re.escape(bad) + r"\s*", good, s)
            else:
                s = s.replace(bad, good)
    # Normalize mixed fullwidth/ASCII quotes and question marks in classical citations.
    s = s.replace("?'", "？’").replace("?", "？")
    s = re.sub(r"'([^'\n]{1,40})'", r"‘\1’", s)
    s = s.replace("'", "’").replace('"', "")
    for left, right in (("“", "”"), ("‘", "’"), ("「", "」"), ("『", "』")):
        s = strip_unmatched_quotes(s, left, right)
    # Repair leading book title missing opening "《" (e.g. "汉书·梅福传》").
    if s.count("《") < s.count("》"):
        s = re.sub(r"^([^《》]{1,24}》)", r"《\1", s)
    s = re.sub(r"([。；！？])\1+", r"\1", s)
    return s.strip()


def clean_source(s):
    s = clean_text(s).rstrip("：:")
    if not s or s == "无":
        return "常用成语"
    if len(s) > 84:
        first = re.split(r"(?<=[。！？])", s)[0].strip()
        if 8 <= len(first) <= 84:
            s = first
        else:
            s = s[:83].rstrip("，、；：（([“‘「『《") + "…"
        for left, right in (("“", "”"), ("‘", "’"), ("「", "」"), ("『", "』"), ("（", "）"), ("(", ")"), ("《", "》")):
            s = strip_unmatched_quotes(s, left, right)
    return s


def trim_short(text):
    t = text.strip()
    if len(t) > 18:
        no_paren = re.sub(r"（[^）]*）|\([^)]*\)", "", t).strip("，、；： ")
        if 6 <= len(no_paren) <= 18:
            t = no_paren
    if len(t) > 18:
        t = t[:17]
        # Drop any unclosed trailing parenthetical note before ellipsis.
        t = re.sub(r"[（(][^）)]*$", "", t)
        t = t.rstrip("，、；： （([“‘「『《")
        if t and len(t) < 18:
            t = t + "…"
    for left, right in (("“", "”"), ("‘", "’"), ("「", "」"), ("『", "』"), ("（", "）"), ("(", ")"), ("《", "》")):
        t = strip_unmatched_quotes(t, left, right)
    return t.strip()


def make_short(d):
    cleaned = re.sub(r"[①②③④⑤⑥⑦⑧⑨⑩]", "", d)
    pieces = [x.strip() for x in re.split(r"[。；]", cleaned) if x.strip()]
    gloss = re.compile(
        r"^(?:[\u4e00-\u9fff、]{1,4}(?:指|是|即|同|犹|谓|意思|通|本指)|[^\u4e00-\u9fff]*[：:])"
    )
    # Also filter bare word-gloss fragments like "暴、骤急速，突然" or "鸣鸟叫".
    def is_gloss(piece):
        if gloss.search(piece):
            return True
        if len(piece) <= 6 and not any(k in piece for k in ("比喻", "形容", "指", "表示", "谓")):
            return True
        return False

    good = [x for x in pieces if not is_gloss(x)]
    pool = good or pieces
    preferred = [
        x for x in pool if any(k in x for k in ("比喻", "形容", "现多指", "多指", "泛指", "指"))
    ]
    for group in (preferred, pool):
        for x in reversed(group):
            t = re.sub(r"（[^）]*）|\([^)]*\)", "", x).strip("，、；： ") if len(x) > 18 else x
            if 6 <= len(t) <= 18:
                return trim_short(t)
    for group in (preferred, pool):
        for x in reversed(group):
            base = re.sub(r"（[^）]*）|\([^)]*\)", "", x).strip("，、；： ")
            clauses = [c.strip() for c in re.split(r"[，,]", base) if c.strip()]
            for c in clauses:
                if 6 <= len(c) <= 18:
                    return trim_short(c)
    base = (preferred or pool)[-1] if (preferred or pool) else d
    return trim_short(base)


def verify_row_text(row):
    for field in ("b", "d", "s"):
        t = row[field]
        assert t and ALLOWED_TEXT.fullmatch(t), f"Non-whitelist char in {row['w']}.{field}: {t!r}"
        assert not (FORBIDDEN_OCR & set(t)), f"Forbidden OCR symbol in {row['w']}.{field}: {t!r}"
        for left, right in (("“", "”"), ("‘", "’"), ("「", "」"), ("『", "』"), ("（", "）"), ("(", ")"), ("《", "》")):
            assert t.count(left) == t.count(right), f"Unbalanced {left}{right} in {row['w']}.{field}: {t!r}"
    assert len(row["b"]) <= 18, f"Brief summary too long for {row['w']}: {row['b']!r}"


def load_upstream():
    if CACHE_PATH.exists():
        digest = hashlib.sha256(CACHE_PATH.read_bytes()).hexdigest()
        if digest != CACHE_SHA256:
            raise SystemExit(
                f"Checksum mismatch for {CACHE_PATH}: expected {CACHE_SHA256}, got {digest}"
            )
        return json.load(gzip.open(CACHE_PATH, "rt", encoding="utf-8"))
    CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
    last_err = None
    for url in SOURCE_URLS:
        try:
            with urllib.request.urlopen(url, timeout=30) as resp:
                raw_bytes = resp.read()
            rows = json.loads(raw_bytes.decode("utf-8"))
            with gzip.open(CACHE_PATH, "wb", compresslevel=9) as f:
                f.write(raw_bytes)
            return rows
        except Exception as err:
            last_err = err
    raise SystemExit(f"Unable to fetch open-source idiom dataset: {last_err}")


def read():
    rows = load_upstream()
    words = {}
    for x in rows:
        w = (x.get("word") or "").strip()
        if not re.fullmatch(r"[\u4e00-\u9fff]{4}", w):
            continue
        p_raw = (
            (x.get("pinyin") or "")
            .strip()
            .lower()
            .replace("ɡ", "g")
            .replace("ɑ", "a")
        )
        p = re.split(r"\s+", p_raw)
        d = clean_text(x.get("explanation"))
        s = clean_source(x.get("derivation"))
        if (
            len(p) == 4
            and d
            and all(re.fullmatch(r"[a-zü]+", bare(tok)) for tok in p)
        ):
            words.setdefault(w, (" ".join(p), d, s))
    return words


# The two approved common-expression openers not listed in chinese-xinhua.
CUSTOM = {
    "一心二用": (
        "yī xīn èr yòng",
        "同时把心思用在两件事情上，形容做事不专心。",
        "现代常用语",
    ),
    "涌泉相报": (
        "yǒng quán xiāng bào",
        "受过微小的恩惠，也要尽力厚报。",
        "俗谚「滴水之恩，当涌泉相报」",
    ),
}

GROUPS = [
    "水河海湖泉江波雨潮泽浪流舟洋滴泥涛",
    "火焰炎烧燃灯烛炉炭热烟焦",
    "风云气吹飘",
    "雷电霆闪震",
    "花草树木桃李松竹柳叶林春兰梅芳",
    "金玉银珠宝锦钱铜铁璧",
    "龙凤虎兽马鸟鱼鹿蛇鹤鸡牛象犬羊燕",
    "刀兵剑弓箭枪战戈甲武锋军",
    "星月日光天夜明阳晨霞",
    "山石峰岩地岳谷壁土路",
    "冰霜寒冬雪冷冻凉",
    "心情意喜怒悲愁爱笑忧惊泪思惧胆恨志",
]
TAGS = {
    "涌泉相报": 0,
    "暴风骤雨": 2,
    "鱼跃龙门": 6,
    "雷厉风行": 3,
    "水深火热": 1,
    "天寒地冻": 10,
    "一心二用": 11,
    "风花雪月": 8,
    "金戈铁马": 7,
    "心花怒放": 4,
    "画龙点睛": 6,
    "雪上加霜": 10,
    "冰天雪地": 10,
}
FAVOR = """一心二用 涌泉相报 暴风骤雨 鱼跃龙门 门当户对 对牛弹琴 琴棋书画 画龙点睛 一马当先 一心一意 画蛇添足 一生一世 一往无前 一帆风顺 千军万马 马到成功 天长地久 百发百中 万众一心 目中无人 心想事成 三心二意 大快人心 大智大勇 用兵如神 永无止境 勇往直前 用武之地 风起云涌 水落石出 龙马精神 生龙活虎 龙飞凤舞 雷厉风行 花好月圆 水深火热
天寒地冻 金玉良言 星火燎原 刀山火海 冰天雪地 火上加油 暴跳如雷 山清水秀 心花怒放 风和日丽 人山人海 山高水长 青山绿水 水到渠成 大显身手 风花雪月 春暖花开 柳暗花明 一箭双雕 一鸣惊人 不三不四 不可思议 一言为定 十全十美 百里挑一 一举两得 石破天惊 雪上加霜 志同道合 寸步难行 大公无私 无中生有 出生入死
水滴石穿 妙笔生花 金戈铁马 无忧无虑 走马观花 名正言顺 包罗万象 宝刀未老 抱薪救火 百无一用 千言万语 万里无云 明月清风 忘恩负义 对答如流 万紫千红 日新月异 一目了然 东山再起 九牛一毛 一视同仁 小心翼翼 手舞足蹈 车水马龙 望子成龙 龙生九子 眉开眼笑 连绵不断 井井有条 人来人往 大吃一惊 不约而同 无能为力 自言自语""".split()


def tag(w):
    return TAGS.get(
        w, next((i for i, chars in enumerate(GROUPS) if set(chars) & set(w)), 12)
    )


def build():
    raw = read()
    raw.update(CUSTOM)
    A = {w: bare(p.split()[0]) for w, (p, d, s) in raw.items()}
    B = {w: bare(p.split()[-1]) for w, (p, d, s) in raw.items()}
    ids_path = Path("tools/ids.txt")
    old = ids_path.read_text(encoding="utf-8").splitlines() if ids_path.exists() else []
    old_pos = {w: i for i, w in enumerate(old)}
    freq = Counter("".join(raw))

    def rank(w):
        return (
            FAVOR.index(w) if w in FAVOR else 999,
            0 if w in old_pos else 1,
            old_pos.get(w, 99999),
            0 if raw[w][2] != "常用成语" else 1,
            -sum(min(freq[c], 110) for c in w),
            w,
        )

    order = sorted(raw, key=rank)

    def tree(edges, a, b):
        graph = defaultdict(list)
        for w in edges:
            graph[a[w]].append(w)
        seen = {"yi"}
        q = deque(seen)
        keep = set()
        while q:
            for w in graph[q.popleft()]:
                if b[w] not in seen:
                    seen.add(b[w])
                    q.append(b[w])
                    keep.add(w)
        return seen, keep

    def select(size, limit, prior, seed_nodes=()):
        weight = Counter(A.values()) + Counter(B.values())
        nodes = (
            set(sorted(weight, key=lambda a: (-weight[a], a))[:limit])
            | {
                "yi",
                "yong",
                "bao",
                "yu",
                "men",
                "long",
                "shui",
                "huo",
                "feng",
                "tian",
                "xin",
                "bing",
                "lei",
                "hua",
                "jin",
                "shan",
                "xing",
                "dao",
                "xue",
            }
            | {A[w] for w in prior}
            | set(seed_nodes)
        )
        while True:
            edges = [w for w in order if A[w] in nodes and B[w] in nodes]
            counts = Counter(A[w] for w in edges if A[w] != B[w])
            f, ft = tree(edges, A, B)
            r, rt = tree(edges, B, A)
            live = {x for x in f & r if counts[x] >= 3}
            if live == nodes:
                break
            nodes = live
        keep = set(prior) | ft | rt | set(FAVOR).intersection(edges)
        assert keep.issubset(edges)
        for node in sorted(nodes):
            k = sum(A[w] == node and B[w] != node for w in keep)
            for w in edges:
                if k >= 3:
                    break
                if A[w] == node and B[w] != node and w not in keep:
                    keep.add(w)
                    k += 1
        print(
            "syllables",
            len(nodes),
            "available",
            len(edges),
            "mandatory",
            len(keep),
            "opening",
            FAVOR[:4],
        )
        assert len(keep) <= size <= len(edges)
        for w in edges:
            if len(keep) == size:
                break
            keep.add(w)
        assert tree(sorted(keep), A, B)[0] == nodes == tree(sorted(keep), B, A)[0]
        return keep

    # Preserve syllable coverage of existing IDs so surviving words keep stable IDs.
    old_nodes = {A[w] for w in old if w in raw} | {B[w] for w in old if w in raw}
    core = select(380, 72, [])
    full = select(3000, 0 if len(old_nodes) >= 200 else 225, core, seed_nodes=old_nodes)
    keys = old + sorted(full - set(old), key=lambda w: (w not in core, rank(w)))
    assert (
        len(set(keys)) == len(keys) <= 4096
    ), "Increase save bitset capacity before allocating more IDs"
    reused = len(full & set(old))
    print(f"stable IDs preserved {reused}/{len(full)} appended {len(keys) - len(old)} total_keys {len(keys)}")
    for path, words in [("dict-core.json", core), ("packs/dict-full.json", full)]:
        count = Counter(A[w] for w in words)
        degree = min(count[B[w]] - int(A[w] == B[w]) for w in words)
        assert degree >= 3 and all(w in words for w in FAVOR[:4])
        tags = Counter(tag(w) for w in words)
        print(path, len(words), "min nonself", degree, "tags", sorted(tags.items()))
        assert set(range(12)) <= set(tags)
        rows = []
        for i, w in enumerate(keys):
            if w not in words:
                continue
            p, d, s = raw[w]
            row = dict(id=i, w=w, p=p, d=d, s=s, b=make_short(d), t=tag(w))
            verify_row_text(row)
            rows.append(row)
        Path(path).write_text(
            json.dumps(rows, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
    ids_path.write_text("\n".join(keys) + "\n", encoding="utf-8")


if __name__ == "__main__":
    build()
