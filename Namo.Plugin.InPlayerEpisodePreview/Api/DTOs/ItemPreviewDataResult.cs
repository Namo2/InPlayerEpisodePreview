using Jellyfin.Data.Enums;

namespace Namo.Plugin.InPlayerEpisodePreview.Api.DTOs;

public record ItemPreviewDataResult(
    BaseItemKind ItemType,
    string? ContainerName,
    List<PreviewGroup> Groups,
    Guid ActiveGroupId,
    int ActiveItemIndex,
    // Listed item at ActiveItemIndex that stands in for the playing item, e.g. the stacked video of an unlisted part
    Guid? StandInItemId = null);
