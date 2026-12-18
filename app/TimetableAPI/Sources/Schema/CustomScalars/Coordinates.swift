// @generated
// This file was automatically generated and can be edited to
// implement advanced custom scalar functionality.
//
// Any changes to this file will not be overwritten by future
// code generation execution.

import ApolloAPI
import Foundation

/// One point of a line as the server sends it: `[lon, lat]`
public struct Coordinates: CustomScalarType, Hashable {
  public let values: [Double]

  public init(_jsonValue value: JSONValue) throws {
    guard let list = value as? [Any] else { throw JSONDecodingError.couldNotConvert(value: value, to: Coordinates.self) }
    values = list.compactMap { ($0 as? NSNumber)?.doubleValue }
  }

  public var _jsonValue: JSONValue { values }
}
