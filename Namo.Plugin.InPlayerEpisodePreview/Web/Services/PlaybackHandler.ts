import {Logger} from "./Logger";
import {Endpoints} from "../Endpoints";
import {ItemVersionsResult} from "../Models/PreviewData/ItemVersion";

export class PlaybackHandler {
    constructor(private logger: Logger) { }

    // groupId: group the item is listed in. Play queue group keeps the queue.
    // position: entry's position in that group. Picks the copy of an item that is listed twice.
    // True once the server accepted the request
    async play(itemId: string, startPositionTicks: number, mediaSourceId?: string, groupId?: string, position?: number): Promise<boolean> {
        try {
            const query: Record<string, string> = {}
            if (mediaSourceId) query.mediaSourceId = mediaSourceId
            if (groupId) query.groupId = groupId
            if (groupId && position !== undefined) query.index = String(position)

            const url = ApiClient.getUrl(`/${Endpoints.BASE}${Endpoints.PLAY_MEDIA}`
                .replace('{itemId}', itemId)
                .replace('{ticks}', Math.floor(startPositionTicks).toString()),
                query)

            await ApiClient.ajax({ type: 'GET', url })
            return true
        } catch (ex) {
            this.logger.error(`Couldn't start the playback of an item`, ex)
            return false
        }
    }

    async getVersions(itemId: string): Promise<ItemVersionsResult | null> {
        try {
            const url = ApiClient.getUrl(`/${Endpoints.BASE}${Endpoints.ITEM_VERSIONS}`
                .replace('{userId}', ApiClient.getCurrentUserId())
                .replace('{itemId}', itemId))

            return await ApiClient.ajax({ type: 'GET', url, dataType: 'json' })
        } catch (ex) {
            this.logger.error(`Couldn't load the versions of item ${itemId}`, ex)
            return null
        }
    }
}
