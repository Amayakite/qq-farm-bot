"""A public, read-only view of deployment progress. No log text or request data."""
import json
import os
import re
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from string import Template

from release_config import DIRECT, FILES, PROVIDER, PUBLIC_HOSTS, SHA

FILE = Path("/var/lib/qq-farm-release/status.json")
marker = None  # Only the locked deployment command may enable writes.
CN = timezone(timedelta(hours=8))
COMPLETED_PHASES = ("check", "unpack", "import", "backup", "switch", "health", "live")

STEPS = {
    "build": "已收到推送，等待 GitHub Actions 完成构建和打包。",
    "check": "正在核对构建结果和目标版本。",
    "download": "正在下载发布文件并校验完整性。",
    "unpack": "正在解包并核对网页文件。",
    "import": "正在导入镜像，检查会话兼容性。",
    "backup": "正在备份当前版本和数据。",
    "switch": "正在切换到新版本。",
    "health": "新版本已切换，正在检查网页和接口。",
    "rollback": "新版本未通过检查，正在恢复上一版本。",
}
RESULTS = {
    "live": ("当前没有发布任务", "最近一次发布成功。"),
    "failed": ("构建失败", "本次未上线，继续使用原版本。"),
    "cancelled": ("构建已取消", "本次未上线。"),
    "reverted": ("发布已回滚", "已恢复上一版本并通过健康检查。"),
    "recovery": ("正在等待恢复", "上次切换未完成，下次检查会先尝试恢复。"),
    "retry": ("等待重试", "暂未完成更新，服务器会自动再次检查。"),
    "busy": ("等待登录完成", "有登录操作正在进行，稍后自动重试。"),
    "paused": ("自动发布已暂停", "恢复后将检查最新版本。"),
    "skipped": ("已跳过本次发布", "目标版本发生变化，等待最新构建。"),
    "stale": ("状态暂未更新", "暂时无法确认发布进度，请稍后再看。"),
}


def snapshot():
    try:
        data = json.loads(FILE.read_bytes())
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError, RecursionError):
        return {}


def report(phase, target=None, run_id=None, kind=None, parts=None, transfer=None):
    if marker is None:
        return
    # Reporting must never block a release or its rollback.
    try:
        now = int(time.time())
        live = marker.read_text().strip()
        prev = snapshot()
        target = target or prev.get("target") or live
        same = target == prev.get("target") and (not run_id or prev.get("run") in (None, run_id))
        data = dict(phase=phase, live=live, live_at=int(marker.stat().st_mtime),
                    target=target, updated=now, parts=parts,
                    started=prev.get("started", now) if same else now,
                    run=run_id or (prev.get("run") if same else None),
                    kind=kind or (prev.get("kind") if same else None))
        if phase == "download" and transfer is not None:
            data["transfer"] = transfer
        elif same and phase in COMPLETED_PHASES:
            # A subsequent status check must never turn a past rate into a live reading.
            previous = prev.get("transfer")
            if isinstance(previous, dict) and previous.get("state") == "verified":
                data["transfer"] = previous
        with tempfile.NamedTemporaryFile(dir=FILE.parent, delete=False) as tmp:
            tmp.write(json.dumps(data).encode())
        os.chmod(tmp.name, 0o644)
        os.replace(tmp.name, FILE)
    except (OSError, ValueError, TypeError):
        print("Unable to refresh the public deployment status", flush=True)


def stamp(value):
    return datetime.fromtimestamp(value, CN).strftime("%m-%d %H:%M:%S") if type(value) is int and 0 < value < 10**10 else "—"


def short(value):
    return value[:9] if isinstance(value, str) and SHA.fullmatch(value) else "—"


def size_text(value):
    for divisor, unit in ((1 << 30, "GiB"), (1 << 20, "MiB"), (1 << 10, "KiB")):
        if value >= divisor:
            return f"{value / divisor:.2f} {unit}"
    return f"{value} B"


def duration(seconds):
    hours, rest = divmod(seconds, 3600)
    minutes, seconds = divmod(rest, 60)
    if hours:
        return f"{hours} 小时 {minutes} 分钟"
    return f"{minutes} 分 {seconds:02} 秒" if minutes else f"{seconds} 秒"


def valid_transfer(t):
    """Only display known file labels and reviewed domains, even with a broken status file."""
    if (not isinstance(t, dict) or not isinstance(t.get("name"), str) or t["name"] not in FILES
            or t.get("state") not in ("probing", "receiving", "verifying", "verified")
            or not isinstance(t.get("nodes"), list) or len(t["nodes"]) > len(PUBLIC_HOSTS)):
        return False
    if not all(type(t.get(k)) is int and 0 <= t[k] <= 1 << 30 for k in ("size", "resumed", "elapsed_ms")):
        return False
    seen = set()
    received = t["resumed"]
    for node in t["nodes"]:
        if not isinstance(node, dict):
            return False
        host = node.get("host")
        if not isinstance(host, str) or host not in PUBLIC_HOSTS or host in seen:
            return False
        if not all(type(node.get(k)) is int and 0 <= node[k] <= 1 << 40 for k in ("bytes", "rate", "active")):
            return False
        seen.add(host)
        received += node["bytes"]
    return (0 < t["size"] and received <= t["size"]
            and (t["state"] not in ("verifying", "verified") or received == t["size"]))


def transfer_panel(t, phase, age, parts):
    if not valid_transfer(t):
        return ""
    finished = t["state"] == "verified"
    if phase != "download" and (not finished or phase not in COMPLETED_PHASES):
        return ""
    size, resumed = t["size"], t["resumed"]
    nodes = sorted(t["nodes"], key=lambda n: (not n["active"], -n["bytes"], n["host"]))
    received = sum(n["bytes"] for n in nodes)
    done = resumed + received
    percent = done * 100 // size
    rate = sum(n["rate"] for n in nodes)
    elapsed = t["elapsed_ms"]
    stale = not finished and age > 5
    label = FILES[t["name"]]
    extra = []
    bar = ""
    if finished:
        heading, first, second = f"最近下载 · {label}", "平均速度", "下载用时"
        speed = size_text(received * 1000 // max(1, elapsed)) + "/s" if received else "本地复用"
        timing = duration((elapsed + 999) // 1000) if elapsed >= 1000 else "不到 1 秒"
        extra.append(size_text(size) + " · 已通过 SHA-256 校验")
    else:
        heading, first, second = label, "当前下载速度", "本文件预计剩余"
        speed, timing = "采样中", "估算中"
        if stale:
            speed, timing = "等待更新", "—"
        elif t["state"] == "probing":
            speed, timing = "正在测速", "—"
        elif done == size:
            speed, timing = "正在校验", "已下载"
        elif rate > 0:
            speed = size_text(rate) + "/s"
            timing = "约 " + duration((size - done + rate - 1) // rate)
        elif elapsed > 2000:
            speed, timing = "0 B/s", "等待数据"
        extra.append(f"{size_text(done)} / {size_text(size)}")
        if parts:
            extra.append(f"{parts} 个分块")
        bar = (f'<progress value="{done}" max="{size}" aria-label="下载进度">{percent}%</progress>')
    if resumed:
        extra.append("已复用 " + size_text(resumed))
    entries = []
    for node in nodes:
        host = node["host"]
        route = "GitHub 直连" if host in DIRECT else host
        active = not finished and not stale and node["active"] > 0
        if not active and not node["bytes"]:
            continue
        badge = recent = ""
        if not finished:
            label = "已用"
            if active:
                label = "传输中" if node["rate"] else "连接中" if not node["bytes"] else "等待中"
            style = "tag" if active and node["rate"] else "tag waiting"
            badge = f'<span class="{style}">{label}</span>'
            rate_text = size_text(node["rate"]) + "/s" if node["rate"] and not stale else "—"
            recent = f'<b class="rate">{rate_text}</b>'
        entries.append(f'<li><span class="endpoint">{route}{badge}</span>{recent}'
                       f'<span class="amount">{size_text(node["bytes"])}</span></li>')
    routes = ""
    if entries:
        caption = "使用的线路" if finished else "下载线路"
        source = (f'<a href="{PROVIDER}" rel="noreferrer">节点由 MirrorHub 提供</a>'
                  if any(n["host"] not in DIRECT for n in nodes) else "")
        labels = "" if finished else '<div class="columns"><span>节点</span><span>近 6 秒均速</span><span>累计下载</span></div>'
        routes = f'<div class="legend">{caption}{source}</div>{labels}<ul>{"".join(entries)}</ul>'
    right = "已校验" if finished else f"{percent}%"
    return f"""<section class="transfer {'past' if finished else 'current'}" aria-label="下载详情">
<div class="file"><h2>{heading}</h2><strong>{right}</strong></div>{bar}
<div class="sub">{' · '.join(extra)}</div>
<div class="metrics"><div>{first}<b>{speed}</b></div><div>{second}<b>{timing}</b></div></div>
{routes}</section>"""


def page(repo, nonce=""):
    data, now = snapshot(), int(time.time())
    phase, updated = data.get("phase"), data.get("updated")
    if (not isinstance(phase, str) or type(updated) is not int
            or not 0 <= now - updated <= (2400 if phase in STEPS else 720)):
        phase = "stale"
    active = phase in STEPS
    delay = 2 if phase == "download" else 4 if active else 15
    tone = "live" if phase == "live" else "active" if active else "notice"
    title, text = ("正在发布", STEPS[phase]) if active else RESULTS.get(phase, RESULTS["stale"])
    parts = data.get("parts")
    blocks = ""
    if (phase == "download" and isinstance(parts, list) and len(parts) == 2
            and all(type(n) is int for n in parts) and 0 <= parts[0] <= parts[1] <= 128):
        blocks = f"{parts[0]} / {parts[1]}"
    panel = transfer_panel(data.get("transfer"), phase, now - updated, blocks) if phase != "stale" else ""
    if panel and phase == "download":
        if data["transfer"]["state"] == "verified":
            title, text = "下载完成", "文件已通过校验，正在准备下一步。"
        else:
            title, text = "正在下载", "速度按近 6 秒的传输量计算，剩余时间不含校验和上线。"
    elif blocks:
        text += f" 已完成 {blocks} 个分块。"
    rows = []
    target, live = short(data.get("target")), short(data.get("live"))
    if target != live and target != "—":
        rows.append(("目标版本", target))
    if data.get("kind") in ("web", "image"):
        rows.append(("发布内容", "网页热更新" if data["kind"] == "web" else "应用镜像和网页"))
    start = data.get("started")
    if active and type(start) is int and 0 < start <= now:
        rows.append(("发布已用时间", duration(now - start)))
    rows.extend([("最近上线版本", live), ("上线时间", stamp(data.get("live_at"))),
                 ("状态更新", stamp(updated))])
    fields = "".join(f"<div><dt>{k}</dt><dd>{v}</dd></div>" for k, v in rows)
    run = data.get("run")
    link = f"runs/{run}" if type(run) is int and 0 < run < 10**19 else "workflows/farm-release.yml"
    template = Template(Path(__file__).with_name("release_status.html").read_text(encoding="utf-8"))
    return template.substitute(title=title, tone=tone, text=text, panel=panel, fields=fields,
                               delay=delay, repo=repo, link=link, nonce=nonce).encode()
