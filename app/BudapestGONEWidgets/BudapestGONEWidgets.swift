//
//  BudapestGONEWidgets.swift
//  BudapestGONEWidgets
//
//  The medium widget: two favourites, each a skinny row of its next departures in time order. The small one: one favourite.
//

import SwiftUI
import WidgetKit

@main
struct BudapestGONEWidgets: WidgetBundle {
    init() { DeparturesViewModel.offline = { await StoredDepartures.shared.departures($0) } }

    var body: some Widget {
        FavoritesWidget()
        FavoriteWidget()
        TripActivityWidget()
        JourneyActivityWidget()
    }
}

struct FavoritesWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "FavoriteDepartures", intent: SelectFavoriteIntent.self, provider: FavoritesProvider()) { entry in
            FavoritesWidgetView(entry: entry)
        }
        .configurationDisplayName(tr("Departures"))
        .description(tr("Next departures of your favourites."))
        .supportedFamilies([.systemMedium])
    }
}

/// Its own kind, not a size of the other: it asks for one favourite, the other for two.
struct FavoriteWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "OneFavoriteDepartures", intent: SelectOneFavoriteIntent.self, provider: FavoriteProvider()) { entry in
            FavoriteWidgetView(entry: entry)
        }
        .configurationDisplayName(tr("Favourite"))
        .description(tr("Next departures of one favourite."))
        .supportedFamilies([.systemSmall])
    }
}
