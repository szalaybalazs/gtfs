//
//  TabPage.swift
//  timetable
//
//  The frame of a tab's root page (Home, Stops, Routes, Nearby), so they scroll and pull to refresh alike.
//

import SwiftUI

/// A large title over one scroll view with pull to refresh. No `.searchable`: a search field in the bar made the page
/// jump when a refresh started (iOS 18), so pages that search put a `SearchField` in their content.
struct TabPage<Content: View>: View {
    let title: LocalizedStringKey
    /// Which tab this is the root of: tapping it again scrolls to the top.
    let tab: Int
    let refresh: @MainActor () async -> Void
    @ViewBuilder var content: Content

    var body: some View {
        ScrollView {
            content
                .frame(maxWidth: .infinity)
                .padding(16)
        }
        .scrollDismissesKeyboard(.immediately)
        .background(Theme.canvas)
        .scrollsToTopOnReselect(tab: tab)
        .navigationTitle(title)
        .refreshable {
            // Answers from the device come back within milliseconds: the spinner stays long enough to be seen
            async let pause: Void? = try? Task.sleep(for: .milliseconds(700))
            await refresh()
            _ = await pause
        }
    }
}

/// A search field at the top of a page's content.
struct SearchField: View {
    let prompt: LocalizedStringKey
    @Binding var text: String

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(Theme.secondary)
            TextField(prompt, text: $text).textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.search)
            if !text.isEmpty {
                Button { text = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.secondary) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear")
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(Theme.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}
