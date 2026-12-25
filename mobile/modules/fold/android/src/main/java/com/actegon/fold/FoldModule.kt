package com.actegon.fold

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class FoldModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("Fold")
    View(FoldView::class) {
      Prop("opened") { v: FoldView, x: Boolean -> v.opened = x }
      Prop("still") { v: FoldView, x: Boolean -> v.still = x }
      Prop("count") { v: FoldView, x: Int -> v.count = x }
      Prop("closed") { v: FoldView, x: Float -> v.closed = x }
      Prop("row") { v: FoldView, x: Float -> v.row = x }
      Prop("lineLeft") { v: FoldView, x: Float -> v.lineLeft = x }
      Prop("atTop") { v: FoldView, x: Boolean -> v.atTop = x }
      Prop("lineColor") { v: FoldView, x: Int -> v.lineColor = x }
      OnViewDidUpdateProps { v: FoldView -> v.update() }
    }
  }
}
