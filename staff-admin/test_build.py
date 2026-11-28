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
