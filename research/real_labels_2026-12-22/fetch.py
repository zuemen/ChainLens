# ruff: noqa
"""唯讀抓取：TRON USDT 真實凍結地址（凍結前的轉帳）與同時間一般收款地址，各抓中心＋最多 8 個對手方。"""

import json, random, time, hashlib, os, sys, urllib.request, urllib.error

B = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
U = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"
API = "https://api.trongrid.io/v1/"


def b58(h):
    b = bytes.fromhex("41" + h[2:])
    b += hashlib.sha256(hashlib.sha256(b).digest()).digest()[:4]
    n = int.from_bytes(b, "big")
    s = ""
    while n:
        n, r = divmod(n, 58)
        s = B[r] + s
    return s


last = [0.0]


def get(path):
    f = "raw/" + hashlib.sha1(path.encode()).hexdigest() + ".json"
    if os.path.exists(f):
        return json.load(open(f))
    for k in range(12):
        w = 0.42 - (time.time() - last[0])
        time.sleep(max(0, w))
        last[0] = time.time()
        try:
            d = json.load(urllib.request.urlopen(API + path, timeout=30))

            if "trc20" in path:
                d = {
                    "data": [
                        {
                            k: i.get(k)
                            for k in ("transaction_id", "from", "to", "value", "block_timestamp")
                        }
                        for i in d.get("data", [])
                    ]
                }
            json.dump(d, open(f, "w"), separators=(",", ":"))
            return d
        except urllib.error.HTTPError as e:
            if e.code not in (429, 403, 500, 502, 503):
                raise
            time.sleep(min(20, 2 * (k + 1)))
        except Exception:
            time.sleep(3)
    raise RuntimeError(path)


def transfers(a, cut):
    d = get(
        f"accounts/{a}/transactions/trc20?only_confirmed=true&limit=200&contract_address={U}&max_timestamp={cut}"
    )
    o = []
    for i in d.get("data", []):
        try:
            o.append(
                [
                    i["transaction_id"],
                    i["from"],
                    i["to"],
                    int(i["value"]) / 1e6,
                    int(i["block_timestamp"]) // 1000,
                ]
            )
        except Exception:
            pass
    return [t for t in o if t[4] * 1000 <= cut]


os.makedirs("raw", exist_ok=True)
rng = random.Random(20261222)
ev, fp = [], ""
for p in range(12):
    d = get(
        f"contracts/{U}/events?event_name=AddedBlackList&limit=200&max_block_timestamp=1797897600000"
        + (f"&fingerprint={fp}" if fp else "")
    )
    ev += [(b58(e["result"]["_user"]), e["block_timestamp"]) for e in d["data"]]
    fp = d["meta"].get("fingerprint")
    if not fp:
        break
print(
    "凍結事件",
    len(ev),
    time.strftime("%F", time.gmtime(ev[-1][1] / 1000)),
    time.strftime("%F", time.gmtime(ev[0][1] / 1000)),
    flush=True,
)
json.dump(ev, open("events.json", "w"))
frozen = {a for a, _ in ev}
N = int(sys.argv[1])
rng.shuffle(ev)
out = []


def pack(a, cut, y, extra):
    c = transfers(a, cut)
    if not c:
        return None
    ps = []
    for t in c:
        q = t[2] if t[1] == a else t[1]
        if q != a and q not in ps:
            ps.append(q)
    n = {q: transfers(q, cut) for q in ps[:8]}
    return dict(address=a, cut=cut, y=y, center=c, neigh=n, **extra)


seen = set()
k = 0
empty = 0
for a, ts in ev:
    if k >= N:
        break
    if a in seen:
        continue
    seen.add(a)
    p = pack(a, ts - 1000, 1, {})
    if p is None:
        empty += 1
        continue
    # 對照：凍結前 0～7 天隨機一分鐘內、金額 ≥1000 USDT 的一筆轉帳的收款人（＝出金目標會長的樣子）
    q = None
    for _ in range(8):
        t0 = ts - rng.randint(0, 7 * 86400) * 1000
        d = get(
            f"contracts/{U}/events?event_name=Transfer&min_block_timestamp={t0 - 30000}&max_block_timestamp={t0}&limit=200"
        )
        c = [e for e in d["data"] if int(e["result"]["value"]) >= 1e9]
        rng.shuffle(c)
        for e in c:
            b = b58(e["result"]["to"])
            if b not in frozen and b not in seen:
                seen.add(b)
                q = pack(b, ts - 1000, 0, {"trig_amt": int(e["result"]["value"]) / 1e6})
                break
        if q:
            break
    if not q:
        continue
    out += [p, q]
    k += 1
    if k % 10 == 0:
        print(k, "對，無紀錄略過", empty, time.strftime("%H:%M:%S"), flush=True)
        json.dump(out, open("data.json", "w"))
json.dump(out, open("data.json", "w"))
print("完成", len(out), "無紀錄", empty)
