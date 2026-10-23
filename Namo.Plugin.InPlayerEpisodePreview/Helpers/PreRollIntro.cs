using MediaBrowser.Controller.Entities;

namespace Namo.Plugin.InPlayerEpisodePreview.Helpers;

public static class PreRollIntro
{
    /// <summary>
    /// Provider id the Local Intros plugin (and its forks) sets on its intro items.
    /// </summary>
    private const string ProviderId = "prerolls.video";

    // Intro plugins create their items outside any library, so these have no parent
    public static bool IsPreRollIntro(this BaseItem item)
        => item.ProviderIds.ContainsKey(ProviderId) || (item is Video && item.GetParent() is null);
}
