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
import type { LiveTvDefaultViewMode } from '../utils/liveTvCategoryGroups.generated';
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

interface LiveTickerItem {
    id: string;
    channelId: string;
    channelName: string;
    programName: string;
}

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

    const [ railCollapsed, setRailCollapsed ] = useState(false);
    const [ showTicker, setShowTicker ] = useState(true);
    const [ liveTickerItems, setLiveTickerItems ] = useState<LiveTickerItem[]>([]);
    const [ viewModeOverride, setViewModeOverride ] = useState<LiveTvDefaultViewMode | null>(null);
    const [ gridFilter, setGridFilter ] = useState('');
    const [ hoveredChannel, setHoveredChannel ] = useState<any | null>(null);

    // Default to Sky/TNT Sports (or first category) so the unified Broadcast Command workspace opens immediately.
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

    const defaultViewMode = useMemo<LiveTvDefaultViewMode>(() => {
        if (categoryId === ALL_CHANNELS_ID) return 'epg';
        return getDefaultViewForCategory(selectedCategory?.name);
    }, [ categoryId, selectedCategory?.name ]);

    const activeViewMode: LiveTvDefaultViewMode = viewModeOverride ?? defaultViewMode;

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

    // Fetch active "Live Now" programmes for the top header ticker.
    useEffect(() => {
        let cancelled = false;
        const apiClient = window.ApiClient as any;
        if (!apiClient?.getLiveTvPrograms) return;

        apiClient.getLiveTvPrograms({
            UserId: apiClient.getCurrentUserId(),
            IsAiring: true,
            HasAired: false,
            Limit: 30,
            EnableImageTypes: [ 'Primary' ]
        }).then((result: any) => {
            if (cancelled) return;
            const items: any[] = result?.Items ?? [];
            const livePriority = (name: string) => (/\blive\b|\bv\b|\bvs\b|@/i.test(name) ? 0 : 1);

            const sorted = [ ...items ]
                .filter(item => item?.ChannelId && item?.Name)
                .sort((a, b) => livePriority(a.Name) - livePriority(b.Name))
                .slice(0, 12)
                .map(item => ({
                    id: item.Id,
                    channelId: item.ChannelId,
                    channelName: item.ChannelName || 'Live TV',
                    programName: item.Name
                }));

            setLiveTickerItems(sorted);
        }).catch(() => {
            // Non-fatal: ticker stays hidden if endpoint fails.
        });

        return () => {
            cancelled = true;
        };
    }, []);

    const suppliedChannels = categoryId === ALL_CHANNELS_ID
        ? undefined
        : channelsQuery.data?.Items;

    const guideReady = categoryId === ALL_CHANNELS_ID
        || (channelsQuery.isSuccess && (suppliedChannels?.length ?? 0) > 0);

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

    const filteredGridChannels = useMemo(() => {
        const list = suppliedChannels ?? [];
        const q = gridFilter.trim().toLowerCase();
        if (!q) return list;

        return list.filter((ch: any) =>
            String(ch.Name ?? '').toLowerCase().includes(q)
            || String(ch.ChannelNumber ?? ch.Number ?? '').toLowerCase().includes(q)
            || String(ch.CurrentProgram?.Name ?? '').toLowerCase().includes(q)
        );
    }, [ gridFilter, suppliedChannels ]);

    if (categoriesQuery.isPending) return <Loading />;

    // Fallback to standalone LiveTvCategoryBrowser only if categories failed to load completely.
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
                {showTicker && liveTickerItems.length > 0 && (
                    <div className='bcLiveTicker'>
                        <span className='bcLiveBadge'>
                            <span className='bcLivePulse' aria-hidden />
                            LIVE NOW
                        </span>
                        <div className='bcTickerTrack'>
                            {liveTickerItems.map(item => (
                                <ButtonBase
                                    key={item.id}
                                    type='button'
                                    className='bcTickerPill'
                                    onClick={() => playChannelNow(item.channelId)}
                                    title={`${item.channelName}: ${item.programName}`}
                                >
                                    <span className='bcTickerChan'>{item.channelName}</span>
                                    <span className='bcTickerProg'>{item.programName}</span>
                                </ButtonBase>
                            ))}
                        </div>
                        <ButtonBase
                            type='button'
                            className='bcTickerToggle'
                            onClick={() => setShowTicker(false)}
                        >
                            Hide
                        </ButtonBase>
                    </div>
                )}

                <div className='bcGuideHeader'>
                    <div className='bcGuideHeaderLeft'>
                        <h1 className='bcGuideTitle'>{activeCategoryLabel}</h1>
                        <span className='bcGuideMetaPill'>
                            {(selectedCategory?.channelCount ?? totalChannels).toLocaleString()} ch
                        </span>
                        {!showTicker && liveTickerItems.length > 0 && (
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
                                >
                                    Club Grid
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
                                    const chNum = ch.ChannelNumber ?? ch.Number ?? '';
                                    const currentProg = ch.CurrentProgram?.Name || 'Matchday / Event Channel';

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
                                        ? `${hoveredChannel.ChannelNumber ?? hoveredChannel.Number ?? ''} · ${hoveredChannel.Name}`
                                        : activeCategoryLabel}
                                </div>
                                <div className='bcInspectorSub'>
                                    {hoveredChannel?.CurrentProgram?.Overview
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
