"""Standalone tests for browser_sources (no network, no Flask).

Run from ExamBuddy/backend/:  python3 -m unittest test_browser_sources -v
DNS and HTTP are faked via the injectable resolver/requester hooks.
"""

import json
import socket
import unittest

import browser_sources as bs

PUBLIC_IP = "93.184.216.34"  # example.com's public address


def resolver_for(mapping):
    def resolve(hostname, port, proto=0):
        ips = mapping.get(hostname)
        if ips is None:
            raise socket.gaierror(f"no such host {hostname}")
        return [
            (socket.AF_INET6 if ":" in ip else socket.AF_INET,
             socket.SOCK_STREAM, proto, "", (ip, port))
            for ip in ips
        ]
    return resolve


PUBLIC = resolver_for({"example.com": [PUBLIC_IP], "en.wikipedia.org": [PUBLIC_IP]})

HTML = """<!doctype html><html><head><title> Photosynthesis &amp; Plants </title>
<style>body{color:red}</style><script>alert('xss')</script></head>
<body><h1>Photosynthesis</h1><p>Plants convert <b>sunlight</b> into energy.</p>
<noscript>enable js</noscript>
<a href="/wiki/Chlorophyll">Chlorophyll</a>
<a href="https://example.com/other">Other</a>
<a href="javascript:alert(1)">bad</a>
<a href="/wiki/Chlorophyll">duplicate</a>
</body></html>"""


class ValidateUrlTests(unittest.TestCase):
    def test_public_https_ok(self):
        parsed, host, port, ips = bs.validate_public_url(
            "https://example.com/page?q=1", resolver=PUBLIC)
        self.assertEqual((host, port, ips), ("example.com", 443, [PUBLIC_IP]))

    def test_rejects_non_http_schemes_and_credentials(self):
        for url in ["file:///etc/passwd", "ftp://example.com", "javascript:alert(1)",
                    "https://user:pass@example.com/", "", "not a url"]:
            with self.assertRaises(bs.UnsupportedSourceError, msg=url):
                bs.validate_public_url(url, resolver=PUBLIC)

    def test_rejects_nonstandard_port(self):
        with self.assertRaises(bs.UnsupportedSourceError):
            bs.validate_public_url("http://example.com:8080/", resolver=PUBLIC)
        with self.assertRaises(bs.UnsupportedSourceError):
            bs.validate_public_url("https://example.com:22/", resolver=PUBLIC)

    def test_blocks_private_loopback_linklocal_reserved(self):
        cases = {
            "internal.example": ["10.0.0.5"],
            "lan.example": ["192.168.1.1"],
            "loop.example": ["127.0.0.1"],
            "meta.example": ["169.254.169.254"],   # cloud metadata
            "v6loop.example": ["::1"],
            "v6priv.example": ["fd00::1"],
            "mixed.example": [PUBLIC_IP, "127.0.0.1"],  # any private -> block
        }
        for host, ips in cases.items():
            with self.assertRaises(bs.BlockedSourceError, msg=host):
                bs.validate_public_url(
                    f"https://{host}/", resolver=resolver_for({host: ips}))

    def test_blocks_localhost_and_odd_ip_spellings(self):
        with self.assertRaises(bs.BlockedSourceError):
            bs.validate_public_url("http://localhost/admin", resolver=PUBLIC)
        # 2130706433 / 0x7f000001 / 127.1 all resolve to 127.0.0.1
        odd = resolver_for({"2130706433": ["127.0.0.1"],
                            "0x7f000001": ["127.0.0.1"],
                            "127.1": ["127.0.0.1"]})
        for host in ["2130706433", "0x7f000001", "127.1"]:
            with self.assertRaises(bs.BlockedSourceError, msg=host):
                bs.validate_public_url(f"http://{host}/", resolver=odd)

    def test_unresolvable_host_is_unavailable_not_crash(self):
        with self.assertRaises(bs.UnavailableSourceError):
            bs.validate_public_url("https://nope.invalid/", resolver=PUBLIC)


class ExtractTests(unittest.TestCase):
    def test_extract_title_text_links_strips_scripts(self):
        out = bs.extract_html(HTML, "https://en.wikipedia.org/wiki/Photosynthesis")
        self.assertEqual(out["title"], "Photosynthesis & Plants")
        self.assertIn("Plants convert sunlight into energy.", out["text"])
        self.assertNotIn("alert", out["text"])
        self.assertNotIn("color:red", out["text"])
        self.assertNotIn("enable js", out["text"])
        urls = [link["url"] for link in out["links"]]
        self.assertEqual(urls, ["https://en.wikipedia.org/wiki/Chlorophyll",
                                "https://example.com/other"])

    def test_extract_malformed_html_does_not_crash(self):
        out = bs.extract_html("<p>unclosed <b>bold", "https://example.com/")
        self.assertIn("unclosed", out["text"])


class FetchTests(unittest.TestCase):
    def requester(self, responses):
        calls = []

        def fake(parsed, hostname, port, ip, max_bytes):
            calls.append((hostname, ip))
            return responses.pop(0)
        fake.calls = calls
        return fake

    def test_scrape_html_end_to_end(self):
        req = self.requester([(200, {"content-type": "text/html; charset=utf-8"},
                               HTML.encode())])
        out = bs.scrape_url("https://example.com/page", resolver=PUBLIC, requester=req)
        self.assertEqual(out["url"], "https://example.com/page")
        self.assertEqual(out["title"], "Photosynthesis & Plants")
        # connected to the validated IP, not a re-resolved name
        self.assertEqual(req.calls, [("example.com", PUBLIC_IP)])

    def test_redirect_to_private_is_blocked(self):
        req = self.requester([(302, {"location": "http://127.0.0.1/admin"}, b"")])
        resolver = resolver_for({"example.com": [PUBLIC_IP],
                                 "127.0.0.1": ["127.0.0.1"]})
        with self.assertRaises(bs.BlockedSourceError):
            bs.scrape_url("https://example.com/", resolver=resolver, requester=req)

    def test_redirect_to_public_followed_and_revalidated(self):
        req = self.requester([
            (301, {"location": "/final"}, b""),
            (200, {"content-type": "text/plain"}, b"Plain notes\nmore"),
        ])
        out = bs.scrape_url("https://example.com/start", resolver=PUBLIC, requester=req)
        self.assertEqual(out["url"], "https://example.com/final")
        self.assertEqual(out["title"], "Plain notes")

    def test_unsupported_content_type_clear_error(self):
        req = self.requester([(200, {"content-type": "application/pdf"}, b"%PDF")])
        with self.assertRaises(bs.UnsupportedSourceError) as ctx:
            bs.scrape_url("https://example.com/x.pdf", resolver=PUBLIC, requester=req)
        self.assertIn("Unsupported content type", str(ctx.exception))

    def test_oversized_and_http_error(self):
        req = self.requester([(200, {"content-type": "text/html"},
                               b"x" * (bs.MAX_BYTES + 1))])
        with self.assertRaises(bs.UnsupportedSourceError):
            bs.scrape_url("https://example.com/big", resolver=PUBLIC, requester=req)
        req = self.requester([(404, {"content-type": "text/html"}, b"nope")])
        with self.assertRaises(bs.UnavailableSourceError):
            bs.scrape_url("https://example.com/missing", resolver=PUBLIC, requester=req)

    def test_page_with_no_readable_text_is_unsupported(self):
        req = self.requester([(200, {"content-type": "text/html"},
                               b"<html><body><script>app()</script></body></html>")])
        with self.assertRaises(bs.UnsupportedSourceError):
            bs.scrape_url("https://example.com/app", resolver=PUBLIC, requester=req)


class SearchTests(unittest.TestCase):
    FIXTURE = {"query": {"search": [
        {"title": "Photosynthesis",
         "snippet": "<span class=\"searchmatch\">Photosynthesis</span> is a process"},
        {"title": "Chlorophyll", "snippet": "green pigment"},
        {"title": "", "snippet": "dropped"},
    ]}}

    def test_parse_wikipedia_search(self):
        results = bs.parse_wikipedia_search(self.FIXTURE)
        self.assertEqual(len(results), 2)
        self.assertEqual(results[0]["url"],
                         "https://en.wikipedia.org/wiki/Photosynthesis")
        self.assertEqual(results[0]["snippet"], "Photosynthesis is a process")
        self.assertEqual(bs.parse_wikipedia_search({}), [])
        self.assertEqual(bs.parse_wikipedia_search(None), [])

    def test_search_resources_uses_wikipedia_api(self):
        seen = {}

        def fake(parsed, hostname, port, ip, max_bytes):
            seen["host"] = hostname
            seen["query"] = parsed.query
            return 200, {"content-type": "application/json"}, \
                json.dumps(self.FIXTURE).encode()

        results = bs.search_resources("photosynthesis", resolver=PUBLIC, requester=fake)
        self.assertEqual(seen["host"], "en.wikipedia.org")
        self.assertIn("srsearch=photosynthesis", seen["query"])
        self.assertEqual(len(results), 2)

    def test_empty_query_rejected(self):
        with self.assertRaises(bs.UnsupportedSourceError):
            bs.search_resources("   ", resolver=PUBLIC)


if __name__ == "__main__":
    unittest.main()
