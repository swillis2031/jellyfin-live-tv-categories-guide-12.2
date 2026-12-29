import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import React, { type FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import Guide from 'components/guide/guide';
import Loading from 'components/loading/LoadingComponent';
import { playbackManager } from 'components/playback/playbackmanager';
import globalize from 'lib/globalize';

import LiveTvCategoryBrowser, {
    BroadcastCommandRail,
    getDefaultViewForCategory
} from './LiveTvCategoryBrowser';
import { useLiveTvCategories } from '../hooks/api/useLiveTvCategories';
import { useLiveTvCategoryGuideChannels } from '../hooks/api/useLiveTvCategoryGuideChannels';
import liveTvCategoryGroupConfig, {
    type LiveTvDefaultViewMode,
    type LiveTvTickerScope
} from '../utils/liveTvCategoryGroups.generated';
import { getLiveTvCategoryLabel } from '../utils/liveTvCategoryLabel';

import 'material-design-icons-iconfont';
import 'elements/emby-programcell/emby-programcell';
import 'elements/emby-button/emby-button';
import 'elements/emby-button/paper-icon-button-light';
import 'elements/emby-tabs/emby-tabs';
import 'elements/emby-scroller/emby-scroller';
import 'components/guide/guide.scss';
import 'components/guide/programs.scss';
import 'styles/scrollstyles.scss';
import 'styles/flexstyles.scss';

const ALL_CHANNELS_ID = 'all-channels';
const GUIDE_CATEGORY_PARAM = 'guideCategoryId';
const GUIDE_STORAGE_KEY = 'live-tv-guide-top-category-groups-v2';
const THEME_MODE_STORAGE_KEY = 'bc-theme-mode-v1';
const CHANNEL_CACHE_KEY_PREFIX = 'bc-channel-meta-v2:';
const CHANNEL_CACHE_TTL_MS = 300000;
const PROGRAM_REFRESH_MS = 120000;

type BcThemeMode = 'auto' | 'dark' | 'light';
type BcScheme = 'dark' | 'light';

interface ChannelMeta {
    id: string;
    name: string;
    number: string;
    isFavorite: boolean;
}

interface AiringProgram {
    id: string;
    channelId: string;
    name: string;
    overview?: string;
}

interface LiveTickerItem {
    id: string;
    channelId: string;
    channelNumber: string;
    channelName: string;
    programName: string;
}

const normaliseTitleKey = (title: string): string => (
    title
        .toLowerCase()
        .replace(/^live[:\s-]+/i, '')
        .replace(/\[new\]|\[live\]|\(live\)|\[hd\]|\[uhd\]/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
);

const isIgnoredTitle = (title: string, patterns: string[]): boolean => {
    const lower = title.trim().toLowerCase();
    if (!lower) return true;
    return patterns.some(p => lower.includes(p.toLowerCase()));
};

const parseRgbLuminance = (colorStr?: string | null): number | null => {
    if (!colorStr) return null;
    const match = colorStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i);
    if (!match) return null;
    const alpha = match[4] !== undefined ? Number.parseFloat(match[4]) : 1;
    if (alpha < 0.25) return null;
    const r = Number.parseInt(match[1], 10);
    const g = Number.parseInt(match[2], 10);
    const b = Number.parseInt(match[3], 10);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
};

const detectParentScheme = (): BcScheme => {
    const probes: (Element | null)[] = [
        document.querySelector('.skinHeader'),
        document.querySelector('.backgroundContainer'),
        document.querySelector('.skinBody'),
        document.body,
        document.documentElement
    ];

    for (const el of probes) {
        if (!el) continue;
        const lum = parseRgbLuminance(window.getComputedStyle(el).backgroundColor);
        if (lum !== null) {
            return lum > 0.55 ? 'light' : 'dark';
        }
    }

    const attr = (
        document.documentElement.getAttribute('data-theme')
        || document.body.getAttribute('data-theme')
        || ''
    ).toLowerCase();
    if (attr.includes('light')) return 'light';

    return 'dark';
};

const loadStoredThemeMode = (): BcThemeMode => {
    try {
        const raw = window.localStorage.getItem(THEME_MODE_STORAGE_KEY);
        if (raw === 'dark' || raw === 'light' || raw === 'auto') return raw;
    } catch {
        // ignore storage restrictions
    }
    return 'auto';
};

const clearStuckGuideSpinner = () => {
    try {
        document.querySelectorAll('.docspinner').forEach(el => {
            el.classList.add('hide');
        });
        (window as any).Dashboard?.hideLoadingMsg?.();
    } catch {
        // non-fatal cleanup
    }
};

const readCachedChannels = (cacheKey: string): ChannelMeta[] | null => {
    try {
        const raw = window.sessionStorage.getItem(cacheKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { ts?: number; items?: ChannelMeta[] };
        if (!parsed?.ts || !Array.isArray(parsed.items)) return null;
        if (Date.now() - parsed.ts > CHANNEL_CACHE_TTL_MS) return null;
        return parsed.items;
    } catch {
        return null;
    }
};

const writeCachedChannels = (cacheKey: string, items: ChannelMeta[]) => {
    try {
        window.sessionStorage.setItem(cacheKey, JSON.stringify({ ts: Date.now(), items }));
    } catch {
        // ignore quota/privacy errors
    }
};

const getChannelLogoUrl = (channel: any): string | null => {
    const apiClient = window.ApiClient as any;
    const tag = channel?.ImageTags?.Primary;
    if (!apiClient || !channel?.Id || !tag) return null;

    return apiClient.getImageUrl(channel.Id, {
        type: 'Primary',
        tag,
        maxHeight: 140,
        quality: 90
    });
};

const playChannelNow = (channelId?: string) => {
    if (!channelId) return;
    const serverId = window.ApiClient?.serverId();
    if (!serverId) return;

    void playbackManager.play({
        ids: [ channelId ],
        serverId
    });
};

const GuideView: FC = () => {
    const [ searchParams, setSearchParams ] = useSearchParams();
    const rawCategoryId = searchParams.get(GUIDE_CATEGORY_PARAM);
    const categoriesQuery = useLiveTvCategories();
    const categories = categoriesQuery.data ?? [];

    const autoGridConfig = liveTvCategoryGroupConfig.settings.auto_grid;
    const tickerConfig = liveTvCategoryGroupConfig.settings.live_ticker;

    const [ themeMode, setThemeMode ] = useState<BcThemeMode>(() => loadStoredThemeMode());
    const [ parentScheme, setParentScheme ] = useState<BcScheme>(() => detectParentScheme());
    const resolvedScheme: BcScheme = themeMode === 'auto' ? parentScheme : themeMode;

    const [ railCollapsed, setRailCollapsed ] = useState(false);
    const [ showTicker, setShowTicker ] = useState(tickerConfig.enabled);
    const [ tickerScope, setTickerScope ] = useState<LiveTvTickerScope>(tickerConfig.default_scope);
    const [ viewModeOverride, setViewModeOverride ] = useState<LiveTvDefaultViewMode | null>(null);
    const [ autoGridCategoryMap, setAutoGridCategoryMap ] = useState<Record<string, boolean>>({});
    const [ gridFilter, setGridFilter ] = useState('');
    const [ hoveredChannel, setHoveredChannel ] = useState<any | null>(null);

    const [ channelMetaList, setChannelMetaList ] = useState<ChannelMeta[]>([]);
    const [ airingByChannelId, setAiringByChannelId ] = useState(
        (): Map<string, AiringProgram> => new Map()
    );
    const [ programsLoaded, setProgramsLoaded ] = useState(false);

    // Watch Jellyfin's parent theme so Auto mode updates live on theme changes.
    useEffect(() => {
        const update = () => {
            setParentScheme(prev => {
                const next = detectParentScheme();
                return prev === next ? prev : next;
            });
        };

        update();
        const timer = window.setTimeout(update, 350);

        const attrObserver = new MutationObserver(update);
        attrObserver.observe(document.documentElement, {
            attributes: true,
            attributeFilter: [ 'class', 'style', 'data-theme' ]
        });
        attrObserver.observe(document.body, {
            attributes: true,
            attributeFilter: [ 'class', 'style', 'data-theme' ]
        });

        const headObserver = new MutationObserver(() => {
            window.setTimeout(update, 180);
        });
        headObserver.observe(document.head, { childList: true });

        return () => {
            window.clearTimeout(timer);
            attrObserver.disconnect();
            headObserver.disconnect();
        };
    }, []);

    const handleSetThemeMode = useCallback((mode: BcThemeMode) => {
        setThemeMode(mode);
        try {
            window.localStorage.setItem(THEME_MODE_STORAGE_KEY, mode);
        } catch {
            // ignore storage errors
        }
    }, []);

    // Default to Sky/TNT Sports (or first category) so Broadcast Command opens straight into Live TV.
    const defaultCategoryId = useMemo(() => {
        if (!categories.length) return ALL_CHANNELS_ID;
        const preferred = categories.find(c => /sky\/tnt sports/i.test(c.name));
        return preferred?.id ?? categories[0].id;
    }, [ categories ]);

    const categoryId = rawCategoryId || defaultCategoryId;
    const requestedCategoryId = categoryId && categoryId !== ALL_CHANNELS_ID ? categoryId : null;
    const channelsQuery = useLiveTvCategoryGuideChannels(requestedCategoryId);

    const guideInstance = useRef<Guide | null>(null);
    const tvGuideContainerRef = useRef<HTMLDivElement>(null);

    const totalChannels = useMemo(
        () => categories.reduce((total, category) => total + category.channelCount, 0),
        [ categories ]
    );

    const selectedCategory = categoryId === ALL_CHANNELS_ID
        ? { id: ALL_CHANNELS_ID, name: globalize.translate('AllChannels'), channelCount: totalChannels }
        : categories.find(category => category.id === categoryId);

    const suppliedChannels = categoryId === ALL_CHANNELS_ID
        ? undefined
        : channelsQuery.data?.Items;

    const guideReady = categoryId === ALL_CHANNELS_ID
        || (channelsQuery.isSuccess && (suppliedChannels?.length ?? 0) > 0);

    // Tier 1: Fast cached channel metadata with AddCurrentProgram=false (avoids 1000x DB stalls).
    useEffect(() => {
        let cancelled = false;
        const apiClient = window.ApiClient as any;
        if (!apiClient?.getLiveTvChannels) return;

        const userId = String(apiClient.getCurrentUserId?.() ?? 'anon');
        const serverId = String(apiClient.serverId?.() ?? 'default');
        const cacheKey = `${CHANNEL_CACHE_KEY_PREFIX}${serverId}:${userId}`;

        const cached = readCachedChannels(cacheKey);
        if (cached) {
            setChannelMetaList(cached);
            return;
        }

        const loadChannels = async () => {
            try {
                const result = await apiClient.getLiveTvChannels({
                    UserId: userId,
                    Limit: 1000,
                    EnableUserData: true,
                    AddCurrentProgram: false,
                    EnableImageTypes: [],
                    EnableTotalRecordCount: false
                });
                if (cancelled) return;

                const items: any[] = result?.Items ?? [];
                const mapped: ChannelMeta[] = items
                    .filter(ch => ch?.Id)
                    .map(ch => ({
                        id: String(ch.Id),
                        name: String(ch.Name || '').trim(),
                        number: String(ch.ChannelNumber ?? ch.Number ?? '').trim(),
                        isFavorite: Boolean(ch.UserData?.IsFavorite)
                    }));

                writeCachedChannels(cacheKey, mapped);
                setChannelMetaList(mapped);
            } catch {
                // Non-fatal: ticker/labels fall back to supplied category channels.
            }
        };

        void loadChannels();

        return () => {
            cancelled = true;
        };
    }, []);

    // Tier 2: Deferred compact airing-program batch (keeps first Grid/Favourites render unblocked).
    useEffect(() => {
        let cancelled = false;
        const apiClient = window.ApiClient as any;
        if (!apiClient?.getLiveTvPrograms) return;

        const fetchAiring = async () => {
            try {
                const result = await apiClient.getLiveTvPrograms({
                    UserId: apiClient.getCurrentUserId(),
                    IsAiring: true,
                    HasAired: false,
                    Limit: 160,
                    EnableImages: false,
                    EnableUserData: false,
                    EnableTotalRecordCount: false,
                    Fields: 'Overview'
                });
                if (cancelled) return;

                const map = new Map<string, AiringProgram>();
                for (const p of result?.Items ?? []) {
                    const cid = p?.ChannelId ? String(p.ChannelId) : '';
                    if (!cid || map.has(cid) || !p?.Name) continue;
                    map.set(cid, {
                        id: p.Id ? String(p.Id) : `${cid}-${p.Name}`,
                        channelId: cid,
                        name: String(p.Name).trim(),
                        overview: p.Overview ? String(p.Overview).trim() : undefined
                    });
                }

                setAiringByChannelId(map);
                setProgramsLoaded(true);
            } catch {
                if (!cancelled) setProgramsLoaded(true);
            }
        };

        const initialTimer = window.setTimeout(() => {
            if (!cancelled) void fetchAiring();
        }, 300);

        const interval = window.setInterval(() => {
            if (!document.hidden && !cancelled) {
                void fetchAiring();
            }
        }, PROGRAM_REFRESH_MS);

        return () => {
            cancelled = true;
            window.clearTimeout(initialTimer);
            window.clearInterval(interval);
        };
    }, []);

    const channelMetaById = useMemo(
        () => new Map<string, ChannelMeta>(channelMetaList.map(m => [ m.id, m ])),
        [ channelMetaList ]
    );

    const channelMetaByNumber = useMemo(() => {
        const map = new Map<string, ChannelMeta>();
        for (const meta of channelMetaList) {
            if (meta.number && !map.has(meta.number)) {
                map.set(meta.number, meta);
            }
        }
        return map;
    }, [ channelMetaList ]);

    const presetViewMode = useMemo<LiveTvDefaultViewMode>(() => {
        if (categoryId === ALL_CHANNELS_ID) return 'epg';
        return getDefaultViewForCategory(selectedCategory?.name);
    }, [ categoryId, selectedCategory?.name ]);

    const isAutoGrid = Boolean(
        autoGridConfig.enabled
        && categoryId !== ALL_CHANNELS_ID
        && presetViewMode === 'epg'
        && autoGridCategoryMap[categoryId] === true
    );

    const activeViewMode: LiveTvDefaultViewMode = viewModeOverride
        ?? (isAutoGrid ? 'grid' : presetViewMode);

    // Clear any lingering native Guide spinner whenever Grid view is active.
    useEffect(() => {
        if (activeViewMode === 'grid') {
            clearStuckGuideSpinner();
        }
    }, [ activeViewMode, categoryId ]);

    const selectCategory = useCallback((selectedCategoryId: string) => {
        setViewModeOverride(null);
        setGridFilter('');
        setHoveredChannel(null);
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('categoryId');
        nextParams.delete('categoryStartIndex');
        nextParams.set(GUIDE_CATEGORY_PARAM, selectedCategoryId);
        setSearchParams(nextParams);
    }, [ searchParams, setSearchParams ]);

    const returnToCategories = useCallback(() => {
        setRailCollapsed(false);
    }, []);

    // Build filtered, deduplicated, real-name LIVE NOW pills.
    const liveTickerItems = useMemo<LiveTickerItem[]>(() => {
        if (!tickerConfig.enabled) return [];

        const ignore = tickerConfig.ignore_title_patterns ?? [];
        const pinnedNums = tickerConfig.pinned_channel_numbers ?? [];
        const pinnedNames = tickerConfig.pinned_channel_names ?? [];

        type Candidate = LiveTickerItem & { rank: number; subOrder: number; numericCh: number };
        const buildFromList = (source: ChannelMeta[], filterByPinned: boolean): Candidate[] => {
            const out: Candidate[] = [];
            for (const ch of source) {
                const prog = airingByChannelId.get(ch.id);
                const title = prog?.name || '';
                if (!title || isIgnoredTitle(title, ignore)) continue;

                const numericCh = Number.parseFloat(ch.number) || 99999;
                const lowerName = ch.name.toLowerCase();

                let rank = 99;
                let subOrder = 999;

                if (filterByPinned) {
                    const numIdx = pinnedNums.findIndex(n => n.trim() === ch.number);
                    if (numIdx !== -1) {
                        rank = 0;
                        subOrder = numIdx;
                    } else {
                        const nameIdx = pinnedNames.findIndex(n => lowerName.includes(n.toLowerCase()));
                        if (nameIdx !== -1) {
                            rank = 1;
                            subOrder = nameIdx;
                        } else if (tickerConfig.include_jellyfin_favourites && ch.isFavorite) {
                            rank = 2;
                            subOrder = numericCh;
                        } else {
                            continue;
                        }
                    }
                } else {
                    const isLiveMatch = /\blive\b|\bv\b|\bvs\b|@/i.test(title);
                    rank = isLiveMatch ? 0 : 1;
                    subOrder = numericCh;
                }

                out.push({
                    id: prog?.id || `${ch.id}-${title}`,
                    channelId: ch.id,
                    channelNumber: ch.number,
                    channelName: ch.name || (ch.number ? `Ch ${ch.number}` : 'Channel'),
                    programName: title,
                    rank,
                    subOrder,
                    numericCh
                });
            }
            return out;
        };

        let candidates: Candidate[] = [];

        if (tickerScope === 'category' && categoryId !== ALL_CHANNELS_ID && suppliedChannels?.length) {
            const catMetas: ChannelMeta[] = suppliedChannels.map((ch: any) => {
                const cid = String(ch?.Id ?? '');
                const cached = channelMetaById.get(cid);
                if (cached) return cached;
                return {
                    id: cid,
                    name: String(ch?.Name || '').trim(),
                    number: String(ch?.ChannelNumber ?? ch?.Number ?? '').trim(),
                    isFavorite: Boolean(ch?.UserData?.IsFavorite)
                };
            });
            candidates = buildFromList(catMetas, false);
        } else {
            candidates = buildFromList(channelMetaList, true);
            if (candidates.length === 0) {
                candidates = buildFromList(channelMetaList, false);
            }
        }

        candidates.sort((a, b) => (a.rank - b.rank) || (a.subOrder - b.subOrder) || (a.numericCh - b.numericCh));

        const seenTitles = new Set<string>();
        const seenChannels = new Set<string>();
        const finalItems: LiveTickerItem[] = [];

        for (const item of candidates) {
            if (seenChannels.has(item.channelId)) continue;

            if (tickerConfig.dedupe_by_title) {
                const key = normaliseTitleKey(item.programName);
                if (key && seenTitles.has(key)) continue;
                if (key) seenTitles.add(key);
            }

            seenChannels.add(item.channelId);
            finalItems.push({
                id: item.id,
                channelId: item.channelId,
                channelNumber: item.channelNumber,
                channelName: item.channelName,
                programName: item.programName
            });

            if (finalItems.length >= tickerConfig.max_items) break;
        }

        return finalItems;
    }, [
        airingByChannelId,
        categoryId,
        channelMetaById,
        channelMetaList,
        suppliedChannels,
        tickerConfig,
        tickerScope
    ]);

    // Mount Jellyfin's native Guide when in EPG mode.
    useEffect(() => {
        if (activeViewMode !== 'epg' || !categoryId || !guideReady) return;

        const element = tvGuideContainerRef.current;
        if (!element) return;

        if (guideInstance.current) {
            guideInstance.current.destroy();
            guideInstance.current = null;
        }

        element.innerHTML = '';

        const instance = new Guide({
            element,
            serverId: window.ApiClient.serverId(),
            channels: suppliedChannels,
            onCategories: returnToCategories
        });

        guideInstance.current = instance;

        return () => {
            instance.destroy();
            if (guideInstance.current === instance) guideInstance.current = null;
            element.innerHTML = '';
            clearStuckGuideSpinner();
        };
    }, [ activeViewMode, categoryId, guideReady, returnToCategories, suppliedChannels ]);

    // Inject faded channel names + inspect rendered EPG rows for sparse auto-grid fallback.
    useEffect(() => {
        if (activeViewMode !== 'epg' || !guideReady) return;
        const container = tvGuideContainerRef.current;
        if (!container) return;

        const suppliedById = new Map<string, any>();
        const suppliedByNumber = new Map<string, any>();
        for (const ch of suppliedChannels ?? []) {
            if (ch?.Id) suppliedById.set(String(ch.Id), ch);
            const num = String(ch?.ChannelNumber ?? ch?.Number ?? '').trim();
            if (num && !suppliedByNumber.has(num)) suppliedByNumber.set(num, ch);
        }

        const annotateChannelHeaders = () => {
            const cells = container.querySelectorAll('.guide-channelHeaderCell');
            cells.forEach(cell => {
                if (cell.querySelector('.bcChannelHeaderLabel')) return;

                const existingName = cell.querySelector('.guideChannelName') as HTMLElement | null;
                if (
                    existingName
                    && existingName.textContent?.trim()
                    && window.getComputedStyle(existingName).display !== 'none'
                ) {
                    return;
                }

                const dataId = cell.getAttribute('data-id') || '';
                const numText = cell.querySelector('.guideChannelNumber')?.textContent?.trim() || '';

                const name = (dataId && (suppliedById.get(dataId)?.Name || channelMetaById.get(dataId)?.name))
                    || (numText && (suppliedByNumber.get(numText)?.Name || channelMetaByNumber.get(numText)?.name))
                    || '';

                if (!name) return;

                const label = document.createElement('span');
                label.className = 'bcChannelHeaderLabel';
                label.setAttribute('aria-hidden', 'true');
                label.textContent = String(name).trim();
                cell.appendChild(label);
            });
        };

        let settleTimer: number | undefined;
        let domCheckDone = !autoGridConfig.enabled
            || categoryId === ALL_CHANNELS_ID
            || presetViewMode !== 'epg'
            || autoGridCategoryMap[categoryId] !== undefined;

        const checkDomCoverage = () => {
            if (domCheckDone) return;
            const rows = container.querySelectorAll('.channelPrograms');
            if (rows.length < autoGridConfig.min_channels) return;

            if (container.querySelector('.docspinner:not(.hide)')) {
                settleTimer = window.setTimeout(checkDomCoverage, 450);
                return;
            }

            let populated = 0;
            rows.forEach(row => {
                if (row.querySelector('.programCell')) populated += 1;
            });

            domCheckDone = true;
            const shouldUseGrid = (populated / rows.length) < autoGridConfig.min_coverage_ratio;
            setAutoGridCategoryMap(prev => (
                prev[categoryId] === shouldUseGrid
                    ? prev
                    : { ...prev, [categoryId]: shouldUseGrid }
            ));
        };

        let rafId: number | undefined;
        const schedulePass = () => {
            if (rafId !== undefined) window.cancelAnimationFrame(rafId);
            rafId = window.requestAnimationFrame(() => {
                annotateChannelHeaders();
            });

            if (!domCheckDone) {
                if (settleTimer !== undefined) window.clearTimeout(settleTimer);
                settleTimer = window.setTimeout(checkDomCoverage, 1000);
            }
        };

        schedulePass();

        const observer = new MutationObserver(schedulePass);
        observer.observe(container, { childList: true, subtree: true });

        return () => {
            observer.disconnect();
            if (rafId !== undefined) window.cancelAnimationFrame(rafId);
            if (settleTimer !== undefined) window.clearTimeout(settleTimer);
        };
    }, [
        activeViewMode,
        autoGridCategoryMap,
        autoGridConfig.enabled,
        autoGridConfig.min_channels,
        autoGridConfig.min_coverage_ratio,
        categoryId,
        channelMetaById,
        channelMetaByNumber,
        guideReady,
        presetViewMode,
        suppliedChannels
    ]);

    const filteredGridChannels = useMemo(() => {
        const list = suppliedChannels ?? [];
        const q = gridFilter.trim().toLowerCase();
        if (!q) return list;

        return list.filter((ch: any) => {
            const progName = airingByChannelId.get(String(ch?.Id ?? ''))?.name || ch?.CurrentProgram?.Name || '';
            return String(ch.Name ?? '').toLowerCase().includes(q)
                || String(ch.ChannelNumber ?? ch.Number ?? '').toLowerCase().includes(q)
                || progName.toLowerCase().includes(q);
        });
    }, [ airingByChannelId, gridFilter, suppliedChannels ]);

    if (categoriesQuery.isPending) return <Loading />;

    if (categoriesQuery.isError && !rawCategoryId) {
        return (
            <LiveTvCategoryBrowser
                heading='Browse Guide'
                subheading='Choose a category to see only those channels in the EPG.'
                categories={categories}
                allChannels={{
                    id: ALL_CHANNELS_ID,
                    name: globalize.translate('AllChannels'),
                    channelCount: totalChannels
                }}
                onSelectAllChannels={() => selectCategory(ALL_CHANNELS_ID)}
                onSelectCategory={selectCategory}
                storageKey={GUIDE_STORAGE_KEY}
                loadError={categoriesQuery.isError}
            />
        );
    }

    const activeCategoryLabel = getLiveTvCategoryLabel(
        selectedCategory?.name ?? globalize.translate('AllChannels')
    );

    const hoveredId = hoveredChannel?.Id ? String(hoveredChannel.Id) : '';
    const hoveredMeta = hoveredId ? channelMetaById.get(hoveredId) : undefined;
    const hoveredProg = hoveredId ? airingByChannelId.get(hoveredId) : undefined;
    const useLazyImages = (filteredGridChannels.length) > 40;

    return (
        <Box
            className='liveTvBroadcastCommand bcWorkspace'
            data-bc-scheme={resolvedScheme}
        >
            <BroadcastCommandRail
                categories={categories}
                allChannels={{
                    id: ALL_CHANNELS_ID,
                    name: globalize.translate('AllChannels'),
                    channelCount: totalChannels
                }}
                selectedCategoryId={categoryId}
                onSelectAllChannels={() => selectCategory(ALL_CHANNELS_ID)}
                onSelectCategory={selectCategory}
                storageKey={GUIDE_STORAGE_KEY}
                collapsed={railCollapsed}
                onToggleCollapse={() => setRailCollapsed(v => !v)}
            />

            <Box className='bcMain'>
                {tickerConfig.enabled && showTicker && (
                    <div className='bcLiveTicker'>
                        <span className='bcLiveBadge'>
                            <span className='bcLivePulse' aria-hidden />
                            LIVE NOW
                        </span>

                        <div className='bcTickerScope' role='group' aria-label='Live Now channel source'>
                            <ButtonBase
                                type='button'
                                className={`bcTickerScopeBtn${tickerScope === 'pinned' ? ' is-active' : ''}`}
                                onClick={() => setTickerScope('pinned')}
                            >
                                Pinned
                            </ButtonBase>
                            <ButtonBase
                                type='button'
                                className={`bcTickerScopeBtn${tickerScope === 'category' ? ' is-active' : ''}`}
                                onClick={() => setTickerScope('category')}
                            >
                                This Cat
                            </ButtonBase>
                        </div>

                        <div className='bcTickerTrack'>
                            {liveTickerItems.length > 0 ? liveTickerItems.map(item => (
                                <ButtonBase
                                    key={item.id}
                                    type='button'
                                    className='bcTickerPill'
                                    onClick={() => playChannelNow(item.channelId)}
                                    title={`${item.channelNumber ? item.channelNumber + ' · ' : ''}${item.channelName}: ${item.programName}`}
                                >
                                    {item.channelNumber && (
                                        <span className='bcTickerNum'>{item.channelNumber}</span>
                                    )}
                                    <span className='bcTickerChan'>{item.channelName}</span>
                                    <span className='bcTickerProg'>{item.programName}</span>
                                </ButtonBase>
                            )) : (
                                <span className='bcTickerEmpty'>
                                    {!programsLoaded
                                        ? 'Loading live broadcasts...'
                                        : tickerScope === 'category'
                                            ? 'No active EPG programmes in this category.'
                                            : 'No matching live broadcasts right now.'}
                                </span>
                            )}
                        </div>

                        <div className='bcTickerRight'>
                            <ButtonBase
                                type='button'
                                className='bcTickerToggle'
                                onClick={() => setShowTicker(false)}
                            >
                                Hide
                            </ButtonBase>
                        </div>
                    </div>
                )}

                <div className='bcGuideHeader'>
                    <div className='bcGuideHeaderLeft'>
                        <h1 className='bcGuideTitle'>{activeCategoryLabel}</h1>
                        <span className='bcGuideMetaPill'>
                            {(selectedCategory?.channelCount ?? totalChannels).toLocaleString()} ch
                        </span>
                        {tickerConfig.enabled && !showTicker && (
                            <ButtonBase
                                type='button'
                                className='bcTickerToggle'
                                onClick={() => setShowTicker(true)}
                            >
                                Show Live Now
                            </ButtonBase>
                        )}
                    </div>

                    <div className='bcGuideHeaderRight'>
                        {activeViewMode === 'grid' && (
                            <input
                                type='search'
                                className='bcGridFilterInput'
                                placeholder='Filter channels or clubs...'
                                value={gridFilter}
                                onChange={e => setGridFilter(e.target.value)}
                            />
                        )}

                        <div className='bcViewSwitch' role='group' aria-label='Guide theme mode'>
                            {([ 'auto', 'dark', 'light' ] as BcThemeMode[]).map(mode => (
                                <ButtonBase
                                    key={mode}
                                    type='button'
                                    className={`bcViewBtn bcThemeBtn${themeMode === mode ? ' is-active' : ''}`}
                                    onClick={() => handleSetThemeMode(mode)}
                                    title={mode === 'auto'
                                        ? `Following Jellyfin theme (${parentScheme})`
                                        : `Lock Live TV to ${mode} theme`}
                                >
                                    {mode === 'auto' ? 'Auto' : mode === 'dark' ? 'Dark' : 'Light'}
                                </ButtonBase>
                            ))}
                        </div>

                        {categoryId !== ALL_CHANNELS_ID && (
                            <div className='bcViewSwitch' role='group' aria-label='Guide view mode'>
                                <ButtonBase
                                    type='button'
                                    className={`bcViewBtn${activeViewMode === 'epg' ? ' is-active' : ''}`}
                                    onClick={() => setViewModeOverride('epg')}
                                >
                                    EPG
                                </ButtonBase>
                                <ButtonBase
                                    type='button'
                                    className={`bcViewBtn${activeViewMode === 'grid' ? ' is-active' : ''}`}
                                    onClick={() => setViewModeOverride('grid')}
                                    title={isAutoGrid && viewModeOverride === null
                                        ? 'Auto-switched to Grid because EPG coverage is low'
                                        : 'Open Club / Event Grid'}
                                >
                                    Club Grid
                                    {isAutoGrid && viewModeOverride === null && (
                                        <span className='bcAutoBadge'>AUTO</span>
                                    )}
                                </ButtonBase>
                            </div>
                        )}
                    </div>
                </div>

                {categoryId !== ALL_CHANNELS_ID && channelsQuery.isPending && (
                    <div className='bcInlineLoading'>
                        <span className='bcLoadingBar' aria-hidden />
                        <span>Loading channels for {activeCategoryLabel}...</span>
                    </div>
                )}

                {categoryId !== ALL_CHANNELS_ID && channelsQuery.isError && (
                    <Box sx={{ p: 2 }}>
                        <Alert severity='error'>This category could not be loaded for the Guide.</Alert>
                    </Box>
                )}

                {categoryId !== ALL_CHANNELS_ID && channelsQuery.isSuccess && !suppliedChannels?.length && (
                    <Box sx={{ p: 2 }}>
                        <Alert severity='info'>This category currently contains no visible channels.</Alert>
                    </Box>
                )}

                {activeViewMode === 'grid' && categoryId !== ALL_CHANNELS_ID && guideReady && (
                    <>
                        <div className='bcClubGridScroll'>
                            <div className='bcClubGrid'>
                                {filteredGridChannels.map((ch: any) => {
                                    const logoUrl = getChannelLogoUrl(ch);
                                    const cid = ch?.Id ? String(ch.Id) : '';
                                    const meta = cid ? channelMetaById.get(cid) : undefined;
                                    const prog = cid ? airingByChannelId.get(cid) : undefined;
                                    const chNum = meta?.number || ch.ChannelNumber || ch.Number || '';
                                    const currentProg = prog?.name
                                        || ch.CurrentProgram?.Name
                                        || 'Matchday / Event Channel';

                                    return (
                                        <ButtonBase
                                            key={ch.Id}
                                            type='button'
                                            className='bcClubCard'
                                            onClick={() => playChannelNow(ch.Id)}
                                            onMouseEnter={() => setHoveredChannel(ch)}
                                            onFocus={() => setHoveredChannel(ch)}
                                        >
                                            <div className='bcClubCardTop'>
                                                <span className='bcClubNum'>{chNum || 'LIVE'}</span>
                                                <span className='bcClubTag'>DIRECT PLAY</span>
                                            </div>
                                            <div className='bcClubLogoWrap'>
                                                {logoUrl ? (
                                                    <img
                                                        className='bcClubLogo'
                                                        src={logoUrl}
                                                        alt={ch.Name}
                                                        loading={useLazyImages ? 'lazy' : 'eager'}
                                                        decoding='async'
                                                    />
                                                ) : (
                                                    <span className='bcClubNum'>TV</span>
                                                )}
                                            </div>
                                            <div className='bcClubName'>{ch.Name}</div>
                                            <div className='bcClubSub'>{currentProg}</div>
                                        </ButtonBase>
                                    );
                                })}
                            </div>
                        </div>

                        <div className='bcInspectorBar'>
                            <div className='bcInspectorInfo'>
                                <div className='bcInspectorTitle'>
                                    {hoveredChannel
                                        ? `${hoveredMeta?.number || hoveredChannel.ChannelNumber || hoveredChannel.Number || ''} · ${hoveredChannel.Name}`
                                        : activeCategoryLabel}
                                </div>
                                <div className='bcInspectorSub'>
                                    {hoveredProg?.overview
                                        || hoveredProg?.name
                                        || hoveredChannel?.CurrentProgram?.Overview
                                        || hoveredChannel?.CurrentProgram?.Name
                                        || 'Select any channel card to launch Direct Play immediately.'}
                                </div>
                            </div>
                            {hoveredChannel && (
                                <ButtonBase
                                    type='button'
                                    className='bcInspectorPlayBtn'
                                    onClick={() => playChannelNow(hoveredChannel.Id)}
                                >
                                    Watch Now
                                </ButtonBase>
                            )}
                        </div>
                    </>
                )}

                {activeViewMode === 'epg' && guideReady && (
                    <Box
                        ref={tvGuideContainerRef}
                        className='bcEpgHost'
                        data-guide-category={getLiveTvCategoryLabel(selectedCategory?.name ?? globalize.translate('AllChannels'))}
                    />
                )}
            </Box>
        </Box>
    );
};

export default GuideView;
