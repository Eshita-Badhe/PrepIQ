"""browser_sources.py — online resource search + safe web scraping.

Standard library only (no requests / BeautifulSoup needed).

Why not ``requests.get(user_url)`` like the old stub? That is an SSRF
hole: a user-supplied URL can point at localhost, cloud metadata
(169.254.169.254), or LAN hosts, and redirects can bounce a public URL
to a private one. This module instead:

* allows only http/https on the standard ports (80/443), no embedded
  credentials;
* resolves the hostname itself and requires *every* resolved address
  to be a global (public) IP — private, loopback, link-local,
  multicast, reserved and unspecified addresses are blocked, which
  also catches odd IP spellings (``2130706433``, ``0x7f000001``,
  ``127.1``) because they resolve to 127.0.0.1;
* connects to the validated IP directly (TLS SNI + certificate
  verification still use the hostname), so DNS cannot be rebound
  between the check and the connection;
* re-validates every redirect hop the same way (max 5);
* caps response size, sets a timeout, and only accepts HTML / XHTML /
  plain-text (JSON only for the fixed Wikipedia search endpoint);
* extracts title, readable text and links with ``html.parser``,
  dropping script/style/noscript/template/svg content. Extracted
  text is returned as data (JSON), never rendered as HTML.

Resource search uses the keyless Wikipedia API. Direct URL opening is
supported for any public http/https page with a supported content type;
anything else raises a clear, user-facing error.
"""

from __future__ import annotations

import http.client
import ipaddress
import json
import re
import socket
import ssl
import zlib
from html.parser import HTMLParser
from urllib.parse import quote, urlencode, urljoin, urlparse

USER_AGENT = "PrepIQ-ResourceBrowser/1.0 (educational study app)"
TIMEOUT_SECONDS = 10
MAX_BYTES = 1_000_000          # scrape response cap
MAX_SEARCH_BYTES = 256_000     # Wikipedia API response cap
MAX_TEXT_CHARS = 20_000        # extracted text returned to the client
MAX_LINKS = 50
MAX_REDIRECTS = 5
SUPPORTED_CONTENT_TYPES = {"text/html", "application/xhtml+xml", "text/plain"}
WIKIPEDIA_API = "https://en.wikipedia.org/w/api.php"


class BrowserSourceError(Exception):
    """User-facing failure with the HTTP status the API should return."""

    status = 502


class UnsupportedSourceError(BrowserSourceError):
    status = 400


class BlockedSourceError(BrowserSourceError):
    status = 403


class UnavailableSourceError(BrowserSourceError):
    status = 502


# --------------------------------------------------------------------------
# URL validation / SSRF guard
# --------------------------------------------------------------------------

def _is_public_ip(ip_text):
    try:
        ip = ipaddress.ip_address(ip_text)
    except ValueError:
        return False
    return (
        ip.is_global
        and not ip.is_private
        and not ip.is_loopback
        and not ip.is_link_local
        and not ip.is_multicast
        and not ip.is_reserved
        and not ip.is_unspecified
    )


def validate_public_url(url, resolver=socket.getaddrinfo):
    """Validate a user URL and return (parsed, [validated_ip, ...]).

    Raises UnsupportedSourceError / BlockedSourceError with a clear
    message. ``resolver`` is injectable for tests.
    """
    if not isinstance(url, str) or not url.strip():
        raise UnsupportedSourceError("Enter a URL to open.")
    parsed = urlparse(url.strip())

    if parsed.scheme not in ("http", "https"):
        raise UnsupportedSourceError(
            "Only http:// and https:// resources are supported."
        )
    if parsed.username or parsed.password:
        raise UnsupportedSourceError("URLs with embedded credentials are not supported.")
    hostname = parsed.hostname
    if not hostname:
        raise UnsupportedSourceError("That URL has no host name.")
    hostname = hostname.rstrip(".").lower()
    if hostname == "localhost" or hostname.endswith(".localhost"):
        raise BlockedSourceError("Local addresses cannot be opened.")

    default_port = 443 if parsed.scheme == "https" else 80
    try:
        port = parsed.port or default_port
    except ValueError:
        raise UnsupportedSourceError("That URL has an invalid port.")
    if port != default_port:
        raise UnsupportedSourceError(
            "Only standard web ports (80 for http, 443 for https) are supported."
        )

    # Resolve (this also normalises odd IP spellings) and require every
    # resulting address to be public.
    try:
        infos = resolver(hostname, port, proto=socket.IPPROTO_TCP)
    except (socket.gaierror, UnicodeError):
        raise UnavailableSourceError(f"Could not resolve {hostname}.")
    ips = []
    for info in infos or []:
        sockaddr = info[4]
        if sockaddr and sockaddr[0] not in ips:
            ips.append(sockaddr[0])
    if not ips:
        raise UnavailableSourceError(f"Could not resolve {hostname}.")
    if not all(_is_public_ip(ip) for ip in ips):
        raise BlockedSourceError(
            "That address points to a private or local network and cannot be opened."
        )
    return parsed, hostname, port, ips


# --------------------------------------------------------------------------
# Fetching (connects to the validated IP; re-validates redirects)
# --------------------------------------------------------------------------

def _request_once(parsed, hostname, port, ip, max_bytes):
    path = parsed.path or "/"
    if parsed.query:
        path = f"{path}?{parsed.query}"
    host_header = f"[{hostname}]" if ":" in hostname else hostname

    raw_sock = socket.create_connection((ip, port), timeout=TIMEOUT_SECONDS)
    try:
        if parsed.scheme == "https":
            context = ssl.create_default_context()
            sock = context.wrap_socket(raw_sock, server_hostname=hostname)
        else:
            sock = raw_sock
        sock.settimeout(TIMEOUT_SECONDS)
        conn = http.client.HTTPConnection(hostname, port, timeout=TIMEOUT_SECONDS)
        conn.sock = sock
        try:
            conn.putrequest("GET", path, skip_host=True, skip_accept_encoding=True)
            conn.putheader("Host", host_header)
            conn.putheader("User-Agent", USER_AGENT)
            conn.putheader("Accept", "text/html,application/xhtml+xml,text/plain,application/json")
            conn.putheader("Accept-Encoding", "gzip")
            conn.putheader("Connection", "close")
            conn.endheaders()
            resp = conn.getresponse()
            body = resp.read(max_bytes + 1)
            headers = {k.lower(): v for k, v in resp.getheaders()}
            return resp.status, headers, body
        finally:
            conn.close()
    except Exception:
        try:
            raw_sock.close()
        except Exception:
            pass
        raise


def _decode_body(headers, body, max_bytes):
    encoding = (headers.get("content-encoding") or "").lower()
    if encoding == "gzip":
        # Bounded decompression so a gzip bomb cannot expand unbounded.
        decompressor = zlib.decompressobj(wbits=31)
        body = decompressor.decompress(body, max_bytes + 1)
    elif encoding and encoding != "identity":
        raise UnsupportedSourceError(f"Unsupported content encoding: {encoding}.")
    if len(body) > max_bytes:
        raise UnsupportedSourceError("That page is too large to retrieve.")
    content_type = (headers.get("content-type") or "").split(";")[0].strip().lower()
    charset = "utf-8"
    match = re.search(r"charset=([\w.-]+)", headers.get("content-type") or "", re.I)
    if match:
        charset = match.group(1)
    try:
        text = body.decode(charset, errors="replace")
    except LookupError:
        text = body.decode("utf-8", errors="replace")
    return content_type, text


def fetch_public_url(url, allowed_content_types, max_bytes=MAX_BYTES,
                     resolver=socket.getaddrinfo, requester=None):
    """Fetch a public URL with full SSRF validation on every hop.

    Returns (final_url, content_type, decoded_text).
    """
    current = url
    for _ in range(MAX_REDIRECTS + 1):
        parsed, hostname, port, ips = validate_public_url(current, resolver=resolver)
        last_error = None
        for ip in ips:
            try:
                if requester is not None:
                    status, headers, body = requester(parsed, hostname, port, ip, max_bytes)
                else:
                    status, headers, body = _request_once(parsed, hostname, port, ip, max_bytes)
                break
            except (OSError, http.client.HTTPException, ssl.SSLError) as exc:
                last_error = exc
        else:
            raise UnavailableSourceError(
                f"Could not reach {hostname}: {last_error.__class__.__name__}."
            )

        if status in (301, 302, 303, 307, 308):
            location = headers.get("location")
            if not location:
                raise UnavailableSourceError(f"{hostname} redirected without a destination.")
            current = urljoin(current, location)
            continue
        if status >= 400:
            raise UnavailableSourceError(
                f"{hostname} returned HTTP {status}; the resource is unavailable."
            )
        if len(body) > max_bytes:
            raise UnsupportedSourceError("That page is too large to retrieve.")
        content_type, text = _decode_body(headers, body, max_bytes)
        if content_type not in allowed_content_types:
            raise UnsupportedSourceError(
                f"Unsupported content type ({content_type or 'unknown'}). "
                "Only HTML and plain-text pages can be retrieved."
            )
        return current, content_type, text
    raise UnavailableSourceError("Too many redirects.")


# --------------------------------------------------------------------------
# HTML extraction
# --------------------------------------------------------------------------

_SKIP_TAGS = {"script", "style", "noscript", "template", "svg", "iframe", "form"}
_BLOCK_TAGS = {
    "p", "div", "section", "article", "li", "tr", "h1", "h2", "h3",
    "h4", "h5", "h6", "blockquote", "pre", "br",
}


class _Extractor(HTMLParser):
    def __init__(self, base_url):
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.title_parts = []
        self.text_parts = []
        self.links = []
        self._skip_depth = 0
        self._in_title = False
        self._link_href = None
        self._link_parts = []

    def handle_starttag(self, tag, attrs):
        if tag in _SKIP_TAGS:
            self._skip_depth += 1
            return
        if self._skip_depth:
            return
        if tag == "title":
            self._in_title = True
        if tag in _BLOCK_TAGS:
            self.text_parts.append("\n")
        if tag == "a":
            href = dict(attrs).get("href") or ""
            self._link_href = href
            self._link_parts = []

    def handle_endtag(self, tag):
        if tag in _SKIP_TAGS:
            if self._skip_depth:
                self._skip_depth -= 1
            return
        if self._skip_depth:
            return
        if tag == "title":
            self._in_title = False
        if tag in _BLOCK_TAGS:
            self.text_parts.append("\n")
        if tag == "a" and self._link_href is not None:
            absolute = urljoin(self.base_url, self._link_href)
            if urlparse(absolute).scheme in ("http", "https"):
                label = " ".join("".join(self._link_parts).split())[:120]
                if absolute not in [link["url"] for link in self.links]:
                    self.links.append({"title": label or absolute, "url": absolute})
            self._link_href = None
            self._link_parts = []

    def handle_data(self, data):
        if self._skip_depth:
            return
        if self._in_title:
            self.title_parts.append(data)
            return
        self.text_parts.append(data)
        if self._link_href is not None:
            self._link_parts.append(data)


def extract_html(html_text, base_url):
    """Return {title, text, links} with scripts/styles stripped."""
    parser = _Extractor(base_url)
    try:
        parser.feed(html_text or "")
        parser.close()
    except Exception:
        pass  # malformed HTML: return whatever was collected
    title = " ".join("".join(parser.title_parts).split())[:300]
    lines = []
    for raw_line in "".join(parser.text_parts).splitlines():
        line = " ".join(raw_line.split())
        if line and (not lines or lines[-1] != line):
            lines.append(line)
    text = "\n".join(lines)
    return {
        "title": title,
        "text": text[:MAX_TEXT_CHARS],
        "truncated": len(text) > MAX_TEXT_CHARS,
        "links": parser.links[:MAX_LINKS],
    }


def scrape_url(url, **fetch_kwargs):
    """Retrieve a supported public page as readable text + links."""
    final_url, content_type, body = fetch_public_url(
        url, SUPPORTED_CONTENT_TYPES, **fetch_kwargs
    )
    if content_type == "text/plain":
        text = body.strip()
        first_line = text.splitlines()[0][:300] if text else ""
        result = {
            "title": first_line or final_url,
            "text": text[:MAX_TEXT_CHARS],
            "truncated": len(text) > MAX_TEXT_CHARS,
            "links": [],
        }
    else:
        result = extract_html(body, final_url)
        if not result["title"]:
            result["title"] = final_url
    result.update({"url": final_url, "content_type": content_type})
    if not result["text"]:
        raise UnsupportedSourceError(
            "No readable text could be extracted from that page "
            "(it may need JavaScript or a login)."
        )
    return result


# --------------------------------------------------------------------------
# Resource search (Wikipedia API, keyless)
# --------------------------------------------------------------------------

def parse_wikipedia_search(data):
    results = []
    for item in ((data or {}).get("query") or {}).get("search") or []:
        title = (item.get("title") or "").strip()
        if not title:
            continue
        snippet = re.sub(r"<[^>]*>", "", item.get("snippet") or "")
        snippet = " ".join(snippet.split())[:280]
        results.append({
            "title": title,
            "url": "https://en.wikipedia.org/wiki/" + quote(title.replace(" ", "_")),
            "snippet": snippet,
            "source": "Wikipedia",
        })
    return results


def search_resources(query, limit=10, **fetch_kwargs):
    query = (query or "").strip()
    if not query:
        raise UnsupportedSourceError("Enter something to search for.")
    params = urlencode({
        "action": "query",
        "list": "search",
        "srsearch": query,
        "srlimit": max(1, min(int(limit), 20)),
        "format": "json",
    })
    _, _, body = fetch_public_url(
        f"{WIKIPEDIA_API}?{params}",
        {"application/json"},
        max_bytes=MAX_SEARCH_BYTES,
        **fetch_kwargs,
    )
    try:
        data = json.loads(body)
    except (ValueError, TypeError):
        raise UnavailableSourceError("Resource search returned an unreadable response.")
    return parse_wikipedia_search(data)
