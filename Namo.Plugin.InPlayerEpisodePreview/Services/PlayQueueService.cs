using System.Collections.Concurrent;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Namo.Plugin.InPlayerEpisodePreview.Helpers;
using Namo.Plugin.InPlayerEpisodePreview.JellyfinVersionSpecific;

namespace Namo.Plugin.InPlayerEpisodePreview.Services;

/// <summary>
/// One play queue entry. Owner is set for an additional part of the preceding video.
/// PlaylistItemId is the client's id of this entry, it tells copies of an item apart.
/// </summary>
public record PlayQueueEntry(BaseItem Item, BaseItem? Owner, string? PlaylistItemId = null);

/// <summary>
/// Play queue of a session at the time it was listed.
/// </summary>
public record PlayQueueSnapshot(Guid GroupId, Guid UserId, List<PlayQueueEntry> Entries);

/// <summary>
/// Reads a session's play queue (e.g. built by "Shuffle" or "Play All") and keeps it as a preview group.
/// Group pages and playback use the kept snapshot. The live queue can change between requests.
/// </summary>
public class PlayQueueService(ILibraryManager libraryManager)
{
    private readonly ConcurrentDictionary<string, PlayQueueSnapshot> _snapshotsBySessionId = new();

    /// <summary>
    /// Returns the play queue of <paramref name="session"/>. Null if <paramref name="playingItem"/> isn't its current entry.
    /// </summary>
    public List<PlayQueueEntry>? GetQueue(SessionInfo session, BaseItem playingItem, User user)
    {
        var queue = session.NowPlayingQueue;
        if (queue is not { Count: > 1 } || string.IsNullOrEmpty(session.PlaylistItemId)
            || !queue.Any(q => q.Id == playingItem.Id && q.PlaylistItemId == session.PlaylistItemId))
            return null;

        var itemsById = libraryManager
            .GetItemList(ItemQueryHelper.ByIdsWithOwnedItems([..queue.Select(q => q.Id).Distinct()]))
            .ToDictionary(i => i.Id);

        List<PlayQueueEntry> entries = [];
        BaseItem? partOwner = null;
        foreach (var queueItem in queue)
        {
            if (!itemsById.TryGetValue(queueItem.Id, out var item))
                continue;

            // jellyfin-web queues additional parts right after their video
            if (partOwner is not null && item.OwnerId == partOwner.Id)
            {
                entries.Add(new PlayQueueEntry(item, partOwner, queueItem.PlaylistItemId));
                continue;
            }
            
            if (item.IsPreRollIntro() || !item.IsVisibleStandalone(user))
                continue;

            entries.Add(new PlayQueueEntry(item, null, queueItem.PlaylistItemId));
            partOwner = item;
        }

        return entries;
    }

    /// <summary>
    /// Whether <paramref name="queue"/> plays a subset of <paramref name="order"/>, in that order.
    /// Additional parts are skipped.
    /// </summary>
    public static bool FollowsOrder(List<PlayQueueEntry> queue, IEnumerable<Guid> order)
    {
        using var orderEnumerator = order.GetEnumerator();
        foreach (var entry in queue.Where(e => e.Owner is null))
        {
            do
            {
                if (!orderEnumerator.MoveNext())
                    return false;
            } while (orderEnumerator.Current != entry.Item.Id);
        }

        return true;
    }

    /// <summary>
    /// Keeps <paramref name="entries"/> as the play queue group of <paramref name="session"/>.
    /// Same entries keep their group id.
    /// </summary>
    public PlayQueueSnapshot Remember(SessionInfo session, User user, List<PlayQueueEntry> entries)
    {
        var groupId = _snapshotsBySessionId.TryGetValue(session.Id, out var previous)
            && previous.UserId == user.Id
            && previous.Entries.Select(e => e.Item.Id).SequenceEqual(entries.Select(e => e.Item.Id))
                ? previous.GroupId
                : Guid.NewGuid();

        var snapshot = new PlayQueueSnapshot(groupId, user.Id, entries);
        _snapshotsBySessionId[session.Id] = snapshot;
        return snapshot;
    }

    /// <summary>
    /// Returns the kept play queue with the given group id.
    /// </summary>
    public PlayQueueSnapshot? GetSnapshot(Guid groupId, Guid userId)
        => _snapshotsBySessionId.Values.FirstOrDefault(s => s.GroupId == groupId && s.UserId == userId);
}
