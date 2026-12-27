"""渲染声音库。要 earshot（https://github.com/Leonxlnx/earshot，1.0.0）和 ffmpeg，用它自带的 Python 跑：
    ~/.local/share/uv/tools/earshot/bin/python codimg/sounds/make.py [名字…]
照 目录.txt 出 mp3 和 index.json；不写名字就全部重来，写了只重做那几个。
声音由 earshot 现算，名字前面有 @ 的是现场录音（Freesound 上的 CC0，要联网取）：都可以商用，不用署名。
"""
import json, os, re, subprocess, sys, tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

os.environ.setdefault("OMP_NUM_THREADS", "1")
HERE = Path(__file__).resolve().parent
RATE = 44100
LOOP, HEAD, TAIL = 8, 0.2, 0.5  # 底声循环 8 秒，前后各多留一截，躲开 mp3 开头的空白


def table():
    group = kind = None
    for line in (HERE / "目录.txt").read_text("utf8").splitlines():
        if line.startswith("## "):
            group, kind = line[3:].rsplit(" ", 1)
        elif line.strip() and not line.startswith("#"):
            name, zh, *more = [s.strip() for s in line.split("|")]
            seeds = more[0] if more else "1"
            if name[0] == "@":
                seeds = [s.strip() for s in seeds.split(",")]
            else:
                seeds = [int(s) for s in seeds.split(",") if s] if "," in seeds else list(range(int(seeds)))
            yield {"id": name.lstrip("*@"), "recipe": name[0] == "*", "real": name[0] == "@", "zh": zh, "group": group, "kind": kind, "seeds": seeds, "most": float(more[1]) if len(more) > 1 else 3.2}


def ff(*a):
    return subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-y", *map(str, a)], capture_output=True, text=True, check=True).stderr


def loud(f, first=""):
    """最响的那 0.4 秒有多响（LUFS）。短的后面垫静音，和网页里响一声时一样"""
    s = ff("-i", f, "-af", f"{first}apad=pad_dur=1,ebur128=framelog=info", "-f", "null", "-")
    return max(float(m) for m in re.findall(r" M: *(-?[\d.]+)", s))


def length(f):
    return float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(f)], capture_output=True, text=True).stdout)


def faint(name):
    """手机喇叭放不出 250 Hz 以下：去掉那些以后轻了多少 dB"""
    f = HERE / f"{name}.mp3"
    return round(loud(f) - loud(f, "highpass=f=250:p=2,highpass=f=250:p=2,"), 1)


def fetch(rec, to):
    """从 Freesound 取一份现场录音"""
    url = f"https://cdn.freesound.org/previews/{int(rec.split('_')[0]) // 1000}/{rec}-hq.mp3"
    subprocess.run(["curl", "-sfL", "--retry", "3", "-o", f"{to}/{rec}.mp3", url], check=True)


def one(x):
    out = []
    for n, seed in enumerate(x["seeds"]):
        with tempfile.TemporaryDirectory() as tmp:
            raw, cut = f"{tmp}/raw.wav", f"{tmp}/cut.wav"
            cmd = ["earshot", "make", x["id"].replace("/", " ").replace("_", " ")]
            if x["kind"] == "bed":
                cmd[2] = f"a seamless loop of {LOOP} seconds of " + cmd[2]
            mine = HERE / "配方" / (x["id"].replace("/", "-") + ".json")
            if mine.exists():
                cmd[2:] = ["--recipe", str(mine)]
            else:
                cmd += ["--recipe", x["id"]] if x["recipe"] else ["--sound", x["id"]]
            if mine.exists() or not x["recipe"]:
                cmd += ["--seed", str(seed)]
            if x["kind"] == "step":
                cmd += ["--events", "1"]
            if x["real"]:  # 录音号_上传的人@从第几秒+几秒
                rec, start, long = re.fullmatch(r"(\d+_\d+)@([\d.]+)\+([\d.]+)", seed).groups()
                calm = ["-af", "highpass=f=150"] if x["kind"] == "bed" else []  # 野外录的，风吹话筒的隆隆声不要
                ff("-ss", start, "-t", long, "-i", f"{x['from']}/{rec}.mp3", *calm, raw)
            else:
                said = subprocess.run([*cmd, "-o", raw], capture_output=True, text=True)
                if said.returncode or "clean" not in said.stdout.splitlines()[0]:
                    return {**x, "bad": (said.stdout + said.stderr)[:300]}
            if x["kind"] == "bed":
                turn, src = LOOP, raw
                if x["real"] or "seamless" not in said.stdout:  # 现场录音和配方出来的不能接成圈，自己叠一秒接上
                    turn, src = min(LOOP, int(length(raw)) - 2), f"{tmp}/ring.wav"
                    fade = f"[0]atrim=1:{turn + 1},asetpts=PTS-STARTPTS,afade=t=in:d=1:curve=qsin[a];[1]atrim={turn + 1}:{turn + 2},asetpts=PTS-STARTPTS,afade=t=out:d=1:curve=qsin[b];[a][b]amix=inputs=2:normalize=0"
                    ff("-i", raw, "-i", raw, "-filter_complex", fade, src)
                x["loop"] = [HEAD, HEAD + turn]
                wrap = f"[0]atrim={turn - HEAD}:{turn},asetpts=PTS-STARTPTS[a];[1]atrim=0:{turn},asetpts=PTS-STARTPTS[b];[2]atrim=0:{TAIL},asetpts=PTS-STARTPTS[c];[a][b][c]concat=n=3:v=0:a=1"
                ff("-i", src, "-i", src, "-i", src, "-filter_complex", wrap, "-ac", 1, "-ar", RATE, cut)
            else:
                # 开头的空白不要，太长的收个尾
                trim = f"silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.004,atrim=0:{x['most']}"
                ff("-i", raw, "-af", trim, "-ac", 1, "-ar", RATE, f"{tmp}/t.wav")
                d = length(f"{tmp}/t.wav")
                end = d * 0.5 if x["real"] else min(0.35, d * 0.25)  # 现场录音有底噪，收得长一点才听不出断
                ff("-i", f"{tmp}/t.wav", "-af", f"afade=t=in:d=0.002,afade=t=out:st={d - end:.3f}:d={end:.3f}", cut)
            name = x["id"].replace("/", "-") + (f"-{n + 1}" if len(x["seeds"]) > 1 else "")
            ff("-i", cut, "-c:a", "libmp3lame", "-b:a", "64k", "-map_metadata", "-1", "-write_xing", "1", HERE / f"{name}.mp3")
            out.append([name, round(loud(cut), 1), round(length(cut), 2)])
    return {**x, "files": out}


if __name__ == "__main__":
    want = set(sys.argv[1:])
    rows = list(table())
    index = HERE / "index.json"
    old = {x["id"]: x for x in json.loads(index.read_text("utf8"))} if index.exists() else {}
    todo = [x for x in rows if not want or x["id"] in want]
    bad = 0
    with tempfile.TemporaryDirectory() as hold, ProcessPoolExecutor(4) as pool:
        recs = sorted({s.split("@")[0] for x in todo if x["real"] for s in x["seeds"]})
        list(pool.map(fetch, recs, [hold] * len(recs)))
        for r in pool.map(one, [{**x, "from": hold} for x in todo]):
            if "bad" in r:
                bad += 1
                print("✗", r["id"], r["bad"], flush=True)
                continue
            old[r["id"]] = {"id": r["id"], "zh": r["zh"], "group": r["group"], "kind": r["kind"], "files": r["files"], **({"loop": r["loop"]} if "loop" in r else {})}
    lib = [{**old[x["id"]], "zh": x["zh"], "group": x["group"], "kind": x["kind"]} for x in rows if x["id"] in old]
    with ProcessPoolExecutor(4) as pool:
        for x, deep in zip(lib, pool.map(faint, [x["files"][0][0] for x in lib])):
            x.pop("faint", None)
            if deep > 9:
                x["faint"] = True  # 目录里会标出来
                print(f"手机喇叭上会很轻：{x['id']} −{deep:.0f} dB")
    index.write_text("[\n" + ",\n".join(json.dumps(x, ensure_ascii=False) for x in lib) + "\n]\n", "utf8")
    keep = {f"{f[0]}.mp3" for x in lib for f in x["files"]}
    for f in HERE.glob("*.mp3"):
        if f.name not in keep:
            print("目录里没有它，可以删：", f.name)
    size = sum(f.stat().st_size for f in HERE.glob("*.mp3"))
    print(f"{len(lib)} 种声音，{size / 1e6:.1f} MB，{bad} 种没做成")
