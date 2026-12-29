#!/usr/bin/env python3
import json
from pathlib import Path
import sys

if len(sys.argv) != 2:
    raise SystemExit("Usage: verify_v6_customizations.py /path/to/jellyfin-web")

root = Path(sys.argv[1])
checks = {
    "src/apps/modern/features/libraries/components/LiveTvCategoriesView.tsx": [
        "LiveTvCategoryBrowser",
        "live-tv-programmes-top-category-groups-v2",
        "getLiveTvCategoryLabel(selectedCategory?.name"
    ],
    "src/apps/modern/features/libraries/components/GuideView.tsx": [
        "LiveTvCategoryBrowser",
        "live-tv-guide-top-category-groups-v2",
        "useLiveTvCategoryGuideChannels",
        "data-guide-category={getLiveTvCategoryLabel("
    ],
    "src/apps/modern/features/libraries/hooks/api/useLiveTvCategoryGuideChannels.ts": [
        "fetchLiveTvCategoryChannels",
        "liveTvJellyfinAdapter",
        "GuideChannels"
    ],
    "src/apps/modern/features/libraries/utils/liveTvCategoriesApi.ts": [
        "fetchLiveTvCategoryChannels"
    ],
    "src/apps/modern/features/libraries/utils/liveTvJellyfinAdapter.ts": [
        "export { type JellyfinApiContext, useApi }"
    ],
    "src/apps/modern/features/libraries/utils/liveTvCategoryGroups.generated.ts": [
        '"Main Sports"',
        '"English Football"',
        '"Miscellaneous"'
    ],
    "src/components/guide/guide.js": [
        "Array.isArray(options.channels)",
        "btnGuideCategories",
        "category-modern.scss",
        "modernGuideTooltip"
    ],
    "src/components/guide/tvguide.template.html": [
        "btnGuideCategories"
    ],
    "src/components/guide/category-modern.scss": [
        "--modern-guide-row-height: 72px",
        ".guideChannelImage",
        "position: absolute !important"
    ]
}

for relative, needles in checks.items():
    path = root / relative
    if not path.is_file():
        raise SystemExit(f"Required assembled Web file is missing: {relative}")
    text = path.read_text(encoding="utf-8")
    for needle in needles:
        if needle not in text:
            raise SystemExit(f"Custom v6 verification failed: {relative} is missing {needle!r}")

package = json.loads((root / "package.json").read_text(encoding="utf-8"))
sdk_version = package.get("dependencies", {}).get("@jellyfin/sdk")
if package.get("version") != "12.4.0" or sdk_version != "1.0.2":
    raise SystemExit(
        "Expected Jellyfin Web 12.4.0 with @jellyfin/sdk 1.0.2; "
        f"found Web {package.get('version')} and SDK {sdk_version}"
    )

print("Verified Jellyfin Web 12.4 / SDK 1.0.2 plus custom grouped Programmes and filtered Guide")
