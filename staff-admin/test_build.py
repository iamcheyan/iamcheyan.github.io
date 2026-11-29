"""Check the real public build without writing to the working tree."""

import json
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


ROOT = Path(__file__).resolve().parent.parent
LOCALES = {"content_jp.json": "index.html", "content_zh.json": "index.zh-cn.html"}


class PublicBuildTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        for file in ("app.py", "index.template.html"):
            shutil.copyfile(ROOT / file, self.root / file)
        shutil.copytree(ROOT / "data", self.root / "data")

    def build(self):
        subprocess.run([sys.executable, "app.py", "--build-only"], cwd=self.root, check=True)

    def test_current_content_regenerates_identical_public_pages(self):
        self.build()
        for page in LOCALES.values():
            with self.subTest(page=page):
                self.assertEqual((self.root / page).read_bytes(), (ROOT / page).read_bytes())

    def test_json_edit_builds_only_into_its_locale(self):
        name = "content_zh.json"
        path = self.root / "data" / name
        content = json.loads(path.read_text(encoding="utf-8"))
        marker = "Build check: 校对"
        content["web_project_list"][0]["title"] = marker
        path.write_text(json.dumps(content, ensure_ascii=False), encoding="utf-8")
        self.build()
        self.assertIn(marker, (self.root / LOCALES[name]).read_text(encoding="utf-8"))
        self.assertEqual((self.root / "index.html").read_bytes(), (ROOT / "index.html").read_bytes())

    def test_hidden_records_are_filtered_from_the_static_build(self):
        path = self.root / "data" / "content_zh.json"
        content = json.loads(path.read_text(encoding="utf-8"))
        content["video"]["visible"] = False
        for marker, item, field in [
            ("Hidden web project", content["web_project_list"][0], "title"),
            ("Hidden book", content["books"]["list"][0], "title"),
            ("Hidden credit", content["projects"]["list"][0], "title"),
            ("Hidden event", content["events"]["years"][0]["items"][0], "text"),
            ("Hidden year", content["events"]["years"][1], "year"),
        ]:
            item[field] = marker
            item["visible"] = False
        # Some existing credits share destinations; use a unique pair to test inheritance.
        content["projects"]["list"][0]["link"] = "https://example.test/sole-credit"
        content["projects"]["imgs"][0].update(title="Image hidden with credit", link="https://example.test/sole-credit")
        content["projects"]["imgs"][1].update(title="Independently hidden image", visible=False)
        path.write_text(json.dumps(content, ensure_ascii=False), encoding="utf-8")
        self.build()
        output = (self.root / "index.zh-cn.html").read_text(encoding="utf-8")
        for label in ("Hidden web project", "Hidden book", "Hidden credit", "Hidden event", "Hidden year",
                      "Image hidden with credit", "Independently hidden image"):
            self.assertNotIn(label, output)
        self.assertIn('class="youtube-video" data-live-visibility hidden', output)
        self.assertIn('id="about-me-title"', output)
