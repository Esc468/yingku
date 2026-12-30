#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Multi-source crawler for maccms-v10 (苹果CMS) APIs.

Output: data/*.json, consumed by a pure static site (no backend, no CORS).

  python3 scripts/crawl.py               # full run
  python3 scripts/crawl.py --quick       # 1 page per type (debug)
  python3 scripts/crawl.py --out /tmp/d  # write elsewhere (dry run)
"""
import json, os, re, time, random, argparse
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlencode
from urllib.request import Request, urlopen

# source list: (tag, api base, group). Same group = mirror, only first working one is used.
SOURCES = [
    ("wujin",   "https://api.wujinapi.com/api.php/provide/vod/", "wujin"),
    ("wujin2",  "https://api.wujinapi.me/api.php/provide/vod/",  "wujin"),
    ("guangsu", "https://api.guangsuapi.com/api.php/provide/vod/", "guangsu"),
    ("mdzy",    "https://www.mdzyapi.com/api.php/provide/vod/", "mdzy"),
    ("ffzy",    "https://api.ffzyapi.com/api.php/provide/vod/", "ffzy"),
    ("baidu",   "https://api.apibdzy.com/api.php/provide/vod/", "baidu"),
    ("zuid",    "https://api.zuidapi.com/api.php/provide/vod/", "zuid"),
]

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")

# type-name -> tab; first match wins. Order matters: 剧情片 must hit movie, not tv.
TAB_RULES = [
    ("mv",    ["演唱会", "音乐", "MV", "现场", "歌友", "舞台"]),
    ("drama", ["短剧", "爽剧", "女频", "总裁", "重生", "穿越", "脑洞"]),
    ("anime", ["动漫", "动画", "国漫", "番剧", "漫剧"]),
    ("show",  ["综艺", "真人秀", "脱口秀", "访谈", "晚会"]),
    ("movie", ["电影", "片", "Netflix", "邵氏", "纪录片"]),
    ("tv",    ["剧", "电视", "连续", "美剧", "韩剧", "日剧", "泰剧"]),
]
BLOCK_KW = ["伦理", "三级", "里番", "写真", "两性", "擦边", "情色", "成人", "福利",
            "体育", "足球", "篮球", "台球", "赛事", "预告", "解说", "资讯", "公告",
            "头条", "其他赛事", "短片"]

# normalize category names so chips stay clean
TYPE_ALIAS = {
    "记录片": "纪录片",
    "电影片": "电影", "电视剧": "连续剧",
    "动漫电影": "动画电影", "中国动漫": "国产动漫", "日本动漫": "日韩动漫",
    "大陆剧": "国产剧", "港台剧": "香港剧", "港澳剧": "香港剧",
    "韩剧": "韩国剧", "日剧": "日本剧", "泰剧": "泰国剧",
    "大陆综艺": "内地综艺", "Netflix自制剧": "Netflix剧",
    "AI漫剧": "漫剧", "年代穿越": "穿越", "穿越年代": "穿越",
    "言情总裁": "总裁", "重生民国": "重生",
}

PAGES = {"movie": 2, "tv": 2, "anime": 2, "show": 2, "drama": 2, "mv": 2}
LIMIT = {"latest": 200, "movie": 260, "tv": 200, "anime": 180,
         "show": 100, "drama": 200, "mv": 80}
EP_CAP = {"show": 40, "anime": 60, "tv": 60, "drama": 100, "movie": 1, "mv": 1}
KEEP_RATIO = 0.55   # keep old file when new result is < 55% of it
KEEP_RATIO_TAB = {"mv": 0.25}   # mv is a thin tab, allow replacing a dirty old file
# per-tab quota for the mixed latest feed, so one fast-updating genre cannot flood it
LATEST_QUOTA = {"movie": 60, "tv": 55, "anime": 40, "show": 25, "drama": 30, "mv": 20}
MAX_EP = 120        # max episodes per line
MAX_LINE = 4        # max lines per title
DATA_VER = 2        # v2: episodes as [name,url]

TABS = ("latest", "movie", "tv", "anime", "show", "drama", "mv")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data")


def api_get(base, params, tries=2, timeout=18):
    for i in range(tries):
        url = base + "?" + urlencode(params)
        try:
            req = Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urlopen(req, timeout=timeout) as r:
                d = json.loads(r.read().decode("utf-8", "ignore"))
            if isinstance(d, dict):
                return d
        except Exception:
            pass
        time.sleep(0.6 + i * 1.2 + random.random())
    return None


def clean(txt, limit=180):
    if not txt:
        return ""
    txt = re.sub(r"<[^>]+>", "", str(txt))
    txt = re.sub(r"&[a-z]+;", " ", txt)
    return re.sub(r"\s+", " ", txt).strip()[:limit]


def tab_of(type_name):
    for kw in BLOCK_KW:
        if kw in type_name:
            return None
    for tab, kws in TAB_RULES:
        for kw in kws:
            if kw in type_name:
                return tab
    return None


def parse_plays(vod, max_ep=MAX_EP):
    froms = [x.strip() for x in str(vod.get("vod_play_from") or "").split("$$$") if x.strip()]
    groups = [x for x in str(vod.get("vod_play_url") or "").split("$$$")]
    out, seen_sig = [], set()
    for idx, g in enumerate(groups):
        urls, seen_u = [], set()
        for part in g.split("#"):
            if "$" not in part:
                continue
            name, _, link = part.partition("$")
            link = link.strip()
            if not link.startswith("http") or link in seen_u:
                continue
            seen_u.add(link)
            urls.append([clean(name, 24) or f"第{len(urls)+1}集", link])
            if len(urls) >= max_ep:
                break
        if not urls:
            continue
        sig = urls[0][1]
        if sig in seen_sig:
            continue
        seen_sig.add(sig)
        out.append({"from": froms[idx] if idx < len(froms) else f"源{idx+1}",
                    "n": len(urls), "urls": urls})
    return out[:MAX_LINE]


def slim(vod):
    tn = clean(vod.get("type_name"), 20)
    tn = TYPE_ALIAS.get(tn, tn)
    tab = tab_of(tn)
    if not tab:
        return None
    plays = parse_plays(vod, EP_CAP.get(tab, MAX_EP))
    if not plays:
        return None
    pic = vod.get("vod_pic") or vod.get("vod_pic_thumb") or ""
    name = clean(vod.get("vod_name"), 60)
    if not name:
        return None
    return {
        "id": str(vod.get("vod_id")),
        "name": name,
        "pic": pic if str(pic).startswith("http") else "",
        "remarks": clean(vod.get("vod_remarks"), 20),
        "year": str(vod.get("vod_year") or ""),
        "area": clean(vod.get("vod_area"), 12),
        "tid": int(vod.get("type_id") or 0),
        "type": tn,
        "score": str(vod.get("vod_score") or ""),
        "time": str(vod.get("vod_time") or ""),
        "total": vod.get("vod_total") or 0,
        "actor": clean(vod.get("vod_actor"), 80),
        "director": clean(vod.get("vod_director"), 40),
        "blurb": clean(vod.get("vod_blurb") or vod.get("vod_content"), 120),
        "src": plays,
        "_tab": tab,
    }


def key_of(it):
    k = re.sub(r"[\s\-—:：·,，.。!！?？'\"()（）\[\]【】]", "", it["name"]).lower()
    return k + "|" + (it.get("year") or "")


def merge(bucket, it):
    """same title across sources: union lines, keep the richer metadata"""
    k = key_of(it)
    cur = bucket.get(k)
    if not cur:
        bucket[k] = it
        return
    have = {s["urls"][0][1] for s in cur.get("src", [])}
    for s in it.get("src", []):
        if len(cur["src"]) >= MAX_LINE:
            break
        if s["urls"][0][1] in have:
            continue
        have.add(s["urls"][0][1])
        cur["src"].append(s)
    for f in ("pic", "blurb", "actor", "director", "area", "score", "remarks", "year"):
        if not cur.get(f) and it.get(f):
            cur[f] = it[f]
    if len(it.get("blurb") or "") > len(cur.get("blurb") or ""):
        cur["blurb"] = it["blurb"]
    try:
        cur["total"] = max(int(cur.get("total") or 0), int(it.get("total") or 0))
    except Exception:
        pass


def discover(base):
    d = api_get(base, {"ac": "list"})
    out = []
    for c in (d or {}).get("class") or []:
        try:
            out.append((int(c.get("type_id")), clean(c.get("type_name"), 20)))
        except Exception:
            pass
    return out


def crawl_source(tag, base, quick=False):
    classes = discover(base)
    if not classes:
        print(f"[skip] {tag}: no class list")
        return {}
    tasks = []
    for tid, tn in classes:
        tab = tab_of(TYPE_ALIAS.get(tn, tn))
        if not tab:
            continue
        for p in range(1, (1 if quick else PAGES.get(tab, 2)) + 1):
            tasks.append((tid, p))

    def work(t):
        tid, pg = t
        d = api_get(base, {"ac": "detail", "t": tid, "pg": pg})
        return [x for x in (slim(v) for v in (d or {}).get("list") or []) if x]

    got = {}
    with ThreadPoolExecutor(max_workers=10) as ex:
        for batch in ex.map(work, tasks):
            for it in batch:
                got.setdefault(it["_tab"], []).append(it)
    print(f"[{tag}] types={len(classes)} req={len(tasks)} got={sum(len(v) for v in got.values())}")
    return got


def dump(path, tab, items, cats=None):
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"v": DATA_VER, "tab": tab, "count": len(items),
                   "updated": time.strftime("%Y-%m-%d %H:%M"),
                   "cats": cats or {}, "items": items},
                  f, ensure_ascii=False, separators=(",", ":"))


def build(quick=False, out_dir=None):
    out = out_dir or OUT
    os.makedirs(out, exist_ok=True)
    per_tab, used, groups = {}, [], set()
    for tag, base, group in SOURCES:
        if group in groups:
            print(f"[skip] {tag}: same source as a working one")
            continue
        try:
            got = crawl_source(tag, base, quick)
        except Exception as e:  # noqa
            print(f"[warn] {tag}: {e}")
            got = {}
        if not got:
            continue
        used.append(tag)
        groups.add(group)
        for tab, items in got.items():
            b = per_tab.setdefault(tab, {})
            for it in items:
                merge(b, it)
        time.sleep(0.3)

    result = {}
    for tab, bucket in per_tab.items():
        items = list(bucket.values())
        for it in items:
            it.pop("_tab", None)
        items.sort(key=lambda x: x.get("time") or "", reverse=True)
        result[tab] = items

    pool = {}
    for tab in TABS[1:]:
        for it in (result.get(tab) or [])[:LATEST_QUOTA.get(tab, 30)]:
            merge(pool, json.loads(json.dumps(it, ensure_ascii=False)))
    result["latest"] = sorted(pool.values(), key=lambda x: x.get("time") or "", reverse=True)

    summary = {}
    for tab in TABS:
        items = (result.get(tab) or [])[:LIMIT.get(tab, 200)]
        path = os.path.join(out, f"{tab}.json")
        old = 0
        if os.path.exists(path):
            try:
                old = int(json.load(open(path, encoding="utf-8")).get("count") or 0)
            except Exception:
                old = 0
        kr = KEEP_RATIO_TAB.get(tab, KEEP_RATIO)
        if old and len(items) < old * kr:
            print(f"[keep] {tab}: new {len(items)} < old {old}*{kr}, keep old file")
            summary[tab] = old
            continue
        cats = {}
        for it in items:
            cats[it["type"]] = cats.get(it["type"], 0) + 1
        cats = dict(sorted(cats.items(), key=lambda x: -x[1])[:18])
        dump(path, tab, items, cats)
        summary[tab] = len(items)
        print(f"{tab:7s} {len(items):4d} items {os.path.getsize(path)/1024:8.1f} KB  cats={len(cats)}")

    idx, seen = [], set()
    for tab in TABS:
        fp = os.path.join(out, f"{tab}.json")
        if not os.path.exists(fp):
            continue
        for it in json.load(open(fp, encoding="utf-8")).get("items", []):
            if it["id"] in seen:
                continue
            seen.add(it["id"])
            idx.append({"i": it["id"], "n": it["name"], "t": it["type"], "y": it["year"],
                        "a": it["area"], "r": it["remarks"], "p": it["pic"], "k": tab})
    idx.sort(key=lambda x: str(x["i"]), reverse=True)
    with open(os.path.join(out, "search.json"), "w", encoding="utf-8") as f:
        json.dump({"v": DATA_VER, "count": len(idx), "items": idx}, f,
                  ensure_ascii=False, separators=(",", ":"))
    print(f"search  {len(idx):4d} items")

    cats_all = {}
    for tab in result:
        if tab == "latest":
            continue
        for it in result[tab]:
            cats_all[it["type"]] = cats_all.get(it["type"], 0) + 1
    with open(os.path.join(out, "meta.json"), "w", encoding="utf-8") as f:
        json.dump({"updated": time.strftime("%Y-%m-%d %H:%M"),
                   "sources": used,
                   "tabs": {k: {"count": v} for k, v in summary.items()},
                   "cats": dict(sorted(cats_all.items(), key=lambda x: -x[1]))},
                  f, ensure_ascii=False, indent=2)
    print("done ->", out, "| sources:", ", ".join(used) or "none")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true")
    ap.add_argument("--out", default="")
    a = ap.parse_args()
    build(quick=a.quick, out_dir=a.out or None)
