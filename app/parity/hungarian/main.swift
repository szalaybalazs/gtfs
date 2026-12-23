//  Usage: hungarian-parity <cases folder> <hungarian.json>: the iOS endings of the dumped names and lines, one a line

import Foundation

let folder = CommandLine.arguments[1]
let hu = Hungarian(try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[2])))
func lines(_ file: String) throws -> [String] { try String(contentsOfFile: "\(folder)/\(file)", encoding: .utf8).components(separatedBy: "\n") }
var out = try lines("names.txt").map { n in [Hungarian.Case.at, .to, .from, .reach].map { hu.stop(n, $0) }.joined(separator: " | ") }
out += try lines("lines.txt").map(hu.line)
print(out.joined(separator: "\n"))
