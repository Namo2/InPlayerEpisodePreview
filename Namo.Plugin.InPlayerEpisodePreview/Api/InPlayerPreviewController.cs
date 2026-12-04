using MediaBrowser.Controller.Configuration;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.Net.Http.Headers;
using Jellyfin.Data.Enums;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Net;
using MediaBrowser.Controller.Playlists;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Querying;
using MediaBrowser.Model.Session;
using Namo.Plugin.InPlayerEpisodePreview.Api.DTOs;
using Namo.Plugin.InPlayerEpisodePreview.Configuration;
using Namo.Plugin.InPlayerEpisodePreview.Helpers;
using Namo.Plugin.InPlayerEpisodePreview.JellyfinVersionSpecific;
using Namo.Plugin.InPlayerEpisodePreview.Services;

namespace Namo.Plugin.InPlayerEpisodePreview.Api;

/// <summary>
/// Controller for accessing show data.
/// </summary>
[ApiController]
[Route("InPlayerPreview")]
[Authorize]
[RouteUserAccess]
public class InPlayerPreviewController : ControllerBase
{
    private readonly ILogger<InPlayerPreviewController> _logger;
    private readonly ILibraryManager _libraryManager;
    private readonly IServerConfigurationManager _configurationManager;
    private readonly ISessionManager _sessionManager;
    private readonly IUserManager _userManager;
    private readonly IDtoService _dtoService;
    private readonly IAuthorizationContext _authorizationContext;
    private readonly IMediaSourceManager _mediaSourceManager;
    private readonly IUserDataManager _userDataManager;
    private readonly FolderPreviewService _folderPreviewService;
    private readonly PlayQueueService _playQueueService;

    private readonly PluginConfiguration _config;

    /// <summary>
    /// Tracks which collection/playlist a play action originated from, keyed by "{userId}:{deviceId}".
    /// </summary>
    private static readonly ConcurrentDictionary<string, Guid> SourceCollectionByDevice = new();

    /// <summary>
    ///  limit database query to only necessary fields
    /// </summary>
    private static readonly DtoOptions PreviewDtoOptions = new(false)
    {
        Fields = [ItemFields.Overview, ItemFields.MediaSourceCount],
        ImageTypes = [ImageType.Primary],
        ImageTypeLimit = 1
    };

    private const int UnknownWatchedCount = -1;

    /// <summary>
    /// Preview type for pre-roll intros. No BaseItemKind. Frontend never enables it.
    /// </summary>
    private const string IntroPreviewType = "Intro";

    private const string PlayQueueGroupName = "Play Queue";

    /// <summary>
    /// Plugin setting override until this feature is ready for all versions
    /// </summary>
    private const bool DisablePlayQueue = true;

    /// <summary>
    /// jellyfin-web loads at most 300 items by id (getItemsForPlayback).
    /// </summary>
    private const int MaxPlayRequestItems = 300;

    /// <summary>
    /// Initializes a new instance of the <see cref="InPlayerPreviewController"/> class.
    /// </summary>
    public InPlayerPreviewController(
        ILibraryManager libraryManager,
        ILogger<InPlayerPreviewController> logger,
        IServerConfigurationManager configurationManager,
        ISessionManager sessionManager,
        IUserManager userManager,
        IDtoService dtoService,
        IAuthorizationContext authorizationContext,
        IMediaSourceManager mediaSourceManager,
        IUserDataManager userDataManager,
        FolderPreviewService folderPreviewService,
        PlayQueueService playQueueService)
    {
        _libraryManager = libraryManager;
        _logger = logger;
        _configurationManager = configurationManager;
        _sessionManager = sessionManager;
        _userManager = userManager;
        _dtoService = dtoService;
        _authorizationContext = authorizationContext;
        _mediaSourceManager = mediaSourceManager;
        _userDataManager = userDataManager;
        _folderPreviewService = folderPreviewService;
        _playQueueService = playQueueService;

        _config = InPlayerEpisodePreviewPlugin.Instance!.Configuration;
    }

    /// <summary>
    /// Get embedded javascript file for client-side code.
    /// </summary>
    /// <response code="200">Javascript file successfully returned.</response>
    /// <response code="404">File not found.</response>
    /// <returns>The "inPlayerPreview.js" embedded file.</returns>
    [HttpGet("ClientScript")]
    [AllowAnonymous]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    [Produces("application/javascript")]
    public ActionResult GetClientScript([FromQuery] string? v)
    {
        var scriptStream = ClientScript.Open();
        if (scriptStream == null)
        {
            _logger.LogError("Embedded client script not found at resource path {0}", ClientScript.ResourcePath);
            return NotFound();
        }

        // Hashed URL content never changes. Other URLs must revalidate via ETag.
        Response.Headers.CacheControl = v == ClientScript.Hash
            ? "public, max-age=31536000, immutable"
            : "no-cache";

        return File(scriptStream, "application/javascript", null, new EntityTagHeaderValue($"\"{ClientScript.Hash}\""));
    }

    /// <summary>
    /// This controller starts playback of a new item.
    /// Could be replaced by /Sessions/{sessionId}/Playing, if frontend loads session itself
    /// </summary>
    /// <param name="id"></param>
    /// <param name="ticks"></param>
    /// <param name="mediaSourceId">Alternate version to play. Server default version if empty.</param>
    /// <param name="groupId">Group the item was started from. Starting from the play queue group keeps the queue.</param>
    /// <returns></returns>
    [HttpGet("Items/{id}/Play/{ticks}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult> StartMedia([FromRoute] Guid id, [FromRoute] long ticks = 0, [FromQuery] string? mediaSourceId = null, [FromQuery] Guid? groupId = null,
        [FromQuery] int? index = null)
    {
        SessionInfo? session = await ResolveCurrentSessionAsync();
        if (session is null)
        {
            _logger.LogInformation("Couldn't find a valid session for this user");
            return NotFound("Couldn't find a valid session for this user");
        }

        BaseItem? item = _libraryManager.GetItemById(id);
        if (item is null)
        {
            const string message = "Couldn't find item to play";
            _logger.LogInformation(message);
            return NotFound(message);
        }

        Guid[] itemIds = [item.Id];
        int? startIndex = null;
        if (groupId is { } queueGroupId && _playQueueService.GetSnapshot(queueGroupId, session.UserId) is { } playQueue)
        {
            // Client queues additional parts itself
            List<Guid> queueIds = [..playQueue.Entries.Where(e => e.Owner is null).Select(e => e.Item.Id)];
            // Item can be queued twice. Index of the started entry picks the copy.
            var itemIndex = index is { } entryIndex && entryIndex >= 0 && entryIndex < playQueue.Entries.Count
                            && playQueue.Entries[entryIndex] is { Owner: null } entry && entry.Item.Id == item.Id
                ? playQueue.Entries.Take(entryIndex).Count(e => e.Owner is null)
                : queueIds.IndexOf(item.Id);
            if (itemIndex >= 0)
            {
                var (rangeStart, rangeCount) = GetUniqueRange(queueIds, itemIndex);
                List<Guid> rangeIds = queueIds.GetRange(rangeStart, rangeCount);
                var indexInRange = itemIndex - rangeStart;
                var skip = Math.Max(0, Math.Min(indexInRange, rangeIds.Count - MaxPlayRequestItems));
                itemIds = [..rangeIds.Skip(skip).Take(MaxPlayRequestItems)];
                startIndex = indexInRange - skip;
            }
        }

        await _sessionManager.SendPlayCommand(session.Id, session.Id,
            new PlayRequest
            {
                ItemIds = itemIds,
                StartIndex = startIndex,
                StartPositionTicks = ticks,
                PlayCommand = PlayCommand.PlayNow,
                MediaSourceId = string.IsNullOrEmpty(mediaSourceId) ? null : mediaSourceId,
            }, CancellationToken.None);

        return NoContent();
    }

    /// <summary>
    /// Range of <paramref name="ids"/> around <paramref name="index"/> without a repeated id. Following entries come first.
    /// jellyfin-web loads the ids of a PlayNow by /Items?Ids=, an id listed twice gets lost (sortItemsIfNeeded, all releases).
    /// </summary>
    private static (int Start, int Count) GetUniqueRange(List<Guid> ids, int index)
    {
        HashSet<Guid> rangeIds = [ids[index]];
        var end = index + 1;
        while (end < ids.Count && rangeIds.Add(ids[end]))
            end++;

        var start = index;
        while (start > 0 && rangeIds.Add(ids[start - 1]))
            start--;

        return (start, end - start);
    }

    /// <summary>
    /// Returns the id of the item of  the current session.
    /// This is experimental and will maybe be used in future releases
    /// </summary>
    [HttpGet("NowPlayingItem")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult> GetNowPlayingItem()
    {
        BaseItem? nowPlayingItem = (await ResolveCurrentSessionAsync())?.FullNowPlayingItem;
        if (nowPlayingItem is null)
            return NotFound("No item currently playing for this session");

        return Ok(nowPlayingItem.Id);
    }

    /// <summary>
    /// Resolves the session for the current request by using the AuthorizationToken from the request
    /// </summary>
    private async Task<SessionInfo?> ResolveCurrentSessionAsync()
    {
        AuthorizationInfo authorizationInfo = await _authorizationContext.GetAuthorizationInfo(HttpContext);
        if (string.IsNullOrEmpty(authorizationInfo.Token))
        {
            _logger.LogWarning("Couldn't resolve an auth token for the current request");
            return null;
        }

        var remoteEndpoint = HttpContext.Connection.RemoteIpAddress?.ToString() ?? string.Empty;
        return await _sessionManager.GetSessionByAuthenticationToken(authorizationInfo.Token, authorizationInfo.DeviceId, remoteEndpoint);
    }

    /// <summary>
    /// Returns the item if <paramref name="user"/> may see it. Same check as Jellyfin's /Items/{id}.
    /// </summary>
    private BaseItem? GetVisibleItem(Guid itemId, User? user) => _libraryManager.GetItemById<BaseItem>(itemId, user);

    /// <summary>
    /// Returns the collection/playlist recorded as source for this user and device
    /// </summary>
    private Folder? GetSourceCollection(User user, string deviceId)
        => SourceCollectionByDevice.TryGetValue($"{user.Id}:{deviceId}", out var sourceId)
            && GetVisibleItem(sourceId, user) is Folder source and (Playlist or BoxSet)
                ? source
                : null;

    /// <summary>
    /// This controller returns the description of the given item.
    /// </summary>
    /// <param name="id"></param>
    /// <returns></returns>
    [Obsolete("Unused since GroupItems now includes each item's description directly (see PreviewDtoOptions). Kept only until the next major release.")]
    [HttpGet("Items/{id}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult> GetMediaDescription([FromRoute] Guid id)
    {
        var caller = await _authorizationContext.GetAuthorizationInfo(HttpContext);
        BaseItem? item = GetVisibleItem(id, caller.User);
        if (item is not null)
            return new OkObjectResult(new ItemDescriptionDto(item.Overview));

        // Error case
        const string message = "Couldn't find item to play";
        _logger.LogInformation(message);
        return NotFound(message);
    }

    /// <summary>
    /// This controller returns some values from the server configuration which are needed in the frontend.
    /// </summary>
    /// <returns></returns>
    [HttpGet("ServerSettings")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public ActionResult GetMediaDescription()
    {
        var serverSettings = new ServerSettingsDto(
            _configurationManager.Configuration.MinResumePct,
            _configurationManager.Configuration.MaxResumePct,
            _configurationManager.Configuration.MinResumeDurationSeconds
        );
        return new OkObjectResult(serverSettings);
    }

    /// <summary>
    /// Returns just the item's type (Episode/BoxSet/Playlist/Folder/etc.)
    /// </summary>
    [HttpGet("Users/{userId}/{deviceId}/Items/{itemId}/PreviewItemType")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public ActionResult GetItemPreviewType([FromRoute] Guid userId, [FromRoute] string deviceId, [FromRoute] Guid itemId)
    {
        var user = _userManager.GetUserById(userId);
        if (user is null)
        {
            _logger.LogInformation("GetItemPreviewType: user {0} not found", userId);
            return NotFound();
        }

        var item = GetVisibleItem(itemId, user);
        if (item is null)
        {
            _logger.LogInformation("GetItemPreviewType: item {0} not found", itemId);
            return NotFound();
        }
        
        var typeItem = GetPartOwner(item) ?? item;
        if (typeItem.IsPreRollIntro())
            return Ok(IntroPreviewType);

        // If this item was navigated into from a Playlist/BoxSet details page,
        // GetItemPreviewData reports it as Playlist/BoxSet rather than e.g. Movie
        if (GetSourceCollection(user, deviceId) is { } source)
        {
            // A part is no member. Its stacked video is.
            if (source.LinkedChildren.Any(c => c.ItemId == typeItem.Id))
                return Ok(source is Playlist ? BaseItemKind.Playlist : BaseItemKind.BoxSet);

            SourceCollectionByDevice.TryRemove($"{userId}:{deviceId}", out _);
        }

        if (typeItem is Episode)
            return Ok(BaseItemKind.Episode);

        if (typeItem.GetBaseItemKind() == BaseItemKind.Video && typeItem.GetParent() is Folder)
            return Ok(BaseItemKind.Folder);

        return Ok(typeItem.GetBaseItemKind());
    }

    /// <summary>
    /// Returns the stacked video that <paramref name="item"/> is an additional part of, or null
    /// </summary>
    private static Video? GetPartOwner(BaseItem item)
        => item is Video && item.GetOwner() is Video owner && owner.GetAdditionalPartIds().Contains(item.Id) ? owner : null;

    /// <summary>
    /// Returns preview data for the given item
    /// </summary>
    /// <param name="includePlayQueue">Whether a play queue in another order replaces the default groups.</param>
    [HttpGet("Users/{userId}/{deviceId}/Items/{itemId}/PreviewData")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult> GetItemPreviewData([FromRoute] Guid userId, [FromRoute] string deviceId, [FromRoute] Guid itemId,
        [FromQuery] bool includePlayQueue = false)
    {
        var user = _userManager.GetUserById(userId);
        if (user is null)
        {
            _logger.LogInformation("GetItemPreviewData: user {0} not found", userId);
            return NotFound();
        }

        var item = GetVisibleItem(itemId, user);
        if (item is null)
        {
            _logger.LogInformation("GetItemPreviewData: item {0} not found", itemId);
            return NotFound();
        }

        var (preview, getPlayOrder) = GetDefaultPreviewData(user, deviceId, item);
        if (!includePlayQueue)
            return Ok(preview);

        // Queue in another order (e.g. from "Shuffle" or "Play All") replaces the default groups
        var session = await ResolveCurrentSessionAsync();
        if (session is null || _playQueueService.GetQueue(session, item, user) is not { } queue
            || PlayQueueService.FollowsOrder(queue, getPlayOrder()))
            return Ok(preview);

        var snapshot = _playQueueService.Remember(session, user, _config.DisplayAdditionalVideoParts ? queue : [..queue.Where(e => e.Owner is null)]);
        List<BaseItem> queueItems = [..snapshot.Entries.Select(e => e.Item)];
        var queueStats = _folderPreviewService.GetWatchStats(queueItems, user);
        var queueGroup = new PreviewGroup(snapshot.GroupId, PlayQueueGroupName, 0, queueStats.PlayedItemCount, queueStats.TotalItemCount, queueStats.PlayedRuntimeTicks, queueStats.TotalRuntimeTicks);
        // Item can be queued twice. Session's PlaylistItemId tells the playing copy.
        var activeQueueIndex = snapshot.Entries.FindIndex(e => e.PlaylistItemId == session.PlaylistItemId);
        if (activeQueueIndex < 0)
            activeQueueIndex = Math.Max(0, queueItems.FindIndex(i => i.Id == item.Id));
        return Ok(new ItemPreviewDataResult(BaseItemKind.Playlist, PlayQueueGroupName, [queueGroup], snapshot.GroupId, activeQueueIndex));
    }

    /// <summary>
    /// Returns the preview data without the play queue, and the order a client plays these groups in.
    /// Order is built on call. Only needed if the session has a play queue.
    /// </summary>
    private (ItemPreviewDataResult Preview, Func<IEnumerable<Guid>> GetPlayOrder) GetDefaultPreviewData(User user, string deviceId, BaseItem item)
    {
        // A part gets the groups of its stacked video
        var member = GetPartOwner(item) ?? item;

        if (GetSourceCollection(user, deviceId) is { } source)
        {
            var children = _folderPreviewService.GetCachedFolderChildren(source, user);
            if (children.Any(c => c.Id == member.Id))
            {
                var entries = _folderPreviewService.ExpandAdditionalParts(children, user);
                var stats = _folderPreviewService.GetWatchStats(entries.Select(e => e.Item), user);
                var sourceGroup = new PreviewGroup(source.Id, source.Name, 0, stats.PlayedItemCount, stats.TotalItemCount, stats.PlayedRuntimeTicks, stats.TotalRuntimeTicks);
                var sourceType = source is Playlist ? BaseItemKind.Playlist : BaseItemKind.BoxSet;
                var (sourceIndex, sourceStandIn) = FindPlaying(entries, item, member);
                return (new ItemPreviewDataResult(sourceType, source.Name, [sourceGroup], source.Id, sourceIndex, sourceStandIn), () => children.Select(c => c.Id));
            }

            SourceCollectionByDevice.TryRemove($"{user.Id}:{deviceId}", out _);
        }

        if (member is Episode episode)
        {
            var seasonId = episode.SeasonId != Guid.Empty ? episode.SeasonId : episode.ParentId;

            var seasons = _libraryManager.QueryItems(new InternalItemsQuery(user)
            {
                ParentId = episode.SeriesId,
                IncludeItemTypes = [BaseItemKind.Season]
            }).Items;

            List<PreviewGroup> groups = [
                .. seasons
                    .Where(s => _config.DisplayMissingEpisodes || !s.IsVirtualItem || s.Id == seasonId)
                    .Select(s => !_config.ShowWatchedCount
                        ? new PreviewGroup(s.Id, s.Name, s.IndexNumber ?? 0, 0, 0)
                        : new PreviewGroup(s.Id, s.Name, s.IndexNumber ?? 0, UnknownWatchedCount, UnknownWatchedCount, UnknownWatchedCount, UnknownWatchedCount)
                    )
            ];

            // Season children come in aired order. Specials sit within seasons, so no sort by IndexNumber.
            List<Episode> episodesInSeason = _libraryManager.GetItemById(seasonId) is Folder seasonFolder
                ? [.._folderPreviewService.GetCachedFolderChildren(seasonFolder, user).OfType<Episode>()]
                : [];
            var (activeItemIndex, episodeStandIn) = FindPlaying(_folderPreviewService.ExpandAdditionalParts(episodesInSeason, user), item, member);

            // Clients queue episodes in series order. Specials can be placed within seasons.
            return (new ItemPreviewDataResult(BaseItemKind.Episode, null, groups, seasonId, activeItemIndex, episodeStandIn),
                () => _libraryManager.GetItemById(episode.SeriesId) is Series series
                    ? series.GetEpisodes(user, new DtoOptions(false), false).Select(e => e.Id)
                    : episodesInSeason.Select(e => e.Id));
        }

        var itemDto = _dtoService.GetBaseItemDtos([member], PreviewDtoOptions, user)[0];

        if (itemDto.Type == BaseItemKind.Video && member.GetParent() is Folder parentFolder)
        {
            var groups = _folderPreviewService.GetFolderGroups(parentFolder, user);

            var videosInFolder = _folderPreviewService.ExpandAdditionalParts(
                _folderPreviewService.GetCachedFolderChildren(parentFolder, user).OfType<Video>().OrderBy(v => v.SortName), user);

            var (folderIndex, folderStandIn) = FindPlaying(videosInFolder, item, member);
            return (new ItemPreviewDataResult(BaseItemKind.Folder, null, groups, parentFolder.Id, folderIndex, folderStandIn),
                () => videosInFolder.Select(v => v.Item.Id));
        }

        if (_config.DisplayMovieFolderSiblings && member is Movie
            && member.GetParent() is Folder movieFolder
            && movieFolder is not (AggregateFolder or CollectionFolder or UserRootFolder)
            && !movieFolder.IsTopParent)
        {
            var videosInFolder = _folderPreviewService.GetCachedFolderChildren(movieFolder, user).OfType<Video>().OrderBy(v => v.SortName).ToList();
            if (videosInFolder.Count > 1)
            {
                var expandedVideos = _folderPreviewService.ExpandAdditionalParts(videosInFolder, user);
                var folderStats = _folderPreviewService.GetWatchStats(expandedVideos.Select(v => v.Item), user);
                var folderGroup = new PreviewGroup(movieFolder.Id, movieFolder.Name, 0, folderStats.PlayedItemCount, folderStats.TotalItemCount, folderStats.PlayedRuntimeTicks, folderStats.TotalRuntimeTicks);
                var (siblingIndex, siblingStandIn) = FindPlaying(expandedVideos, item, member);
                return (new ItemPreviewDataResult(BaseItemKind.Movie, null, [folderGroup], movieFolder.Id, siblingIndex, siblingStandIn),
                    () => expandedVideos.Select(v => v.Item.Id));
            }
        }

        var ownEntries = _folderPreviewService.ExpandAdditionalParts([member], user);
        var itemStats = _folderPreviewService.GetWatchStats(ownEntries.Select(e => e.Item), user);
        var itemGroup = new PreviewGroup(member.Id, null, 0, itemStats.PlayedItemCount, itemStats.TotalItemCount, itemStats.PlayedRuntimeTicks, itemStats.TotalRuntimeTicks);
        var (ownIndex, ownStandIn) = FindPlaying(ownEntries, item, member);
        return (new ItemPreviewDataResult(itemDto.Type, null, [itemGroup], member.Id, ownIndex, ownStandIn), () => [member.Id]);
    }

    /// <summary>
    /// Position of the playing <paramref name="item"/> in a group's entries. An unlisted part gets the position of its stacked video,
    /// which stands in for it. Not listed at all: the first position, no stand-in.
    /// </summary>
    private static (int Index, Guid? StandInItemId) FindPlaying(List<(BaseItem Item, Video? Owner)> entries, BaseItem item, BaseItem member)
    {
        var index = entries.FindIndex(e => e.Item.Id == item.Id);
        if (index >= 0 || member.Id == item.Id)
            return (Math.Max(0, index), null);

        var memberIndex = entries.FindIndex(e => e.Item.Id == member.Id);
        return memberIndex >= 0 ? (memberIndex, member.Id) : (0, null);
    }

    /// <summary>
    /// DTOs of a group's entries. A part needs its stacked video as owner, e.g. for its image.
    /// </summary>
    private List<PreviewItemDto> GetEntryDtos(IReadOnlyCollection<(BaseItem Item, Video? Owner)> entries, User user)
    {
        List<BaseItem> plainItems = [..entries.Where(e => e.Owner is null).Select(e => e.Item)];
        var plainDtos = plainItems.Count > 0 ? _dtoService.GetBaseItemDtos(plainItems, PreviewDtoOptions, user) : [];

        List<PreviewItemDto> dtos = [];
        var plainIndex = 0;
        foreach (var (entryItem, owner) in entries)
        {
            var dto = owner is null ? plainDtos[plainIndex++] : _dtoService.GetBaseItemDto(entryItem, PreviewDtoOptions, user, owner);
            dtos.Add(dto.ToPreviewItemDto());
        }

        return dtos;
    }

    /// <summary>
    /// Returns a page of items for a given group id
    /// </summary>
    [HttpGet("Users/{userId}/Groups/{groupId}/Items")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public ActionResult GetGroupItems([FromRoute] Guid userId, [FromRoute] Guid groupId,
        [FromQuery] int startIndex = 0, [FromQuery] int limit = 10)
    {
        var user = _userManager.GetUserById(userId);
        if (user is null)
        {
            _logger.LogInformation("GetGroupItems: user {0} not found", userId);
            return NotFound();
        }

        if (_playQueueService.GetSnapshot(groupId, userId) is { } playQueue)
        {
            var queueDtos = playQueue.Entries.Skip(startIndex).Take(limit)
                .Select(e => _dtoService.GetBaseItemDto(e.Item, PreviewDtoOptions, user, e.Owner));
            return Ok(new GroupItemsResult([..queueDtos.Select(d => d.ToPreviewItemDto())], playQueue.Entries.Count));
        }

        var groupItem = GetVisibleItem(groupId, user);
        if (groupItem is null)
        {
            _logger.LogInformation("GetGroupItems: group {0} not found", groupId);
            return NotFound();
        }

        var entries = _folderPreviewService.ExpandAdditionalParts(GetGroupChildren(groupItem, user), user);
        List<(BaseItem Item, Video? Owner)> page = [..entries.Skip(startIndex).Take(limit)];
        return Ok(new GroupItemsResult([..GetEntryDtos(page, user)], entries.Count));
    }

    /// <summary>
    /// Items a group lists, without additional parts: a season's episodes, a playlist's or collection's children,
    /// a folder's videos, or else the item itself (a movie's own group).
    /// </summary>
    private List<BaseItem> GetGroupChildren(BaseItem groupItem, User user) => groupItem switch
    {
        Season season => [.._folderPreviewService.GetCachedFolderChildren(season, user).OfType<Episode>()],
        Playlist or BoxSet => _folderPreviewService.GetCachedFolderChildren((Folder)groupItem, user),
        Folder folder => [.._folderPreviewService.GetCachedFolderChildren(folder, user).OfType<Video>().OrderBy(v => v.SortName)],
        _ => [groupItem]
    };

    /// <summary>
    /// Returns the watched count for a single group
    /// </summary>
    [HttpGet("Users/{userId}/Groups/{groupId}/WatchedCount")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public ActionResult GetGroupWatchedCount([FromRoute] Guid userId, [FromRoute] Guid groupId)
    {
        var user = _userManager.GetUserById(userId);
        if (user is null)
        {
            _logger.LogInformation("GetGroupWatchedCount: user {0} not found", userId);
            return NotFound();
        }

        if (_playQueueService.GetSnapshot(groupId, userId) is { } playQueue)
        {
            var queueStats = _folderPreviewService.GetWatchStats(playQueue.Entries.Select(e => e.Item), user);
            return Ok(new WatchedCountResult(queueStats.PlayedItemCount, queueStats.TotalItemCount, queueStats.PlayedRuntimeTicks, queueStats.TotalRuntimeTicks));
        }

        var groupItem = GetVisibleItem(groupId, user);
        if (groupItem is null)
        {
            _logger.LogInformation("GetGroupWatchedCount: group {0} not found", groupId);
            return NotFound();
        }

        var stats = _folderPreviewService.GetListedWatchStats(GetGroupChildren(groupItem, user), user);
        return Ok(new WatchedCountResult(stats.PlayedItemCount, stats.TotalItemCount, stats.PlayedRuntimeTicks, stats.TotalRuntimeTicks));
    }

    /// <summary>
    /// Returns a group for every Collection/Playlist that contains the given item.
    /// </summary>
    [HttpGet("Users/{userId}/Items/{itemId}/ContainingCollections")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public ActionResult GetContainingCollections([FromRoute] Guid userId, [FromRoute] Guid itemId)
    {
        var user = _userManager.GetUserById(userId);
        if (user is null)
        {
            _logger.LogInformation("GetContainingCollections: user {0} not found", userId);
            return NotFound();
        }

        var item = GetVisibleItem(itemId, user);
        if (item is null)
        {
            _logger.LogInformation("GetContainingCollections: item {0} not found", itemId);
            return NotFound();
        }

        // A part is no member. Its stacked video is.
        return Ok(_folderPreviewService.GetContainingCollectionGroups(GetPartOwner(item) ?? item, user));
    }

    /// <summary>
    /// Returns all alternate versions of the given item, and which one the current session is playing.
    /// </summary>
    [HttpGet("Users/{userId}/Items/{itemId}/Versions")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult> GetItemVersions([FromRoute] Guid userId, [FromRoute] Guid itemId)
    {
        var user = _userManager.GetUserById(userId);
        if (user is null)
        {
            _logger.LogInformation("GetItemVersions: user {0} not found", userId);
            return NotFound();
        }

        var item = GetVisibleItem(itemId, user);
        if (item is null)
        {
            _logger.LogInformation("GetItemVersions: item {0} not found", itemId);
            return NotFound();
        }

        // Only videos have alternate versions. GetStaticMediaSources throws for items without media sources.
        if (item is not Video)
            return Ok(new ItemVersionsResult([], null, VersionProgressHelper.HasUserDataPerVersion));

        List<ItemVersionDto> versions = [];
        foreach (var source in _mediaSourceManager.GetStaticMediaSources(item, false, user))
        {
            if (!Guid.TryParse(source.Id, out var versionId))
                continue;

            var versionItem = versionId == item.Id ? item : _libraryManager.GetItemById(versionId) ?? item;
            var progressItem = VersionProgressHelper.GetProgressItem(item, versionItem);
            var userData = _userDataManager.GetUserDataDto(progressItem, user);

            var versionDto = _dtoService.GetBaseItemDto(versionItem, PreviewDtoOptions, user).ToPreviewItemDto();
            versions.Add(new ItemVersionDto(
                versionId.ToString("N"),
                source.Name,
                versionDto with
                {
                    RunTimeTicks = versionDto.RunTimeTicks ?? source.RunTimeTicks,
                    UserData = new PreviewItemUserDataDto(
                        userData?.PlayedPercentage,
                        userData?.PlaybackPositionTicks ?? 0,
                        userData?.IsFavorite ?? false,
                        userData?.Played ?? false)
                }));
        }

        // Displayed (primary) item = NowPlayingItem
        // Played version = MediaSourceId.
        string? activeVersionId = null;
        var session = await ResolveCurrentSessionAsync();
        if (session?.FullNowPlayingItem?.Id == item.Id && Guid.TryParse(session.PlayState?.MediaSourceId, out var playingVersionId))
            activeVersionId = playingVersionId.ToString("N");

        return Ok(new ItemVersionsResult(versions, activeVersionId, VersionProgressHelper.HasUserDataPerVersion));
    }

    /// <summary>
    /// Records which collection/playlist a play action originated from for a user/device.
    /// </summary>
    [HttpGet("Users/{userId}/{deviceId}/SourceCollection/{collectionId}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public ActionResult SetSourceCollection([FromRoute] Guid userId, [FromRoute] string deviceId, [FromRoute] Guid collectionId)
    {
        // Frontend sends the id of any details page. Only a Playlist/BoxSet counts, anything else clears.
        var key = $"{userId}:{deviceId}";
        if (collectionId != Guid.Empty && _userManager.GetUserById(userId) is { } user && GetVisibleItem(collectionId, user) is Playlist or BoxSet)
            SourceCollectionByDevice[key] = collectionId;
        else
            SourceCollectionByDevice.TryRemove(key, out _);

        return NoContent();
    }

    /// <summary>
    /// Returns the collection/playlist id previously recorded for a user/device, if any.
    /// </summary>
    [HttpGet("Users/{userId}/{deviceId}/SourceCollection")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public ActionResult GetSourceCollection([FromRoute] Guid userId, [FromRoute] string deviceId)
    {
        if (SourceCollectionByDevice.TryGetValue($"{userId}:{deviceId}", out var collectionId))
            return Ok(collectionId);

        return NotFound();
    }

    /// <summary>
    /// This controller returns the plugin configuration which is needed in the frontend.
    /// Jellyfin's own /Plugins endpoints require elevation, so reading the configuration through
    /// them fails with 403 for every non-admin user, leaving them on the frontend defaults.
    /// </summary>
    /// <returns></returns>
    [HttpGet("PluginSettings")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public ActionResult GetPluginSettings()
    {
        var settings = JsonSerializer.SerializeToNode(_config)!.AsObject();
        settings[nameof(DisablePlayQueue)] = DisablePlayQueue;
        return new OkObjectResult(settings);
    }
}