import {Group} from "../Models/PreviewData/Group";
import {PreviewItem} from "../Models/PreviewData/PreviewItem";
import {ItemVersionsResult} from "../Models/PreviewData/ItemVersion";

const TICKS_PER_MINUTE = 600_000_000

// Landscape in one hue. No text, like a real thumbnail. No single quotes: the templates put it into url('...').
export const sampleScene = (hue: number): string => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180">
        <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="hsl(${hue},45%,62%)"/><stop offset="1" stop-color="hsl(${(hue + 30) % 360},55%,80%)"/>
        </linearGradient></defs>
        <rect width="320" height="180" fill="url(#sky)"/>
        <circle cx="${70 + hue % 180}" cy="58" r="22" fill="hsl(${(hue + 40) % 360},80%,90%)"/>
        <path d="M0 130 L70 80 L130 120 L200 60 L320 135 L320 180 L0 180 Z" fill="hsl(${hue},30%,38%)"/>
        <path d="M0 155 L90 120 L180 150 L260 115 L320 140 L320 180 L0 180 Z" fill="hsl(${hue},35%,24%)"/>
    </svg>`
    return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

type EpisodeOptions = { played?: boolean, favorite?: boolean, positionPercent?: number, versions?: number, rating?: number, description?: string }

const episode = (season: number, index: number, name: string, minutes: number, options: EpisodeOptions = {}): PreviewItem => {
    const runTimeTicks = minutes * TICKS_PER_MINUTE
    const positionPercent = options.positionPercent ?? 0
    return {
        Id: `sample-s${season}e${index}`,
        Name: name,
        ServerId: '',
        IndexNumber: index,
        RunTimeTicks: runTimeTicks,
        PremiereDate: new Date(Date.UTC(2023 + season, 2, index * 7)).toISOString(),
        CommunityRating: options.rating ?? 7.4 + (index % 4) / 5,
        Description: options.description ?? `Sample description of episode ${index}. The crew reaches the next town and finds more questions than answers.`,
        ImageUrl: sampleScene((season * 97 + index * 41) % 360),
        MediaSourceCount: options.versions,
        UserData: {
            Played: options.played ?? false,
            IsFavorite: options.favorite ?? false,
            PlaybackPositionTicks: Math.round(runTimeTicks * positionPercent / 100),
            PlayedPercentage: positionPercent || undefined,
        },
    }
}

// Longer than the 150 px the list gives a description: shows "Show more"
const LONG_DESCRIPTION = 'Fog rolls into the harbor while the crew gets the ship ready to leave. The old lighthouse keeper warns them about the reef, '
    + 'but nobody listens. At midnight the lights go out, and the crew has to find the way back without them. Meanwhile the town council meets '
    + 'in secret and decides what to do about the missing ship, the keeper and the letter that arrived a week too late. Nobody in the room '
    + 'wants to say what they all know: the ship was never supposed to come back.'

const group = (index: number, name: string, items: PreviewItem[]): Group => {
    const played = items.filter(item => item.UserData.Played)
    const runtime = (list: PreviewItem[]): number => list.reduce((sum, item) => sum + item.RunTimeTicks, 0)
    const partlyPlayed = items.filter(item => !item.UserData.Played).reduce((sum, item) => sum + item.UserData.PlaybackPositionTicks, 0)
    return {
        groupId: `sample-season-${index}`,
        groupName: name,
        items,
        indexNumber: index,
        playedItemCount: played.length,
        totalItemCount: items.length,
        playedRuntimeTicks: runtime(played) + partlyPlayed,
        totalRuntimeTicks: runtime(items),
        loadedStartIndex: 0,
        loadedEndIndex: items.length,
        loadedTotalRecordCount: items.length,
    }
}

// Season 2 holds every state a setting changes: played, playing, saved position, versions, long description, unwatched.
export const sampleGroups = (): Group[] => [
    group(1, 'Season 1', [
        episode(1, 1, 'Departure', 42, { played: true }),
        episode(1, 2, 'Open Roads', 44, { played: true }),
        episode(1, 3, 'The Long Night', 47, { played: true, favorite: true }),
        episode(1, 4, 'Crossing', 43, { played: true }),
    ]),
    group(2, 'Season 2', [
        episode(2, 1, 'Return', 45, { played: true, favorite: true }),
        episode(2, 2, 'Old Friends', 41, { played: true }),
        episode(2, 3, 'Signals', 46, { positionPercent: 35 }),
        episode(2, 4, 'Two Paths', 44, { versions: 2 }),
        episode(2, 5, 'Harbor Lights', 48, { positionPercent: 60, description: LONG_DESCRIPTION }),
        episode(2, 6, 'Homecoming', 52),
    ]),
    group(3, 'Season 3', [
        episode(3, 1, 'New Ground', 44),
        episode(3, 2, 'Echoes', 43),
        episode(3, 3, 'Last Light', 50),
    ]),
]

export const SAMPLE_ACTIVE_GROUP_ID = 'sample-season-2'
export const SAMPLE_PLAYING_ITEM_ID = 'sample-s2e3'

// Versions of the entry with MediaSourceCount 2
export const sampleVersions = (item: PreviewItem): ItemVersionsResult => ({
    Versions: [
        { Id: item.Id, Name: '1080p', Item: item },
        { Id: `${item.Id}-4k`, Name: '4K', Item: { ...item, Id: `${item.Id}-4k` } },
    ],
    HasUserDataPerVersion: false,
})
