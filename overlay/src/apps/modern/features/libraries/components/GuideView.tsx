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
const CHANNEL_META_REFRESH_MS = 120000;

interface ChannelMeta {
    id: string;
    name: string;
    number: string;
    isFavorite: boolean;
    currentProgramId?: string;
    currentProgramName?: string;
    currentProgramOverview?: string;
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

    const [ railCollapsed, setRailCollapsed ] = useState(false);
    const [ showTicker, setShowTicker ] = useState(tickerConfig.enabled);
    const [ tickerScope, setTickerScope ] = useState<LiveTvTickerScope>(tickerConfig.default_scope);
    const [ viewModeOverride, setViewModeOverride ] = useState<LiveTvDefaultViewMode | null>(null);
    const [ autoGridCategoryMap, setAutoGridCategoryMap ] = useState<Record<string, boolean>>({});
    const [ gridFilter, setGridFilter ] = useState('');
    const [ hoveredChannel, setHoveredChannel ] = useState<any | null>(null);

    const [ channelMetaList, setChannelMetaList ] = useState<ChannelMeta[]>([]);
    const [ channelMetaLoaded, setChannelMetaLoaded ] = useState(false);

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

    // Single cached channel + CurrentProgram lookup (refreshes every 2m only while tab is visible).
    useEffect(() => {
        let cancelled = false;
        const apiClient = window.ApiClient as any;
        if (!apiClient?.getLiveTvChannels) return;

        const fetchMeta = async () => {
            try {
                const result = await apiClient.getLiveTvChannels({
                    UserId: apiClient.getCurrentUserId(),
                    Limit: 1000,
                    EnableUserData: true,
                    AddCurrentProgram: true,
                    EnableImageTypes: []
                });
                if (cancelled) return;

                const items: any[] = result?.Items ?? [];
                const mapped: ChannelMeta[] = items
                    .filter(ch => ch?.Id)
                    .map(ch => ({
                        id: String(ch.Id),
                        name: String(ch.Name || '').trim(),
                        number: String(ch.ChannelNumber ?? ch.Number ?? '').trim(),
                        isFavorite: Boolean(ch.UserData?.IsFavorite),
                        currentProgramId: ch.CurrentProgram?.Id ? String(ch.CurrentProgram.Id) : undefined,
                        currentProgramName: ch.CurrentProgram?.Name ? String(ch.CurrentProgram.Name).trim() : undefined,
                        currentProgramOverview: ch.CurrentProgram?.Overview ? String(ch.CurrentProgram.Overview).trim() : undefined
                    }));

                // Fallback: if server omitted CurrentProgram on channels, pull one compact airing-program batch.
                const hasAnyCurrent = mapped.some(m => Boolean(m.currentProgramName));
                if (!hasAnyCurrent && apiClient.getLiveTvPrograms) {
                    const byId = new Map<string, ChannelMeta>(mapped.map(m => [ m.id, m ]));
                    try {
                        const progRes = await apiClient.getLiveTvPrograms({
                            UserId: apiClient.getCurrentUserId(),
                            IsAiring: true,
                            HasAired: false,
                            Limit: 120
                        });
                        if (!cancelled) {
                            const progs: any[] = progRes?.Items ?? [];
                            for (const p of progs) {
                                const cid = p?.ChannelId ? String(p.ChannelId) : '';
                                const entry = cid ? byId.get(cid) : undefined;
                                if (entry && !entry.currentProgramName && p?.Name) {
                                    entry.currentProgramId = p.Id ? String(p.Id) : undefined;
                                    entry.currentProgramName = String(p.Name).trim();
                                    entry.currentProgramOverview = p.Overview ? String(p.Overview).trim() : undefined;
                                }
                            }
                        }
                    } catch {
                        // non-fatal fallback failure
                    }
                }

                if (!cancelled) {
                    setChannelMetaList(mapped);
                    setChannelMetaLoaded(true);
                }
            } catch {
                if (!cancelled) {
                    setChannelMetaLoaded(true);
                }
            }
        };

        void fetchMeta();

        const interval = window.setInterval(() => {
            if (!document.hidden) {
                void fetchMeta();
            }
        }, CHANNEL_META_REFRESH_MS);

        return () => {
            cancelled = true;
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

    const hasAnyCurrentProgramGlobal = useMemo(
        () => channelMetaList.some(m => Boolean(m.currentProgramName)),
        [ channelMetaList ]
    );

    // Preset view from category-groups.json (per-category grid_categories first, then group defaultView).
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

    // Fast path (zero extra requests): evaluate EPG coverage from cached CurrentProgram data before mounting EPG.
    useEffect(() => {
        if (
            !autoGridConfig.enabled
            || categoryId === ALL_CHANNELS_ID
            || presetViewMode !== 'epg'
            || !guideReady
            || !suppliedChannels
            || suppliedChannels.length < autoGridConfig.min_channels
            || !channelMetaLoaded
            || !hasAnyCurrentProgramGlobal
            || autoGridCategoryMap[categoryId] !== undefined
        ) {
            return;
        }

        let populated = 0;
        for (const ch of suppliedChannels) {
            const meta = ch?.Id ? channelMetaById.get(String(ch.Id)) : undefined;
            if (meta?.currentProgramName || ch?.CurrentProgram?.Name) {
                populated += 1;
            }
        }

        const ratio = populated / suppliedChannels.length;
        const shouldUseGrid = ratio < autoGridConfig.min_coverage_ratio;

        setAutoGridCategoryMap(prev => (
            prev[categoryId] === shouldUseGrid
                ? prev
                : { ...prev, [categoryId]: shouldUseGrid }
        ));
    }, [
        autoGridCategoryMap,
        autoGridConfig.enabled,
        autoGridConfig.min_channels,
        autoGridConfig.min_coverage_ratio,
        categoryId,
        channelMetaById,
        channelMetaLoaded,
        guideReady,
        hasAnyCurrentProgramGlobal,
        presetViewMode,
        suppliedChannels
    ]);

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
                const title = ch.currentProgramName || '';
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
                    id: ch.currentProgramId || `${ch.id}-${title}`,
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
                    isFavorite: Boolean(ch?.UserData?.IsFavorite),
                    currentProgramId: ch?.CurrentProgram?.Id ? String(ch.CurrentProgram.Id) : undefined,
                    currentProgramName: ch?.CurrentProgram?.Name ? String(ch.CurrentProgram.Name).trim() : undefined,
                    currentProgramOverview: ch?.CurrentProgram?.Overview ? String(ch.CurrentProgram.Overview).trim() : undefined
                };
            });
            candidates = buildFromList(catMetas, false);
        } else {
            candidates = buildFromList(channelMetaList, true);
            // If no pinned/favourite channel is currently airing, fall back to live events across all channels.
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
        };
    }, [ activeViewMode, categoryId, guideReady, returnToCategories, suppliedChannels ]);

    // Inject faded channel name between channel number and logo + fallback DOM sparse-EPG check.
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
            || (channelMetaLoaded && hasAnyCurrentProgramGlobal)
            || autoGridCategoryMap[categoryId] !== undefined;

        const checkDomCoverage = () => {
            if (domCheckDone) return;
            const rows = container.querySelectorAll('.channelPrograms');
            if (rows.length < autoGridConfig.min_channels) return;

            // Wait while Jellyfin spinner is actively visible inside the guide.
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
        channelMetaLoaded,
        guideReady,
        hasAnyCurrentProgramGlobal,
        presetViewMode,
        suppliedChannels
    ]);

    const filteredGridChannels = useMemo(() => {
        const list = suppliedChannels ?? [];
        const q = gridFilter.trim().toLowerCase();
        if (!q) return list;

        return list.filter((ch: any) => {
            const meta = ch?.Id ? channelMetaById.get(String(ch.Id)) : undefined;
            const currentName = meta?.currentProgramName || ch?.CurrentProgram?.Name || '';
            return String(ch.Name ?? '').toLowerCase().includes(q)
                || String(ch.ChannelNumber ?? ch.Number ?? '').toLowerCase().includes(q)
                || currentName.toLowerCase().includes(q);
        });
    }, [ channelMetaById, gridFilter, suppliedChannels ]);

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

    const hoveredMeta = hoveredChannel?.Id ? channelMetaById.get(String(hoveredChannel.Id)) : undefined;

    return (
        <Box className='liveTvBroadcastCommand bcWorkspace'>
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
                                    {tickerScope === 'category'
                                        ? 'No active EPG programmes in this category.'
                                        : 'Loading live broadcasts...'}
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

                {categoryId !== ALL_CHANNELS_ID && channelsQuery.isPending && <Loading />}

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
                                    const meta = ch?.Id ? channelMetaById.get(String(ch.Id)) : undefined;
                                    const chNum = meta?.number || ch.ChannelNumber || ch.Number || '';
                                    const currentProg = meta?.currentProgramName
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
                                                        loading='lazy'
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
                                    {hoveredMeta?.currentProgramOverview
                                        || hoveredMeta?.currentProgramName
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