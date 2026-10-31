using MediaBrowser.Controller.Entities;

namespace Namo.Plugin.InPlayerEpisodePreview.JellyfinVersionSpecific;

public static class ItemQueryHelper
{
    /// <summary>
    /// Query for items by id, additional parts included. Without IncludeOwnedItems the server drops items with an owner.
    /// </summary>
    public static InternalItemsQuery ByIdsWithOwnedItems(Guid[] ids) => new() { ItemIds = ids, IncludeOwnedItems = true };
}
