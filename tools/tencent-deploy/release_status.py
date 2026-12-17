"""A public, read-only view of deployment progress. No log text or request data."""
import json
import os
import re
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

FILE = Path("/var/lib/qq-farm-release/status.json")
marker = None  # Only the locked deployment command may enable writes.
CN = timezone(timedelta(hours=8))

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
    except (OSError, ValueError):
        return {}


def report(phase, target=None, run_id=None, kind=None, parts=None):
    if marker is None:
        return
    # Reporting must never block a release or its rollback.
    try:
        now = int(time.time())
        live = marker.read_text().strip()
        prev = snapshot()
        target = target or prev.get("target") or live
        same = target == prev.get("target")
        data = dict(phase=phase, live=live, live_at=int(marker.stat().st_mtime),
                    target=target, updated=now, parts=parts,
                    started=prev.get("started", now) if same else now,
                    run=run_id or (prev.get("run") if same else None),
                    kind=kind or (prev.get("kind") if same else None))
        with tempfile.NamedTemporaryFile(dir=FILE.parent, delete=False) as tmp:
            tmp.write(json.dumps(data).encode())
        os.chmod(tmp.name, 0o644)
        os.replace(tmp.name, FILE)
    except (OSError, ValueError, TypeError):
        print("Unable to refresh the public deployment status", flush=True)


def stamp(value):
    return datetime.fromtimestamp(value, CN).strftime("%m-%d %H:%M:%S") if type(value) is int and 0 < value < 10**10 else "—"


def short(value):
    return value[:9] if isinstance(value, str) and re.fullmatch("[0-9a-f]{40}", value) else "—"


def page(repo):
    data, now = snapshot(), int(time.time())
    phase, updated = data.get("phase"), data.get("updated")
    if (not isinstance(phase, str) or type(updated) is not int
            or now - updated > (2400 if phase in STEPS else 720)):
        phase = "stale"
    active = phase in STEPS
    delay = 4 if active else 15
    color = "#147653" if phase == "live" else "#1566be" if active else "#a15008"
    title, text = ("正在发布", STEPS[phase]) if active else RESULTS.get(phase, RESULTS["stale"])
    parts = data.get("parts")
    if phase == "download" and isinstance(parts, list) and len(parts) == 2 and all(type(n) is int for n in parts):
        text += f" 已完成 {parts[0]} / {parts[1]} 个分块。"
    rows = []
    target, live = short(data.get("target")), short(data.get("live"))
    if target != live and target != "—":
        rows.append(("目标版本", target))
    if data.get("kind") in ("web", "image"):
        rows.append(("发布内容", "网页热更新" if data["kind"] == "web" else "应用镜像和网页"))
    start = data.get("started")
    if active and type(start) is int and 0 < start <= now:
        minutes, seconds = divmod(now - start, 60)
        rows.append(("已用时间", f"{minutes} 分 {seconds:02} 秒" if minutes else f"{seconds} 秒"))
    rows.extend([("最近上线版本", live), ("上线时间", stamp(data.get("live_at"))),
                 ("状态更新", stamp(updated))])
    fields = "".join(f"<div><dt>{k}</dt><dd>{v}</dd></div>" for k, v in rows)
    run = data.get("run")
    link = f"runs/{run}" if type(run) is int and run > 0 else "workflows/farm-release.yml"
    return f"""<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="{delay}"><title>{title} · QQ 农场发布状态</title>
<style>
*{{box-sizing:border-box}}body{{margin:0;background:#f4f6f8;color:#172431;font:16px/1.6 system-ui,sans-serif}}
main{{max-width:510px;margin:clamp(24px,10vh,96px) auto;padding:0 18px}}
section{{background:white;border:1px solid #dfe4ea;border-radius:16px;padding:clamp(20px,5vw,30px)}}
header,footer,dt,p{{color:#586779}}header,footer{{font-size:13px}}header{{margin:0 2px 12px}}
h1{{margin:0;font-size:23px;letter-spacing:-.3px}}h1:before{{content:"";display:inline-block;width:11px;height:11px;border-radius:50%;background:{color};margin-right:10px}}
p{{font-size:15px;margin:6px 0 22px}}dl{{margin:0;font-size:14px}}div{{display:flex;justify-content:space-between;border-top:1px solid #edf0f3;padding:11px 0;gap:10px}}
dd{{margin:0;font-variant-numeric:tabular-nums}}footer{{margin:14px 2px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px}}a{{color:#1664a5}}
</style><main><header>QQ 农场 · 发布状态</header>
<section><h1>{title}</h1><p>{text}</p><dl>{fields}</dl></section>
<footer>北京时间 · 每 {delay} 秒自动刷新<a href="https://github.com/{repo}/actions/{link}">查看构建记录 ↗</a></footer>
</main></html>""".encode()
