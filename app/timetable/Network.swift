//
//  Network.swift
//  timetable
//
//  Created by Balázs Szalay on 2025. 02. 08..
//

import Foundation
import Apollo
import TimetableAPI // re-exports ApolloAPI (GraphQLQuery)

/// Anything that can run a GraphQL query. View models depend on this,
/// so tests can swap in a mock instead of hitting the network.
protocol GraphQLClient: Sendable {
    func fetch<Query: GraphQLQuery>(_ query: Query) async throws -> Query.Data
}

enum APIError: LocalizedError {
    case graphQL([String])
    case emptyResponse

    var errorDescription: String? {
        switch self {
        case .graphQL(let messages): return messages.joined(separator: "\n")
        case .emptyResponse: return "The server returned no data."
        }
    }
}

/// Pull to refresh: requests made inside `FreshRequest.$on.withValue(true) { … }` ask the server for realtime data at
/// most 5 s old (`fresh=1`) and skip client-side reuse; timers outside it stay on the normal ages (web: freshRequest.ts)
enum FreshRequest {
    @TaskLocal static var on = false
}

final class Network: GraphQLClient, @unchecked Sendable {
    static let shared = Network()

    /// Set per build configuration via the `API_URL` build setting
    /// (Debug: local server, Release: gtfs.szalay.me), exposed through Info.plist.
    static let apiURL: URL = {
        guard let raw = Bundle.main.object(forInfoDictionaryKey: "APIURL") as? String,
              let url = URL(string: raw) else {
            fatalError("APIURL missing from Info.plist. Set the API_URL build setting.")
        }
        return url
    }()

    private let apollo: ApolloClient
    private let freshApollo: ApolloClient

    init(url: URL = Network.apiURL) {
        apollo = Self.client(url)
        var c = URLComponents(url: url, resolvingAgainstBaseURL: false)!
        c.queryItems = (c.queryItems ?? []) + [URLQueryItem(name: "fresh", value: "1")]
        freshApollo = Self.client(c.url ?? url)
    }

    /// Answers are parsed on a queue of their own. Apollo's default is the main one: the map's few hundred vehicles every 10 s,
    /// or a page's alerts, then held up whatever was moving on screen.
    private static func client(_ url: URL) -> ApolloClient {
        let answers = OperationQueue()
        // In turn: a URL session's delegate needs its calls in order
        answers.maxConcurrentOperationCount = 1
        answers.qualityOfService = .userInitiated
        let store = ApolloStore()
        let provider = DefaultInterceptorProvider(client: URLSessionClient(callbackQueue: answers), store: store)
        return ApolloClient(networkTransport: RequestChainNetworkTransport(interceptorProvider: provider, endpointURL: url), store: store)
    }

    /// A cancelled task stops its request too (a view gone or its request replaced no longer downloads the answer) and
    /// throws `CancellationError`.
    func fetch<Query: GraphQLQuery>(_ query: Query) async throws -> Query.Data {
        let apollo = FreshRequest.on ? freshApollo : apollo
        let request = InFlight<Query.Data>()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                request.start(continuation) {
                    apollo.fetch(query: query, cachePolicy: .fetchIgnoringCacheData, queue: .global(qos: .userInitiated)) { result in
                        switch result {
                        case .success(let response):
                            if let errors = response.errors, !errors.isEmpty {
                                request.finish(.failure(APIError.graphQL(errors.map { $0.message ?? "Unknown error" })))
                            } else if let data = response.data {
                                request.finish(.success(data))
                            } else {
                                request.finish(.failure(APIError.emptyResponse))
                            }
                        case .failure(let error):
                            request.finish(.failure(error))
                        }
                    }
                }
            }
        } onCancel: {
            request.cancel()
        }
    }
}

/// One request under way: its caller is answered once, with the result or, when its task is cancelled first, with
/// `CancellationError` (Apollo doesn't call back for a request it was told to stop).
private final class InFlight<T>: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<T, Error>?
    private var request: Cancellable?
    private var cancelled = false

    func start(_ continuation: CheckedContinuation<T, Error>, _ begin: () -> Cancellable) {
        lock.lock()
        if cancelled {
            lock.unlock()
            continuation.resume(throwing: CancellationError())
            return
        }
        self.continuation = continuation
        lock.unlock()
        let request = begin()
        lock.lock()
        // Cancelled (or, in theory, answered) while it was being started
        let stop = self.continuation == nil
        if !stop { self.request = request }
        lock.unlock()
        if stop { request.cancel() }
    }

    func finish(_ result: Result<T, Error>) {
        lock.lock()
        let waiting = continuation
        continuation = nil
        request = nil
        lock.unlock()
        waiting?.resume(with: result)
    }

    func cancel() {
        lock.lock()
        cancelled = true
        let waiting = continuation, running = request
        continuation = nil
        request = nil
        lock.unlock()
        running?.cancel()
        waiting?.resume(throwing: CancellationError())
    }
}
