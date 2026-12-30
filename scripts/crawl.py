#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
影视数据抓取器（苹果CMS v10 采集接口）
生成 data/*.json，供纯静态站点直接读取，无需任何后端 / 无需跨域。

用法:  python3 scripts/crawl.py            # 全量抓取
       python3 scripts/crawl.py --quick    # 每类只抓 1 页（调试用）
"""
import json, os, re, sys, time, random, argparse
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlencode
from urllib.request import Request, urlopen

# 数据源（可替换为任意苹果CMS v10 接口）
SOURCES = [
    "https://api.wujinapi.me/api.php/provide/vod/",
    "https://www.mdzyapi.com/api.php/provide/vod/",
]

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")

# 抓取计划：tab -> (分类id列表, 每个分类抓几页)
PLAN = {
    "latest": (None, 12),                       # 全站最新
    "movie":  ([6, 7, 8, 9, 10, 11, 12, 21, 32, 33, 34, 35, 36, 60], 2),
    "tv":     ([13, 14, 15, 16, 22, 23, 24, 37, 61], 3),
    "anime":  ([29, 30, 31, 42, 43, 33], 3),
    "show":   ([25, 26, 27, 28, 64], 3),
    "drama":  ([54, 55, 56, 57, 58, 59, 63], 3),
    "mv":     ([44], 3),
}
LIMIT = {  # 每个 tab 保留多少条
    "latest": 180, "movie": 220, "tv": 180, "anime": 160,
    "show": 110, "drama": 180, "mv": 60,
}
# 需要屏蔽的成人 / 擦边分类
BLOCK_IDS = {20, 47, 48, 49, 50, 51, 52, 62}
MAX_EP = 120       # 每条线路最多保留的剧集数（体积控制）
MAX_LINE = 4       # 每条影片最多保留的线路数（多播放源）
DATA_VER = 2       # 数据格式版本：2 = 剧集用 ["名称","地址"] 紧凑数组

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data")


def fetch(params, tries=3, api=None):
    """api 为空时依次尝试 SOURCES 里的多个源"""
    last = None
    pool = [api] if api else SOURCES
    for base in pool:
      for i in range(tries):
        url = base + "?" + urlencode(params)
        try:
            req = Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urlopen(req, timeout=20) as r:
                raw = r.read().decode("utf-8", "ignore")
            data = json.loads(raw)
            if isinstance(data, dict) and data.get("list"):
                return data
        except Exception as e:  # noqa
            last = e
        time.sleep(1.2 + i * 1.5 + random.random())
    sys.stderr.write(f"[warn] fail {params}: {last}\n")
    return None


def clean(txt, limit=180):
    if not txt:
        return ""
    txt = re.sub(r"<[^>]+>", "", str(txt))
    txt = re.sub(r"&[a-z]+;", " ", txt)
    txt = re.sub(r"\s+", " ", txt).strip()
    return txt[:limit]


def parse_plays(vod):
    """解析播放源 -> [{from, n, urls:[["名称","地址"]]}]，保留多条线路做备用源"""
    froms = [x.strip() for x in str(vod.get("vod_play_from") or "").split("$$$") if x.strip()]
    groups = [x for x in str(vod.get("vod_play_url") or "").split("$$$")]
    out, seen_sig = [], set()
    for idx, g in enumerate(groups):
        urls = []
        seen_u = set()
        for part in g.split("#"):
            if "$" not in part:
                continue
            name, _, link = part.partition("$")
            link = link.strip()
            if not link or not link.startswith("http") or link in seen_u:
                continue
            seen_u.add(link)
            urls.append([clean(name, 24) or f"第{len(urls)+1}集", link])
            if len(urls) >= MAX_EP:
                break
        if not urls:
            continue
        # 同一部片常有内容完全相同的重复线路，按首集地址去重
        sig = urls[0][1]
        if sig in seen_sig:
            continue
        seen_sig.add(sig)
        label = froms[idx] if idx < len(froms) else f"源{idx+1}"
        out.append({"from": label, "n": len(urls), "urls": urls})
    return out[:MAX_LINE]


def slim(vod):
    tid = int(vod.get("type_id") or 0)
    if tid in BLOCK_IDS:
        return None
    plays = parse_plays(vod)
    if not plays:
        return None
    item = {
        "id": vod.get("vod_id"),
        "name": clean(vod.get("vod_name"), 60),
        "pic": vod.get("vod_pic") or vod.get("vod_pic_thumb") or "",
        "remarks": clean(vod.get("vod_remarks"), 20),
        "year": str(vod.get("vod_year") or ""),
        "area": clean(vod.get("vod_area"), 12),
        "tid": tid,
        "type": clean(vod.get("type_name"), 16),
        "score": str(vod.get("vod_score") or ""),
        "time": str(vod.get("vod_time") or ""),
        "total": vod.get("vod_total") or 0,
        "actor": clean(vod.get("vod_actor"), 80),
        "director": clean(vod.get("vod_director"), 40),
        "blurb": clean(vod.get("vod_blurb") or vod.get("vod_content"), 120),
        "src": plays,
    }
    if not item["pic"].startswith("http"):
        item["pic"] = ""
    return item


def crawl_tab(tab, cats, pages):
    tasks = []
    if cats is None:
        tasks = [{"ac": "detail", "pg": p} for p in range(1, pages + 1)]
    else:
        for c in cats:
            for p in range(1, pages + 1):
                tasks.append({"ac": "detail", "t": c, "pg": p})
    items, seen = [], set()

    def work(t):
        d = fetch(t)
        if not d:
            return []
        res = []
        for v in d.get("list") or []:
            it = slim(v)
            if it:
                res.append(it)
        return res

    with ThreadPoolExecutor(max_workers=4) as ex:
        for batch in ex.map(work, tasks):
            for it in batch:
                if it["id"] in seen:
                    continue
                seen.add(it["id"])
                items.append(it)
    items.sort(key=lambda x: x["time"], reverse=True)
    return items[:LIMIT.get(tab, 150)]


ALT_API = "https://www.mdzyapi.com/api.php/provide/vod/"


def add_alt_sources(tabs_data):
    """给只有单线路的条目补一条备用线路（按片名匹配第二源），提升播放成功率"""
    pool = {}
    for pg in range(1, 16):
        d = fetch({"ac": "detail", "pg": pg}, api=ALT_API)
        if not d:
            break
        for v in d.get("list") or []:
            nm = re.sub(r"\s+", "", str(v.get("vod_name") or ""))
            if nm and nm not in pool:
                plays = parse_plays(v)
                if plays and len(plays[0]["urls"]) <= 60:
                    pool[nm] = plays[0]
        time.sleep(0.3)
    added = 0
    for tab, items in tabs_data.items():
        for it in items:
            if len(it["src"]) >= 2 or added >= 220:
                continue
            k = re.sub(r"\s+", "", it["name"])
            if k in pool and pool[k]["n"] == it["src"][0]["n"]:
                it["src"].append(dict(pool[k], from_="mdzy"))
                added += 1
    print(f"[alt] 追加备用线路 {added} 条")
    return added


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true")
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    summary = {}
    for tab, (cats, pages) in PLAN.items():
        if args.quick:
            pages = 1
        t0 = time.time()
        items = crawl_tab(tab, cats, pages)
        # 首条作为封面/推荐候选
        path = os.path.join(OUT, f"{tab}.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"v": DATA_VER, "tab": tab, "count": len(items), "updated": time.strftime("%Y-%m-%d %H:%M"), "items": items},
                      f, ensure_ascii=False, separators=(",", ":"))
        kb = os.path.getsize(path) / 1024
        summary[tab] = (len(items), round(kb, 1))
        print(f"{tab:7s} {len(items):4d} 条  {kb:7.1f} KB  {time.time()-t0:5.1f}s")
    # MV / 音乐现场聚合：从全站数据中捞音乐类内容补进 mv
    import glob
    seen, extra = set(), []
    mv_path = os.path.join(OUT, "mv.json")
    if os.path.exists(mv_path):
        base = json.load(open(mv_path, encoding="utf-8"))
        for it in base["items"]:
            seen.add(it["id"]); extra.append(it)
    KW = ("演唱会", "音乐", "MV", "现场", "巡演", "巡回", "歌", "舞台")
    for fp in glob.glob(os.path.join(OUT, "*.json")):
        if fp.endswith(("mv.json", "meta.json", "search.json")):
            continue
        try:
            d = json.load(open(fp, encoding="utf-8"))
        except Exception:
            continue
        for it in d.get("items", []):
            if it["id"] in seen:
                continue
            blob = (it["name"] + it["type"] + (it.get("blurb") or ""))
            if any(k in blob for k in KW):
                seen.add(it["id"]); extra.append(it)
    extra.sort(key=lambda x: x["time"], reverse=True)
    extra = extra[:LIMIT["mv"]]
    json.dump({"v": DATA_VER, "tab": "mv", "count": len(extra), "updated": time.strftime("%Y-%m-%d %H:%M"), "items": extra},
              open(mv_path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    summary["mv"] = (len(extra), round(os.path.getsize(mv_path) / 1024, 1))
    print(f"{'mv(聚合)':7s} {len(extra):4d} 条  {summary['mv'][1]:7.1f} KB")

    # 生成轻量搜索索引（约 80B/条），供搜索与「随便看看」秒开
    idx, seen_ids = [], set()
    for tab in PLAN:
        fp = os.path.join(OUT, f"{tab}.json")
        if not os.path.exists(fp):
            continue
        for it in json.load(open(fp, encoding="utf-8")).get("items", []):
            if it["id"] in seen_ids:
                continue
            seen_ids.add(it["id"])
            idx.append({"i": it["id"], "n": it["name"], "t": it["type"], "y": it["year"],
                        "a": it["area"], "r": it["remarks"], "p": it["pic"], "k": tab})
    idx.sort(key=lambda x: x["i"], reverse=True)
    json.dump({"v": DATA_VER, "count": len(idx), "items": idx}, open(os.path.join(OUT, "search.json"), "w", encoding="utf-8"),
              ensure_ascii=False, separators=(",", ":"))
    print(f"{'search':7s} {len(idx):4d} 条  {os.path.getsize(os.path.join(OUT,'search.json'))/1024:7.1f} KB")

    # 备用线路合并：重新读回各 tab，补源后再写回
    tabs_data = {}
    for tab in PLAN:
        fp = os.path.join(OUT, f"{tab}.json")
        if os.path.exists(fp):
            tabs_data[tab] = json.load(open(fp, encoding="utf-8"))["items"]
    if add_alt_sources(tabs_data):
        for tab, items in tabs_data.items():
            json.dump({"v": DATA_VER, "tab": tab, "count": len(items), "updated": time.strftime("%Y-%m-%d %H:%M"), "items": items},
                      open(os.path.join(OUT, f"{tab}.json"), "w", encoding="utf-8"),
                      ensure_ascii=False, separators=(",", ":"))

    with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as f:
        json.dump({"updated": time.strftime("%Y-%m-%d %H:%M"), "tabs": {k: {"count": v[0]} for k, v in summary.items()}},
                  f, ensure_ascii=False, indent=2)
    print("done ->", OUT)


if __name__ == "__main__":
    main()