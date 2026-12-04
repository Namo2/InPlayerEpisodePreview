import {ListView} from "../Models/ListView"
import {PluginSettings} from "../Models/PluginSettings"

// Same conditions as the phone media queries in Styles/StylesMobile.css
const MOBILE_MEDIA_QUERY = '(orientation: portrait) and (max-width: 40em), (orientation: landscape) and (max-height: 30em)'

export const isMobileLayout = (): boolean => window.matchMedia(MOBILE_MEDIA_QUERY).matches

// List view a popup opens with: Minimal on a phone if MinimalListViewOnMobile is on, else the ListView setting
export const effectiveListView = (settings: PluginSettings): ListView =>
    settings.MinimalListViewOnMobile && isMobileLayout() ? ListView.Minimal : settings.ListView
