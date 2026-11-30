import {ItemType} from "./ItemType";
import {WatchCountDisplayMode} from "./WatchCountDisplayMode";
import {LogLevel} from "./LogLevel";
import {ListView} from "./ListView";

export type PluginSettings = {
    EnabledItemTypes: ItemType[],
    BlurDescription: boolean,
    BlurThumbnail: boolean,
    EpisodePageSize: number,
    ShowWatchedCount: boolean,
    WatchCountDisplayMode: WatchCountDisplayMode,
    SearchContainingCollections: boolean,
    DisplayMovieFolderSiblings: boolean,
    OnlyBlurUnwatched: boolean,
    ShowWatchProgress: boolean,
    ListView: ListView,
    MinimalListViewOnMobile: boolean,
    AutoClosePreview: boolean,
    ShowAlternateVersions: boolean,
    LogLevel: LogLevel,
    DisablePlayQueue: boolean,
}

export const DefaultPluginSettings: PluginSettings = {
    EnabledItemTypes: [ItemType.Series, ItemType.BoxSet, ItemType.Movie, ItemType.Video],
    BlurDescription: false,
    BlurThumbnail: false,
    EpisodePageSize: 10,
    ShowWatchedCount: true,
    WatchCountDisplayMode: WatchCountDisplayMode.HoursMinutes,
    SearchContainingCollections: true,
    DisplayMovieFolderSiblings: false,
    OnlyBlurUnwatched: false,
    ShowWatchProgress: true,
    ListView: ListView.Normal,
    MinimalListViewOnMobile: false,
    AutoClosePreview: true,
    ShowAlternateVersions: true,
    LogLevel: LogLevel.Information,
    DisablePlayQueue: false,
}