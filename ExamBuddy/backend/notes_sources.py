"""Source extraction and note structuring for Generate Notes (issue #30).

Stdlib only: no new dependency or API key. Reuses the existing Groq LLM in
app.py; this module only turns an online resource / YouTube captions into
plain-text context and turns generated markdown into a structured preview
(sections + mind-map tree) the frontend can render pictorially.
"""

import ipaddress
import json
import re
import socket
from html.parser import HTMLParser
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

MAX_SOURCE_BYTES = 2_000_000
MAX_CONTEXT_CHARS = 24_000
FETCH_TIMEOUT_SECONDS = 10
USER_AGENT = "PrepIQ-GenerateNotes/1.0"
YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"}
_VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")


class SourceUnavailableError(ValueError):
    """Raised when a source is unsupported or cannot be read."""


def validate_public_url(url):
    """Return the parsed URL, rejecting non-http(s) and non-public hosts."""
    parsed = urlparse((url or "").strip())
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise SourceUnavailableError("Enter a valid http(s) URL.")
    if parsed.username or parsed.password:
        raise SourceUnavailableError("URLs with embedded credentials are not supported.")
    host = parsed.hostname.lower()
    if host in {"localhost"} or host.endswith(".local"):
        raise SourceUnavailableError("Local URLs are not supported.")
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
    except OSError:
        raise SourceUnavailableError("Could not resolve that URL's host.")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            raise SourceUnavailableError("That URL points to a non-public address.")
    return parsed


class _SafeRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        validate_public_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _fetch(url, accept="text/html,text/plain"):
    validate_public_url(url)
    request = Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept})
    opener = build_opener(_SafeRedirectHandler())
    try:
        with opener.open(request, timeout=FETCH_TIMEOUT_SECONDS) as response:
            content_type = (response.headers.get_content_type() or "").lower()
            body = response.read(MAX_SOURCE_BYTES + 1)
    except (HTTPError, URLError, TimeoutError, OSError) as exc:
        raise SourceUnavailableError(f"Could not fetch that source ({exc}).")
    if len(body) > MAX_SOURCE_BYTES:
        raise SourceUnavailableError("That source is too large to generate notes from.")
    return content_type, body.decode("utf-8", errors="replace")


class _TextExtractor(HTMLParser):
    _SKIP = {"script", "style", "nav", "footer", "header", "noscript", "svg"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self._skip_depth = 0
        self.title = ""
        self._in_title = False
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag in self._SKIP:
            self._skip_depth += 1
        if tag == "title":
            self._in_title = True
        if tag in {"p", "br", "li", "h1", "h2", "h3", "h4", "tr"}:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in self._SKIP and self._skip_depth:
            self._skip_depth -= 1
        if tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._skip_depth:
            return
        text = data.strip()
        if not text:
            return
        if self._in_title and not self.title:
            self.title = text
        self.parts.append(text)


def extract_web_text(url):
    """Fetch an online resource and return (title, plain_text)."""
    content_type, body = _fetch(url)
    if content_type in {"text/plain", "text/markdown"}:
        text = body
        title = urlparse(url).hostname or "Online resource"
    elif content_type in {"text/html", "application/xhtml+xml", ""}:
        parser = _TextExtractor()
        parser.feed(body)
        text = "\n".join(parser.parts)
        title = parser.title or (urlparse(url).hostname or "Online resource")
    else:
        raise SourceUnavailableError(
            f"Unsupported source type ({content_type or 'unknown'}). "
            "Use a web page, plain-text resource, YouTube video, or uploaded notes."
        )
    lines = [re.sub(r"\s+", " ", line).strip() for line in text.splitlines()]
    text = "\n".join(line for line in lines if line)
    if len(text) < 200:
        raise SourceUnavailableError(
            "Not enough readable text was found at that URL. "
            "Try another resource or upload the document instead."
        )
    return title, text[:MAX_CONTEXT_CHARS]


def youtube_video_id(url):
    parsed = urlparse((url or "").strip())
    host = (parsed.hostname or "").lower()
    if host not in YOUTUBE_HOSTS:
        return None
    if host == "youtu.be":
        candidate = parsed.path.strip("/").split("/")[0]
    elif parsed.path in {"/watch", "/watch/"}:
        candidate = (parse_qs(parsed.query).get("v") or [""])[0]
    else:
        match = re.match(r"^/(?:shorts|embed|live)/([^/?#]+)", parsed.path)
        candidate = match.group(1) if match else ""
    return candidate if _VIDEO_ID_RE.match(candidate or "") else None


def extract_youtube_text(url):
    """Return (title, caption_text); report clearly when captions are absent."""
    video_id = youtube_video_id(url)
    if not video_id:
        raise SourceUnavailableError("Enter a valid YouTube video URL.")
    _, page = _fetch(f"https://www.youtube.com/watch?v={video_id}")
    title_match = re.search(r'<meta name="title" content="([^"]+)"', page)
    title = title_match.group(1) if title_match else f"YouTube video {video_id}"
    caption_urls = re.findall(r'"baseUrl":"(https://www\.youtube\.com/api/timedtext[^"]+)"', page)
    if not caption_urls:
        raise SourceUnavailableError(
            "Captions are unavailable for this YouTube video, so notes cannot be "
            "generated from it. Try a captioned video or upload a transcript."
        )
    caption_url = caption_urls[0].encode().decode("unicode_escape").replace("\\/", "/")
    separator = "&" if "?" in caption_url else "?"
    _, payload = _fetch(f"{caption_url}{separator}fmt=json3", accept="application/json")
    try:
        events = json.loads(payload).get("events", [])
    except json.JSONDecodeError:
        raise SourceUnavailableError("YouTube captions could not be read for this video.")
    lines = []
    for event in events:
        text = "".join(seg.get("utf8", "") for seg in event.get("segs", [])).strip()
        if text:
            lines.append(re.sub(r"\s+", " ", text))
    text = "\n".join(lines)
    if len(text) < 200:
        raise SourceUnavailableError(
            "This YouTube video does not have enough caption text to generate notes."
        )
    return title, text[:MAX_CONTEXT_CHARS]


def fetch_source_context(source_type, source_url):
    """Return (source_label, context) for 'url' or 'youtube' sources."""
    if source_type == "youtube" or youtube_video_id(source_url):
        title, text = extract_youtube_text(source_url)
        return f"YouTube: {title}", text
    if source_type == "url":
        title, text = extract_web_text(source_url)
        return f"Online resource: {title}", text
    raise SourceUnavailableError(f"Unsupported source type: {source_type}")


def normalize_notes(raw_notes, topic):
    """Ensure generated notes use the supported structured markdown format."""
    notes = (raw_notes or "").strip()
    notes = re.sub(r"^```(?:markdown)?\s*", "", notes)
    notes = re.sub(r"\s*```$", "", notes).strip()
    if notes and not notes.startswith("# "):
        notes = f"# {topic}\n\n{notes}"
    return notes


def structure_notes(notes, topic):
    """Parse structured markdown into sections plus a mind-map tree."""
    sections = []
    current = None
    for raw_line in (notes or "").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        heading = re.match(r"^(#{1,3})\s+(.+)$", line)
        if heading:
            if heading.group(1) == "#":
                current = None
                continue
            current = {"heading": heading.group(2).strip(" *#"), "points": []}
            sections.append(current)
            continue
        point = re.sub(r"^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?", "", line)
        point = point.replace("**", "").strip()
        if not point:
            continue
        if current is None:
            current = {"heading": topic, "points": []}
            sections.append(current)
        current["points"].append(point)
    if not sections:
        sections = [{"heading": topic, "points": []}]
    mindmap = {
        "label": topic,
        "children": [
            {
                "label": section["heading"][:80],
                "children": [
                    {"label": point[:80], "children": []}
                    for point in section["points"][:6]
                ],
            }
            for section in sections[:8]
        ],
    }
    return {"title": topic, "sections": sections, "mindmap": mindmap}
