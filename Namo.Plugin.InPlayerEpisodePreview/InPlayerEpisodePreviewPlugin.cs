using System.Xml.Linq;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Controller.Configuration;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;
using Microsoft.Extensions.Logging;
using Namo.Plugin.InPlayerEpisodePreview.Configuration;

namespace Namo.Plugin.InPlayerEpisodePreview;

/// <summary>
/// InPlayerEpisodePreview plugin.
/// </summary>
public class InPlayerEpisodePreviewPlugin : BasePlugin<PluginConfiguration>, IHasWebPages
{
    /// <inheritdoc />
    public override string Name => "InPlayerEpisodePreview";

    /// <inheritdoc />
    public override Guid Id => Guid.Parse("73833d5f-0bcb-45dc-ab8b-7ce668f4345d");

    /// <inheritdoc />
    public override string Description => "Adds episode preview functionality to Jellyfin.";
    
    /// <summary>
    /// Gets the current plugin instance.
    /// </summary>
    public static InPlayerEpisodePreviewPlugin Instance { get; private set; } = null!;
    
    internal IServerConfigurationManager ServerConfigurationManager { get; set; }
    internal IApplicationPaths ViewableApplicationPaths { get; set; }
    internal ILogger<InPlayerEpisodePreviewPlugin> Logger { get; set; }

    /// <summary>
    /// Initializes a new instance of the <see cref="InPlayerEpisodePreviewPlugin"/> class.
    /// </summary>
    public InPlayerEpisodePreviewPlugin(
        IApplicationPaths applicationPaths,
        IXmlSerializer xmlSerializer,
        ILogger<InPlayerEpisodePreviewPlugin> logger,
        IServerConfigurationManager configurationManager)
        : base(applicationPaths, xmlSerializer)
    {
        Instance = this;
        
        ServerConfigurationManager = configurationManager;
        ViewableApplicationPaths = applicationPaths;
        Logger = logger;

        MigrateListView();
    }

    // Before 3.0.0: ExpandAllItems and ExpandedItemLayout. Existing installs keep their view, only new installs get the new default.
    // Jellyfin saves the whole configuration on the first load, so a file without ListView is from before 3.0.0.
    private void MigrateListView()
    {
        var path = ConfigurationFilePath;
        if (!File.Exists(path)) return;

        try
        {
            var root = XDocument.Load(path).Root;
            if (root is null || root.Element(nameof(PluginConfiguration.ListView)) is not null) return;

            // No ExpandAllItems: file from before 2.2.0, entries collapsed
            var expandAll = bool.TryParse(root.Element("ExpandAllItems")?.Value, out var expand) && expand;
            var stacked = int.TryParse(root.Element("ExpandedItemLayout")?.Value, out var layout) && layout == 0;
            Configuration.ListView = (int)(!expandAll ? ListView.Minimal : stacked ? ListView.Stacked : ListView.Normal);
            SaveConfiguration();
            Logger.LogInformation("Configuration from before 3.0.0: list view set to {ListView}", (ListView)Configuration.ListView);
        }
        catch (Exception ex)
        {
            Logger.LogWarning(ex, "Couldn't take over the list view from the configuration before 3.0.0");
        }
    }

    /// <inheritdoc />
    public IEnumerable<PluginPageInfo> GetPages()
    {
        yield return new PluginPageInfo
        {
            Name = "InPlayerEpisodePreview",
            EmbeddedResourcePath = GetType().Namespace + ".Configuration.config.html"
        };
    }
}