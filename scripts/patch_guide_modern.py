#!/usr/bin/env python3
from pathlib import Path
import sys

if len(sys.argv) != 2:
    raise SystemExit("Usage: patch_guide_modern.py /path/to/jellyfin-web")

root = Path(sys.argv[1])
guide_js = root / "src/components/guide/guide.js"

def replace_once(path: Path, old: str, new: str) -> None:
    text = path.read_text(encoding="utf-8")
    count = text.count(old)
    if count != 1:
        raise SystemExit(
            f"Safety check failed for {path}: expected exactly one patch target, found {count}"
        )
    path.write_text(text.replace(old, new, 1), encoding="utf-8")

# Load our CSS after Jellyfin's normal Guide/Programs CSS so these are deliberate overrides.
replace_once(
    guide_js,
    "import './programs.scss';\n",
    "import './programs.scss';\nimport './category-modern.scss';\n",
)

# Guarantee the XMLTV/Jellyfin programme overview is available for the inspector bar.
replace_once(
    guide_js,
    "            const programFields = [];\n",
    "            const programFields = ['Overview'];\n",
)

# Multiple requested ItemFields must be comma separated.
replace_once(
    guide_js,
    "                programQuery.Fields = programFields.join('');\n",
    "                programQuery.Fields = programFields.join(',');\n",
)

# Add safe data attributes + sport classification used by Cyber Stadium accents and bottom inspector.
replace_once(
    guide_js,
    "            const isAttribute = endPercent >= 2 ? ' is=\"emby-programcell\"' : '';\n",
    """            const tooltipTitle = program.Name || '';
            const tooltipOverview = program.Overview || program.EpisodeTitle || '';
            const tooltipTime = getDisplayTime(program.StartDateLocal) + ' – ' + getDisplayTime(program.EndDateLocal);
            const sportHaystack = (tooltipTitle + ' ' + tooltipOverview).toLowerCase();
            let guideSport = 'default';
            if (/premier league|epl|football|soccer|champions league|ucl|efl|spfl|bundesliga/.test(sportHaystack)) {
                guideSport = 'football';
            } else if (/darts|f1|formula 1|motogp|snooker|pool/.test(sportHaystack)) {
                guideSport = 'darts';
            } else if (/ufc|mma|boxing|ppv|fight night/.test(sportHaystack)) {
                guideSport = 'combat';
            } else if (/nfl|nba|nhl|mlb|super bowl/.test(sportHaystack)) {
                guideSport = 'ussports';
            } else if (/cricket|test cricket|t20|rugby|golf|tennis|skiing|cycling/.test(sportHaystack)) {
                guideSport = 'cricket';
            }
            const tooltipAttributes =
                ' data-guide-title="' + escapeHtml(tooltipTitle) + '"' +
                ' data-guide-overview="' + escapeHtml(tooltipOverview) + '"' +
                ' data-guide-time="' + escapeHtml(tooltipTime) + '"' +
                ' data-guide-sport="' + guideSport + '"';

            const isAttribute = endPercent >= 2 ? ' is="emby-programcell"' : '';
""",
)

replace_once(
    guide_js,
    """            html += '<button' + isAttribute + ' data-action="' + clickAction + '"' + timerAttributes + ' data-channelid="' + program.ChannelId + '" data-id="' + program.Id + '" data-serverid="' + program.ServerId + '" data-startdate="' + program.StartDate + '" data-enddate="' + program.EndDate + '" data-type="' + program.Type + '" class="' + cssClass + '" style="left:' + startPercent + '%;width:' + endPercent + '%;">';
""",
    """            html += '<button' + isAttribute + tooltipAttributes + ' data-action="' + clickAction + '"' + timerAttributes + ' data-channelid="' + program.ChannelId + '" data-id="' + program.Id + '" data-serverid="' + program.ServerId + '" data-startdate="' + program.StartDate + '" data-enddate="' + program.EndDate + '" data-type="' + program.Type + '" class="' + cssClass + '" style="left:calc(' + startPercent + '% + 1px);width:calc(' + endPercent + '% - 2px);">';
""",
)

# Scope the visual redesign to this Guide only.
replace_once(
    guide_js,
    "    guideContext.classList.add('tvguide');\n",
    "    guideContext.classList.add('tvguide', 'modernCategoryGuide');\n",
)

# Install one docked bottom inspector bar (keeps .modernGuideTooltip class for verification compatibility).
replace_once(
    guide_js,
    """    const programGrid = guideContext.querySelector('.programGrid');
    const timeslotHeaders = guideContext.querySelector('.timeslotHeaders');
""",
    """    const programGrid = guideContext.querySelector('.programGrid');
    const timeslotHeaders = guideContext.querySelector('.timeslotHeaders');

    const modernGuideTooltip = document.createElement('div');
    modernGuideTooltip.className = 'modernGuideTooltip modernGuideInspector';

    const modernGuideTooltipMeta = document.createElement('div');
    modernGuideTooltipMeta.className = 'modernGuideTooltip-meta';

    const modernGuideTooltipTitle = document.createElement('div');
    modernGuideTooltipTitle.className = 'modernGuideTooltip-title';
    modernGuideTooltipTitle.textContent = 'Hover or focus a programme to inspect details';

    const modernGuideTooltipTime = document.createElement('div');
    modernGuideTooltipTime.className = 'modernGuideTooltip-time';

    const modernGuideTooltipOverview = document.createElement('div');
    modernGuideTooltipOverview.className = 'modernGuideTooltip-overview';

    modernGuideTooltipMeta.append(modernGuideTooltipTitle, modernGuideTooltipTime);
    modernGuideTooltip.append(modernGuideTooltipMeta, modernGuideTooltipOverview);
    guideContext.appendChild(modernGuideTooltip);

    const showModernGuideTooltip = cell => {
        if (!cell) return;

        const title = cell.getAttribute('data-guide-title') || '';
        const overview = cell.getAttribute('data-guide-overview') || '';
        const time = cell.getAttribute('data-guide-time') || '';

        if (!title && !overview && !time) return;

        modernGuideTooltipTitle.textContent = title;
        modernGuideTooltipTime.textContent = time;
        modernGuideTooltipTime.hidden = !time;
        modernGuideTooltipOverview.textContent = overview || 'Click programme to watch or view options.';
        modernGuideTooltip.classList.add('show');
    };

    const onModernGuideMouseOver = event => {
        const cell = dom.parentWithClass(event.target, 'programCell');
        if (cell) showModernGuideTooltip(cell);
    };

    const onModernGuideFocusIn = event => {
        const cell = dom.parentWithClass(event.target, 'programCell');
        if (cell) showModernGuideTooltip(cell);
    };

    guideContext.addEventListener('mouseover', onModernGuideMouseOver);
    guideContext.addEventListener('focusin', onModernGuideFocusIn);

    self._modernGuideTooltipCleanup = () => {
        guideContext.removeEventListener('mouseover', onModernGuideMouseOver);
        guideContext.removeEventListener('focusin', onModernGuideFocusIn);
        modernGuideTooltip.remove();
        self._modernGuideTooltipCleanup = null;
    };
""",
)

# Clean up inspector/listeners when the Guide instance is destroyed.
replace_once(
    guide_js,
    """        setScrollEvents(options.element, false);
        itemShortcuts.off(options.element);
        items = {};
""",
    """        setScrollEvents(options.element, false);
        itemShortcuts.off(options.element);
        if (self._modernGuideTooltipCleanup) {
            self._modernGuideTooltipCleanup();
        }
        items = {};
""",
)

print("Applied Cyber Stadium Guide styling, sport borders, and docked bottom inspector bar")
