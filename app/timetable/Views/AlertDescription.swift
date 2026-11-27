//
//  AlertDescription.swift
//  timetable
//
//  An alert's text laid out as a notice: paragraphs with air between them, bullets with a hanging indent
//  (wrapped lines align with the text, not the bullet), inline emphasis and links kept.
//

import SwiftUI

struct AlertDescription: View {
    let text: String

    private enum Block: Identifiable {
        case paragraph(String)
        case bullet(String)
        var id: String {
            switch self {
            case .paragraph(let s): return "p\(s)"
            case .bullet(let s): return "b\(s)"
            }
        }
    }

    private var blocks: [Block] {
        var out: [Block] = []
        var paragraph: [String] = []
        func flush() {
            if !paragraph.isEmpty { out.append(.paragraph(paragraph.joined(separator: " "))); paragraph = [] }
        }
        for raw in text.components(separatedBy: .newlines) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { flush(); continue }
            if let item = Self.bulletText(line) {
                flush()
                out.append(.bullet(item))
            } else {
                paragraph.append(line)
            }
        }
        flush()
        return out
    }

    /// "- x", "* x", "• x" (also "– x") start a bullet; the rest of the line is its text.
    private static func bulletText(_ line: String) -> String? {
        for marker in ["- ", "* ", "• ", "– "] where line.hasPrefix(marker) {
            return String(line.dropFirst(marker.count)).trimmingCharacters(in: .whitespaces)
        }
        return nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach(blocks) { block in
                switch block {
                case .paragraph(let s):
                    Text(Self.inline(s))
                        .font(.system(size: 17))
                        .lineSpacing(4)
                        .frame(maxWidth: .infinity, alignment: .leading)
                case .bullet(let s):
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Circle()
                            .fill(Theme.secondary)
                            .frame(width: 6, height: 6)
                            .alignmentGuide(.firstTextBaseline) { d in d[VerticalAlignment.center] + 3 }
                        Text(Self.inline(s))
                            .font(.system(size: 17))
                            .lineSpacing(4)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(.leading, 4)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Inline markdown (bold, italics, links) without block structure.
    private static func inline(_ s: String) -> AttributedString {
        var options = AttributedString.MarkdownParsingOptions()
        options.interpretedSyntax = .inlineOnlyPreservingWhitespace
        return (try? AttributedString(markdown: s, options: options)) ?? AttributedString(s)
    }
}
