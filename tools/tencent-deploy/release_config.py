"""Public identifiers shared by the puller and the unprivileged status endpoint."""
import re

REPO = "Amayakite/qq-farm-bot"
WORKFLOW = ".github/workflows/farm-release.yml"
SHA = re.compile("[0-9a-f]{40}")
FILES = {"linux-amd64.tar.gz": "应用镜像", "web.tar.gz": "网页文件", "activity-assets.tar.gz": "活动资源"}
DIRECT = ("github.com", "api.github.com")

PROVIDER = "https://github.com/mihsian77/MirrorHub"
PREFERRED = ("edgeone.gh-proxy.org", "axisnow.gh-proxy.org")
LEGACY = ("gh-proxy.com", "ghproxy.net")
REVIEWED = (*PREFERRED, "gh.monlor.com", "ghproxy.vip", "ghproxy.stevenzxs.cn",
            "gh-proxy.org", "cdn.gh-proxy.org", "v4.gh-proxy.org", *LEGACY)
PUBLIC_HOSTS = frozenset((*DIRECT, *REVIEWED))
