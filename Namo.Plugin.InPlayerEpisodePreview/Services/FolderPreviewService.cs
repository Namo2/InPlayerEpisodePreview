using System.Collections.Concurrent;
using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Playlists;
using MediaBrowser.Model.Entities;
using Namo.Plugin.InPlayerEpisodePreview.Api.DTOs;
using Namo.Plugin.InPlayerEpisodePreview.Configuration;

namespace Namo.Plugin.InPlayerEpisodePreview.Services;

/// <summary>
/// Caches folder children and builds PreviewGroups/played-counts for the folder-based grouping path (Playlists, BoxSets and plain video folders).
/// </summary>
public class FolderPreviewService
{
    private static PluginConfiguration Config => InPlayerEpisodePreviewPlugin.Instance!.Configuration;

    private readonly ILibraryManager _libraryManager;
    private readonly IUserDataManager _userDataManager;

    private readonly ConcurrentDictionary<(Guid FolderId, Guid UserId), (DateTime CachedAt, List<BaseItem> Children)> _folderChildrenCache = new();

    private readonly ConcurrentDictionary<Guid, (DateTime CachedAt, List<Folder> Collections)> _collectionsCache = new();

    private static readonly TimeSpan FolderChildrenCacheTtl = TimeSpan.FromMinutes(5);

    public FolderPreviewService(ILibraryManager libraryManager, IUserDataManager userDataManager)
    {
        _libraryManager = libraryManager;
        _userDataManager = userDataManager;
        _userDataManager.UserDataSaved += OnUserDataSaved;
        _libraryManager.ItemAdded += OnLibraryItemChanged;
        _libraryManager.ItemUpdated += OnLibraryItemChanged;
        _libraryManager.ItemRemoved += OnLibraryItemChanged;
    }

    /// <summary>
    /// Drops the cached lists the changed item can be in, so that new, edited and deleted items show up
    /// </summary>
    private void OnLibraryItemChanged(object? sender, ItemChangeEventArgs e)
    {
        if (e.Item is BoxSet or Playlist)
        {
            _collectionsCache.Clear();
            foreach (var key in _folderChildrenCache.Keys)
            {
                if (key.FolderId == e.Item.Id)
                    _folderChildrenCache.TryRemove(key, out _);
            }

            return;
        }

        // A season lists episodes of other seasons too, e.g. specials. A video can be in any collection or playlist.
        if (e.Item is Video or Folder)
            _folderChildrenCache.Clear();
    }

    /// <summary>
    /// Drops cached children lists that hold the saved item, so that included userdata won't be stale on Jellyfin v12 servers
    /// </summary>
    private void OnUserDataSaved(object? sender, UserDataSaveEventArgs e)
    {
        foreach (var (key, cached) in _folderChildrenCache)
        {
            if (key.UserId == e.UserId && cached.Children.Any(c => c.Id == e.Item.Id))
                _folderChildrenCache.TryRemove(key, out _);
        }
    }

    /// <summary>
    /// Counts how many of the given items are marked played for <paramref name="user"/>
    /// </summary>
    public WatchStats GetWatchStats(IEnumerable<BaseItem> items, User user)
    {
        if (!Config.ShowWatchedCount)
            return new WatchStats(0, 0, 0, 0);

        int totalCount = 0;
        int playedCount = 0;
        long totalTicks = 0;
        long playedTicks = 0;

        foreach (var item in items)
        {
            totalCount++;
            var userData = _userDataManager.GetUserData(user, item);
            bool played = userData?.Played ?? false;
            if (played)
                playedCount++;

            long itemTicks = item.RunTimeTicks ?? 0;
            totalTicks += itemTicks;
            playedTicks += played ? itemTicks : userData?.PlaybackPositionTicks ?? 0;
        }

        return new WatchStats(playedCount, totalCount, playedTicks, totalTicks);
    }

    /// <summary>
    /// Like <see cref="GetWatchStats"/>, but counts additional video parts as their own entries, matching the listed items
    /// </summary>
    public WatchStats GetListedWatchStats(IEnumerable<BaseItem> items, User user)
        => GetWatchStats(ExpandAdditionalParts(items, user).Select(e => e.Item), user);

    /// <summary>
    /// Returns the groups of a folder with videos: its subfolders, or else the folder and its siblings.
    /// A library root has no siblings. Above it are the user views of all libraries, with other ids.
    /// </summary>
    public List<PreviewGroup> GetFolderGroups(Folder folder, User user)
    {
        var ownChildren = GetCachedFolderChildren(folder, user);
        if (ownChildren.OfType<Folder>().Any())
            return BuildFolderGroups(ownChildren, folder.Id, user);

        if (!folder.IsTopParent && folder.GetParent() is Folder parent)
            return BuildFolderGroups(GetCachedFolderChildren(parent, user), parent.Id, user);

        // Physical library folder has the name of its path, not of the library.
        var name = _libraryManager.GetCollectionFolders(folder).FirstOrDefault()?.Name ?? folder.Name;
        var stats = GetListedWatchStats(ownChildren.OfType<Video>(), user);
        return [new PreviewGroup(folder.Id, name, 0, stats.PlayedItemCount, stats.TotalItemCount, stats.PlayedRuntimeTicks, stats.TotalRuntimeTicks)];
    }

    /// <summary>
    /// Goes through all children and creates a group for each folder.
    /// Folder with no videos will be skipped.
    /// Loose Videos will be sorted under a static group "Videos"
    /// </summary>
    private List<PreviewGroup> BuildFolderGroups(List<BaseItem> children, Guid looseVideosGroupId, User user)
    {
        List<PreviewGroup> groups = [];
        foreach (var subfolder in children.OfType<Folder>().OrderBy(f => f.SortName))
        {
            var videosInSubfolder = GetCachedFolderChildren(subfolder, user).OfType<Video>().ToList();
            if (videosInSubfolder.Count == 0)
                continue;

            var subfolderStats = GetListedWatchStats(videosInSubfolder, user);
            groups.Add(new PreviewGroup(subfolder.Id, subfolder.Name, groups.Count, subfolderStats.PlayedItemCount, subfolderStats.TotalItemCount, subfolderStats.PlayedRuntimeTicks, subfolderStats.TotalRuntimeTicks));
        }

        List<Video> looseVideos = [..children.OfType<Video>()];
        if (looseVideos.Count > 0)
        {
            var looseStats = GetListedWatchStats(looseVideos, user);
            groups.Add(new PreviewGroup(looseVideosGroupId, "Videos", groups.Count, looseStats.PlayedItemCount, looseStats.TotalItemCount, looseStats.PlayedRuntimeTicks, looseStats.TotalRuntimeTicks));
        }

        return groups;
    }

    /// <summary>
    /// Finds all Collections/Playlists that contain <paramref name="movie"/> and builds a PreviewGroup for each
    /// </summary>
    public List<PreviewGroup> GetContainingCollectionGroups(BaseItem movie, User user)
    {
        List<PreviewGroup> groups = [];
        foreach (var collection in GetCachedCollections(user))
        {
            var children = GetCachedFolderChildren(collection, user);
            if (children.All(c => c.Id != movie.Id))
                continue;

            var stats = GetListedWatchStats(children, user);
            groups.Add(new PreviewGroup(collection.Id, collection.Name, groups.Count, stats.PlayedItemCount, stats.TotalItemCount, stats.PlayedRuntimeTicks, stats.TotalRuntimeTicks));
        }

        return groups;
    }

    /// <summary>
    /// Get all BoxSets/Playlists visible to the user from cache or load them
    /// </summary>
    private List<Folder> GetCachedCollections(User user)
    {
        if (_collectionsCache.TryGetValue(user.Id, out var cached) && DateTime.UtcNow - cached.CachedAt < FolderChildrenCacheTtl)
            return cached.Collections;
        
        List<Folder> collections = [.._libraryManager.QueryItems(new InternalItemsQuery(user)
        {
            IncludeItemTypes = [BaseItemKind.BoxSet, BaseItemKind.Playlist],
            Recursive = true
        }).Items.OfType<Folder>().Where(c => c.IsVisibleStandalone(user))];

        _collectionsCache[user.Id] = (DateTime.UtcNow, collections);
        return collections;
    }

    /// <summary>
    /// If configured, expands each stacked video into itself plus its "additional parts" -
    /// sibling files (e.g. named "Part 1"/"Part 2") that Jellyfin's naming resolver merges into one
    /// library item instead of listing them as separate children - so each part can be listed and
    /// played as its own entry. A part's DTO needs its stack's primary video passed as "owner" to
    /// inherit fields (e.g. image) the part itself was never given its own metadata for.
    /// </summary>
    /// <remarks>
    /// Video.GetAdditionalParts() takes no arguments on 10.10.7/10.11.0, but gained an optional
    /// User parameter on 12.0 to filter out parts the user isn't allowed to see. Since that overload
    /// isn't available everywhere, access is checked here instead via BaseItem.IsVisible(User), which
    /// has the same public signature on all three targeted versions.
    /// </remarks>
    public List<(BaseItem Item, Video? Owner)> ExpandAdditionalParts(IEnumerable<BaseItem> items, User user)
    {
        // Parts cost a query per stacked video
        if (!Config.DisplayAdditionalVideoParts)
            return [..items.Select(item => (item, (Video?)null))];

        List<(BaseItem, Video?)> result = [];
        foreach (var item in items)
        {
            result.Add((item, null));
            if (item is Video { IsStacked: true } video)
                result.AddRange(video.GetAdditionalParts().Where(part => part.IsVisible(user)).Select(part => ((BaseItem)part, (Video?)video)));
        }

        return result;
    }

    /// <summary>
    /// Get a Playlist/BoxSet's children from cache or load it,
    /// </summary>
    public List<BaseItem> GetCachedFolderChildren(Folder folder, User user)
    {
        var key = (folder.Id, user.Id);
        if (_folderChildrenCache.TryGetValue(key, out var cached) && DateTime.UtcNow - cached.CachedAt < FolderChildrenCacheTtl)
            return cached.Children;
        
        List<BaseItem> children = [
            .. folder
                .GetChildren(user, true, new InternalItemsQuery(user))
                .Where(c => Config.DisplayMissingEpisodes || c.LocationType != LocationType.Virtual)
        ];
        if (folder is Playlist playlist)
            children = WithPlaylistCopies(playlist, children);

        children = WithCurrentInstances(children);
        _folderChildrenCache[key] = (DateTime.UtcNow, children);
        return children;
    }

    /// <summary>
    /// Lists the playlist's entries in playlist order, an item as often as the playlist holds it.
    /// Jellyfin v12 keeps duplicates in a playlist, GetChildren lists each item once.
    /// Same list as Jellyfin's /Playlists/{id}/Items. Only items in <paramref name="children"/> count, they passed the user's access check.
    /// </summary>
    private static List<BaseItem> WithPlaylistCopies(Playlist playlist, List<BaseItem> children)
    {
        var childrenById = children.DistinctBy(c => c.Id).ToDictionary(c => c.Id);
        return [
            .. playlist.GetManageableItems()
                .Select(entry => entry.Item2)
                .Where(item => item is not null && childrenById.ContainsKey(item.Id))
                .Select(item => childrenById[item.Id])
        ];
    }

    /// <summary>
    /// Replaces non-folder items with new instances from the database.
    /// Or else there can be stale data for Jellyfin v12 servers
    /// </summary>
    private List<BaseItem> WithCurrentInstances(List<BaseItem> items)
    {
        Guid[] ids = [..items.Where(i => !i.IsFolder).Select(i => i.Id).Distinct()];
        if (ids.Length == 0)
            return items;

        var currentById = _libraryManager
            .GetItemList(new InternalItemsQuery { ItemIds = ids })
            .ToDictionary(i => i.Id);
        return [..items.Select(i => currentById.GetValueOrDefault(i.Id, i))];
    }
}
