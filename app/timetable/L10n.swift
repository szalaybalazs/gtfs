//
//  L10n.swift
//  timetable
//
//  Language choice (System / Magyar / English / Português) and lookup of strings that are not SwiftUI literals.
//  Strings live in Localizable.xcstrings (en = development language, hu from web/src/lib/i18n.ts).
//

import Foundation

enum AppLanguage: String, CaseIterable, Identifiable {
    case auto, hu, en, pt
    var id: String { rawValue }
    var title: String {
        switch self {
        case .auto: return tr("System")
        case .hu: return "Magyar"
        case .en: return "English"
        case .pt: return "Português"
        }
    }
}

enum L10n {
    static let key = "language"

    static var language: AppLanguage {
        (SharedDefaults.suite.string(forKey: key) ?? UserDefaults.standard.string(forKey: key))
            .flatMap(AppLanguage.init(rawValue:)) ?? .auto
    }

    /// The language code in use: the picked one, else the device's if we have it, else English.
    static var code: String {
        if language != .auto { return code(of: language) }
        let preferred = Bundle.main.preferredLocalizations.first ?? "en"
        return preferred.hasPrefix("hu") ? "hu" : preferred.hasPrefix("pt") ? "pt-PT" : "en"
    }

    static func code(of language: AppLanguage) -> String { language == .pt ? "pt-PT" : language.rawValue }

    static var locale: Locale { Locale(identifier: code) }

    /// Loaded once: `tr` runs per row, every second, so the lookup must not touch the file system each time.
    private static let huBundle = Bundle.main.path(forResource: "hu", ofType: "lproj").flatMap(Bundle.init(path:)) ?? .main
    private static let enBundle = Bundle.main.path(forResource: "en", ofType: "lproj").flatMap(Bundle.init(path:)) ?? .main

    private static let ptBundle = Bundle.main.path(forResource: "pt-PT", ofType: "lproj").flatMap(Bundle.init(path:)) ?? .main

    static var bundle: Bundle { code == "hu" ? huBundle : code == "pt-PT" ? ptBundle : enBundle }
}

/// A localised string for non-literal uses (view models, computed text), in the chosen language.
func tr(_ key: String.LocalizationValue) -> String {
    String(localized: key, bundle: L10n.bundle, locale: L10n.locale)
}
