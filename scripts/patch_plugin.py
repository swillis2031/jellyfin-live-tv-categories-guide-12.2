#!/usr/bin/env python3
from pathlib import Path
import json
import subprocess
import sys

if len(sys.argv) != 3:
    raise SystemExit("Usage: patch_plugin.py /path/to/plugin-source VERSION")

root = Path(sys.argv[1])
version = sys.argv[2]
compatibility_path = root / "web/compatibility.json"
compatibility = json.loads(compatibility_path.read_text(encoding="utf-8"))
if compatibility.get("commit") != "0a580ce8df89282dfd120b6d5efb8e106da23bd5":
    raise SystemExit(f"Unexpected Jellyfin Web compatibility pin in {compatibility_path}")
if compatibility.get("serverWebVersion") != "12.4.0":
    raise SystemExit(f"Expected Jellyfin Web 12.4.0 in {compatibility_path}")

project_path = root / "Jellyfin.Plugin.LiveTvCategories/Jellyfin.Plugin.LiveTvCategories.csproj"
project = project_path.read_text(encoding="utf-8")
if "<TargetFramework>net10.0</TargetFramework>" not in project:
    raise SystemExit(f"Expected upstream .NET 10 plugin project in {project_path}")
if "<JellyfinApiVersion Condition=\"'$(JellyfinApiVersion)' == ''\">12.0.0</JellyfinApiVersion>" not in project:
    raise SystemExit(f"Expected upstream minimum Jellyfin API 12.0.0 in {project_path}")

version_script = Path(__file__).with_name("set_custom_version.py")
subprocess.run(
    [sys.executable, str(version_script), str(root), version],
    check=True
)
print("Verified upstream v0.9.0.1 Jellyfin 12.4 compatibility without rewriting its API target")
