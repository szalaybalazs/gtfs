package com.actegon.tripfollow

import androidx.core.app.NotificationManagerCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/** What the notification shows. All its words come from JavaScript, in the app's language; times are epoch milliseconds. */
class Followed : Record {
  @Field val line: String = ""
  @Field val lineColor: String = "#6b7280"
  @Field val lineTextColor: String = "#ffffff"
  /** Where the trip goes, how late it runs and when you arrive */
  @Field val detail: String = ""
  @Field val boardAt: Double = 0.0
  @Field val alightAt: Double = 0.0
  /** When to warn "get off at the next stop"; 0: never */
  @Field val warnAt: Double = 0.0
  /** The stop to get off at: a new one is warned about again */
  @Field val alightId: String = ""
  @Field val alight: String = ""
  /** The title before it leaves your stop, on the way, and once there */
  @Field val waiting: String = ""
  @Field val riding: String = ""
  @Field val arrived: String = ""
  @Field val warning: String = ""
  @Field val stop: String = ""
  /** The channels' names in Android's settings */
  @Field val channel: String = ""
  @Field val warningChannel: String = ""
  /** What a tap opens */
  @Field val url: String = ""
}

class TripFollowModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext)

  override fun definition() = ModuleDefinition {
    Name("TripFollow")

    // refresh: time to fetch the trip's newest times (JavaScript's own timers stop while the app is in the background).
    // ended: stopped from the notification, or you are there.
    Events("refresh", "ended")

    OnCreate { TripFollowService.listener = { sendEvent(it) } }
    OnDestroy { TripFollowService.listener = null }

    Function("allowed") { NotificationManagerCompat.from(context).areNotificationsEnabled() }
    Function("running") { TripFollowService.running != null }
    // Start it with the app open only: Android doesn't let a service start in the background
    Function("show") { trip: Followed -> TripFollowService.show(context, trip) }
    // Only changes what is shown: nothing if it was stopped meanwhile
    Function("update") { trip: Followed -> TripFollowService.update(trip) }
    Function("stop") { TripFollowService.stop() }
  }
}
