import type { SvgIconComponent } from '@mui/icons-material';
import Apps from '@mui/icons-material/Apps';
import Article from '@mui/icons-material/Article';
import ChevronLeft from '@mui/icons-material/ChevronLeft';
import ChevronRight from '@mui/icons-material/ChevronRight';
import ChildCare from '@mui/icons-material/ChildCare';
import ExpandMore from '@mui/icons-material/ExpandMore';
import LiveTv from '@mui/icons-material/LiveTv';
import MoreHoriz from '@mui/icons-material/MoreHoriz';
import Movie from '@mui/icons-material/Movie';
import MusicNote from '@mui/icons-material/MusicNote';
import ScoreboardIcon from '@mui/icons-material/Scoreboard';
import Search from '@mui/icons-material/Search';
import SportsIcon from '@mui/icons-material/Sports';
import SportsFootballIcon from '@mui/icons-material/SportsFootball';
import SportsMmaIcon from '@mui/icons-material/SportsMma';
import SportsMotorsportsIcon from '@mui/icons-material/SportsMotorsports';
import SportsScoreIcon from '@mui/icons-material/SportsScore';
import SportsSoccer from '@mui/icons-material/SportsSoccer';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Collapse from '@mui/material/Collapse';
import Typography from '@mui/material/Typography';
import React, { type FC, useCallback, useMemo, useState } from 'react';

import globalize from 'lib/globalize';
import liveTvCategoryGroupConfig, { type LiveTvDefaultViewMode } from '../utils/liveTvCategoryGroups.generated';
import { getLiveTvCategoryLabel } from '../utils/liveTvCategoryLabel';

import './liveTvCategoryBrowser.scss';

export interface LiveTvBrowserCategory {
    id: string;
    name: string;
    channelCount: number | null;
}

export interface LiveTvCategoryBrowserProps {
    heading: string;
    subheading: string;
    categories: LiveTvBrowserCategory[];
    allChannels: LiveTvBrowserCategory;
    onSelectAllChannels: () => void;
    onSelectCategory: (categoryId: string) => void;
    storageKey: string;
    loadError?: boolean;
}

export interface BroadcastCommandRailProps {
    categories: LiveTvBrowserCategory[];
    allChannels: LiveTvBrowserCategory;
    selectedCategoryId: string;
    onSelectAllChannels: () => void;
    onSelectCategory: (categoryId: string) => void;
    storageKey: string;
    collapsed: boolean;
    onToggleCollapse: () => void;
}

interface ResolvedGroup {
    name: string;
    icon: string;
    defaultView: LiveTvDefaultViewMode;
    categories: LiveTvBrowserCategory[];
    channelCount: number;
}

const normalise = (value: string) => value.trim().toLocaleLowerCase();

export const getDefaultViewForCategory = (categoryName?: string | null): LiveTvDefaultViewMode => {
    if (!categoryName) return 'epg';
    const rawTarget = normalise(categoryName);
    const labelTarget = normalise(getLiveTvCategoryLabel(categoryName));

    const gridOverrides = liveTvCategoryGroupConfig.settings.grid_categories ?? [];
    if (gridOverrides.some(entry => {
        const candidate = normalise(entry);
        return candidate === rawTarget || candidate === labelTarget;
    })) {
        return 'grid';
    }

    for (const group of liveTvCategoryGroupConfig.groups) {
        if (group.categories.some(name => normalise(name) === rawTarget)) {
            return group.defaultView ?? 'epg';
        }
    }

    return 'epg';
};

export const getCategoryIcon = (category: LiveTvBrowserCategory): SvgIconComponent => {
    const name = category.name.toUpperCase();

    if (/F1|MOTOGP|RACING/.test(name)) return SportsMotorsportsIcon;
    if (/PREMIER|FOOTBALL|EPL|FIFA|SOCCER/.test(name)) return SportsSoccer;
    if (/NFL|NBA|NHL/.test(name)) return SportsFootballIcon;
    if (/MMA|UFC|BOXING|PPV|BOX OFFICE/.test(name)) return SportsMmaIcon;
    if (/KIDS|CHILD|FAMILY|FAMIL|ENFANT|COCUK|FEMIJET/.test(name)) return ChildCare;
    if (/CINEMA|MOVIE|FILM|SINEMA/.test(name)) return Movie;
    if (/MUSIC|MUZIK|MUZIKE|RADIO|RADIOFONO/.test(name)) return MusicNote;
    if (/NEWS|INFORMATION|HABER|LAJME/.test(name)) return Article;

    return LiveTv;
};

export const getGroupIcon = (icon: string): SvgIconComponent => {
    switch (icon.toLowerCase()) {
        case 'score':
            return SportsScoreIcon;
        case 'soccer':
            return SportsSoccer;
        case 'soccer2':
            return ScoreboardIcon;
        case 'sports':
            return SportsIcon;
        case 'entertainment':
            return Movie;
        case 'general':
            return LiveTv;
        case 'other':
            return MoreHoriz;
        default:
            return Apps;
    }
};

const loadOpenGroups = (storageKey: string): string[] => {
    const defaults = liveTvCategoryGroupConfig.settings.default_open;

    if (!liveTvCategoryGroupConfig.settings.remember_open_state) {
        return defaults;
    }

    try {
        const raw = window.localStorage.getItem(storageKey);
        if (!raw) return defaults;

        const parsed = JSON.parse(raw);
        return Array.isArray(parsed)
            ? parsed.filter((value): value is string => typeof value === 'string')
            : defaults;
    } catch {
        return defaults;
    }
};

const resolveCategoryGroups = (categories: LiveTvBrowserCategory[]): ResolvedGroup[] => {
    const categoryByName = new Map(
        categories.map(category => [ normalise(category.name), category ])
    );
    const mappedNames = new Set<string>();

    const groups: ResolvedGroup[] = liveTvCategoryGroupConfig.groups.map(group => {
        const groupCategories = group.categories
            .map(name => {
                mappedNames.add(normalise(name));
                return categoryByName.get(normalise(name));
            })
            .filter((category): category is LiveTvBrowserCategory => !!category);

        return {
            name: group.name,
            icon: group.icon,
            defaultView: group.defaultView ?? 'epg',
            categories: groupCategories,
            channelCount: groupCategories.reduce(
                (total, category) => total + (category.channelCount ?? 0),
                0
            )
        };
    });

    if (liveTvCategoryGroupConfig.settings.show_uncategorised) {
        const uncategorised = categories.filter(
            category => !mappedNames.has(normalise(category.name))
        );

        if (uncategorised.length > 0) {
            groups.push({
                name: 'Uncategorised',
                icon: 'other',
                defaultView: 'epg',
                categories: uncategorised,
                channelCount: uncategorised.reduce(
                    (total, category) => total + (category.channelCount ?? 0),
                    0
                )
            });
        }
    }

    return groups;
};

/* -----------------------------------------------------------------
 * Persistent Left Rail for Broadcast Command (GuideView)
 * ----------------------------------------------------------------- */

export const BroadcastCommandRail: FC<BroadcastCommandRailProps> = ({
    categories,
    allChannels,
    selectedCategoryId,
    onSelectAllChannels,
    onSelectCategory,
    storageKey,
    collapsed,
    onToggleCollapse
}) => {
    const [ openGroups, setOpenGroups ] = useState<string[]>(() => loadOpenGroups(storageKey));
    const [ filterText, setFilterText ] = useState('');

    const resolvedGroups = useMemo(() => resolveCategoryGroups(categories), [ categories ]);
    const query = normalise(filterText);

    const visibleGroups = useMemo(() => {
        if (!query) return resolvedGroups;

        return resolvedGroups
            .map(group => ({
                ...group,
                categories: group.categories.filter(cat =>
                    normalise(getLiveTvCategoryLabel(cat.name)).includes(query)
                    || normalise(cat.name).includes(query)
                    || normalise(group.name).includes(query)
                )
            }))
            .filter(group => group.categories.length > 0);
    }, [ query, resolvedGroups ]);

    const toggleGroup = useCallback((groupName: string) => {
        setOpenGroups(current => {
            const isOpen = current.includes(groupName);
            const next = liveTvCategoryGroupConfig.settings.single_open
                ? (isOpen ? [] : [ groupName ])
                : (isOpen ? current.filter(name => name !== groupName) : [ ...current, groupName ]);

            if (liveTvCategoryGroupConfig.settings.remember_open_state) {
                try {
                    window.localStorage.setItem(storageKey, JSON.stringify(next));
                } catch {
                    // ignore storage errors
                }
            }
            return next;
        });
    }, [ storageKey ]);

    return (
        <aside className={`bcRail${collapsed ? ' is-collapsed' : ''}`} aria-label='Live TV Categories'>
            <div className='bcRailHeader'>
                {!collapsed && (
                    <div className='bcRailBrand'>
                        <span className='bcRailDot' aria-hidden />
                        <span className='bcRailTitle'>CATEGORIES</span>
                        <span className='bcRailCount'>{categories.length}</span>
                    </div>
                )}
                <ButtonBase
                    type='button'
                    className='bcRailCollapseBtn'
                    onClick={onToggleCollapse}
                    aria-label={collapsed ? 'Expand category rail' : 'Collapse category rail'}
                    title={collapsed ? 'Expand category rail' : 'Collapse category rail'}
                >
                    {collapsed ? <ChevronRight fontSize='small' /> : <ChevronLeft fontSize='small' />}
                </ButtonBase>
            </div>

            {!collapsed && (
                <div className='bcRailSearchWrap'>
                    <Search className='bcRailSearchIcon' aria-hidden />
                    <input
                        type='search'
                        className='bcRailSearchInput'
                        placeholder='Filter categories...'
                        value={filterText}
                        onChange={e => setFilterText(e.target.value)}
                        aria-label='Filter Live TV categories'
                    />
                </div>
            )}

            <div className='bcRailScroll'>
                <ButtonBase
                    type='button'
                    className={`bcRailItem bcRailItem-all${selectedCategoryId === allChannels.id ? ' is-active' : ''}`}
                    onClick={onSelectAllChannels}
                    title={allChannels.name}
                >
                    <span className='bcRailItemIcon'>
                        <Apps fontSize='small' aria-hidden />
                    </span>
                    {!collapsed && (
                        <>
                            <span className='bcRailItemLabel'>{allChannels.name}</span>
                            {allChannels.channelCount !== null && (
                                <span className='bcRailBadge'>{allChannels.channelCount}</span>
                            )}
                        </>
                    )}
                </ButtonBase>

                {visibleGroups.map(group => {
                    const isOpen = query ? true : openGroups.includes(group.name);
                    const GroupIcon = getGroupIcon(group.icon);
                    const hasActiveChild = group.categories.some(c => c.id === selectedCategoryId);

                    return (
                        <div className={`bcRailGroup${isOpen ? ' is-open' : ''}`} key={group.name}>
                            <ButtonBase
                                type='button'
                                className={`bcRailGroupHeader${hasActiveChild ? ' has-active' : ''}`}
                                aria-expanded={isOpen}
                                title={group.name}
                                onClick={() => {
                                    if (collapsed) {
                                        onToggleCollapse();
                                        if (!openGroups.includes(group.name)) {
                                            toggleGroup(group.name);
                                        }
                                    } else {
                                        toggleGroup(group.name);
                                    }
                                }}
                            >
                                <span className='bcRailGroupIcon'>
                                    <GroupIcon fontSize='small' aria-hidden />
                                </span>
                                {!collapsed && (
                                    <>
                                        <span className='bcRailGroupName'>{group.name}</span>
                                        <span className='bcRailGroupCount'>{group.channelCount}</span>
                                        <ExpandMore
                                            className={`bcRailChevron${isOpen ? ' is-open' : ''}`}
                                            fontSize='small'
                                            aria-hidden
                                        />
                                    </>
                                )}
                            </ButtonBase>

                            {!collapsed && (
                                <Collapse in={isOpen} timeout={180} unmountOnExit>
                                    <div className='bcRailChildren'>
                                        {group.categories.map(category => {
                                            const active = category.id === selectedCategoryId;
                                            const label = getLiveTvCategoryLabel(category.name);

                                            return (
                                                <ButtonBase
                                                    key={category.id}
                                                    type='button'
                                                    className={`bcRailChild${active ? ' is-active' : ''}`}
                                                    onClick={() => onSelectCategory(category.id)}
                                                >
                                                    <span className='bcRailChildLabel'>{label}</span>
                                                    {category.channelCount !== null && (
                                                        <span className='bcRailBadge'>{category.channelCount}</span>
                                                    )}
                                                </ButtonBase>
                                            );
                                        })}
                                    </div>
                                </Collapse>
                            )}
                        </div>
                    );
                })}
            </div>
        </aside>
    );
};

/* -----------------------------------------------------------------
 * Standalone Category Browser (Programmes tab + Fallback)
 * ----------------------------------------------------------------- */

interface CategoryTileProps {
    category: LiveTvBrowserCategory;
    onSelect: () => void;
    allChannels?: boolean;
}

const CategoryTile: FC<CategoryTileProps> = ({
    category,
    onSelect,
    allChannels = false
}) => {
    const Icon = allChannels ? Apps : getCategoryIcon(category);
    const label = allChannels ? category.name : getLiveTvCategoryLabel(category.name);

    const countText = category.channelCount === null
        ? globalize.translate('AllChannels')
        : `${category.channelCount.toLocaleString()} ${globalize.translate('Channels')}`;

    return (
        <ButtonBase
            type='button'
            className={`liveTvCategoryCard${allChannels ? ' liveTvCategoryCard-all' : ''}`}
            aria-label={`${label}, ${countText}`}
            onClick={onSelect}
        >
            <span className='liveTvCategoryCardIcon'>
                <Icon aria-hidden />
            </span>

            <span className='liveTvCategoryCardText'>
                <span className='liveTvCategoryCardTitle'>{label}</span>
                <span className='liveTvCategoryCardCount'>{countText}</span>
            </span>

            <ChevronRight className='liveTvCategoryCardArrow' aria-hidden />
        </ButtonBase>
    );
};

const LiveTvCategoryBrowser: FC<LiveTvCategoryBrowserProps> = ({
    heading,
    subheading,
    categories,
    allChannels,
    onSelectAllChannels,
    onSelectCategory,
    storageKey,
    loadError = false
}) => {
    const [ openGroups, setOpenGroups ] = useState<string[]>(
        () => loadOpenGroups(storageKey)
    );

    const resolvedGroups = useMemo(() => resolveCategoryGroups(categories), [ categories ]);

    const totalChannels = categories.reduce(
        (total, category) => total + (category.channelCount ?? 0),
        0
    );

    const toggleGroup = useCallback((groupName: string) => {
        setOpenGroups(current => {
            const isOpen = current.includes(groupName);
            const next = liveTvCategoryGroupConfig.settings.single_open
                ? (isOpen ? [] : [ groupName ])
                : (
                    isOpen
                        ? current.filter(name => name !== groupName)
                        : [ ...current, groupName ]
                );

            if (liveTvCategoryGroupConfig.settings.remember_open_state) {
                try {
                    window.localStorage.setItem(storageKey, JSON.stringify(next));
                } catch {
                    // localStorage may be unavailable in privacy-restricted clients.
                }
            }

            return next;
        });
    }, [ storageKey ]);

    return (
        <Box className='padded-bottom-page liveTvCategoryBrowser liveTvBroadcastCommand'>
            <Box className='liveTvCategoryHero'>
                <Box>
                    <Typography component='h1' variant='h4'>
                        {heading}
                    </Typography>
                    <Typography className='liveTvCategoryHeroSubtitle'>
                        {subheading}
                    </Typography>
                </Box>

                <Typography
                    component='span'
                    role='status'
                    aria-live='polite'
                    className='liveTvCategoryHeroCount'
                >
                    {categories.length.toLocaleString()} categories · {totalChannels.toLocaleString()} channels
                </Typography>
            </Box>

            {loadError && (
                <Alert severity='warning' className='liveTvCategoryAlert'>
                    Live TV categories could not be loaded. All Channels is still available.
                </Alert>
            )}

            {!loadError && categories.length === 0 && (
                <Alert severity='info' className='liveTvCategoryAlert'>
                    No Live TV categories are available.
                </Alert>
            )}

            <Box className='liveTvAllChannelsWrap'>
                <CategoryTile
                    category={allChannels}
                    allChannels
                    onSelect={onSelectAllChannels}
                />
            </Box>

            <Box className='liveTvCategoryGroupList'>
                {resolvedGroups.map(group => {
                    const isOpen = openGroups.includes(group.name);
                    const GroupIcon = getGroupIcon(group.icon);

                    return (
                        <Box
                            className={`liveTvCategoryGroup${isOpen ? ' is-open' : ''}`}
                            key={group.name}
                        >
                            <ButtonBase
                                type='button'
                                className='liveTvCategoryGroupHeader'
                                aria-expanded={isOpen}
                                onClick={() => toggleGroup(group.name)}
                            >
                                <span className='liveTvCategoryGroupIcon'>
                                    <GroupIcon aria-hidden />
                                </span>

                                <span className='liveTvCategoryGroupText'>
                                    <span className='liveTvCategoryGroupTitle'>
                                        {group.name}
                                    </span>
                                    <span className='liveTvCategoryGroupMeta'>
                                        {group.categories.length.toLocaleString()} categories
                                        {liveTvCategoryGroupConfig.settings.show_group_channel_counts
                                            ? ` · ${group.channelCount.toLocaleString()} channels`
                                            : ''}
                                    </span>
                                </span>

                                <ExpandMore
                                    className={`liveTvCategoryGroupChevron${isOpen ? ' is-open' : ''}`}
                                    aria-hidden
                                />
                            </ButtonBase>

                            <Collapse
                                in={isOpen}
                                timeout={220}
                                unmountOnExit
                            >
                                <Box className='liveTvCategoryChildren'>
                                    {group.categories.map(category => (
                                        <CategoryTile
                                            key={category.id}
                                            category={category}
                                            onSelect={() => onSelectCategory(category.id)}
                                        />
                                    ))}
                                </Box>
                            </Collapse>
                        </Box>
                    );
                })}
            </Box>
        </Box>
    );
};

export default LiveTvCategoryBrowser;