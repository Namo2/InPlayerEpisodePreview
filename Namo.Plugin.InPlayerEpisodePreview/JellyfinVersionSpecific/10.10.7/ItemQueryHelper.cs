using MediaBrowser.Controller.Entities;

namespace Namo.Plugin.InPlayerEpisodePreview.JellyfinVersionSpecific;

public static class ItemQueryHelper
{
    /// <summary>
    /// Query for items by id, additional parts included. The server doesn't drop items with an owner here.
    /// </summary>
    public static InternalItemsQuery ByIdsWithOwnedItems(Guid[] ids) => new() { ItemIds = ids };
}
