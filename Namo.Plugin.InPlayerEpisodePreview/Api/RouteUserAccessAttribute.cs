using MediaBrowser.Controller.Net;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.Extensions.DependencyInjection;

namespace Namo.Plugin.InPlayerEpisodePreview.Api;

/// <summary>
/// Refuses a request with another user's id in the route. Admins and API keys may use any id.
/// Same rule as Jellyfin's internal RequestHelpers.GetUserId.
/// </summary>
[AttributeUsage(AttributeTargets.Class)]
public sealed class RouteUserAccessAttribute : Attribute, IAsyncActionFilter
{
    private const string UserIdRouteKey = "userId";

    /// <summary>
    /// UserRoles.Administrator of Jellyfin.Api. Jellyfin's auth handler gives it to admins and API keys.
    /// </summary>
    private const string AdministratorRole = "Administrator";

    public async Task OnActionExecutionAsync(ActionExecutingContext context, ActionExecutionDelegate next)
    {
        var httpContext = context.HttpContext;
        if (context.RouteData.Values.TryGetValue(UserIdRouteKey, out var routeUserId)
            && !httpContext.User.IsInRole(AdministratorRole))
        {
            var authorizationContext = httpContext.RequestServices.GetRequiredService<IAuthorizationContext>();
            var caller = await authorizationContext.GetAuthorizationInfo(httpContext);
            if (!Guid.TryParse(routeUserId?.ToString(), out var userId) || userId != caller.UserId)
            {
                context.Result = new StatusCodeResult(StatusCodes.Status403Forbidden);
                return;
            }
        }

        await next();
    }
}
