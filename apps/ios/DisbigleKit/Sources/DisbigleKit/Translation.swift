import Foundation

/** A post translated by the server's translation service. */
public struct StatusTranslation: Codable, Hashable, Sendable {
  /** HTML, like the post's content. */
  public let content: String
  public let spoilerText: String?
  public let detectedSourceLanguage: String?
  public let provider: String?
}

/** When a post can be translated, and into what. */
public enum Translations {
  /** The base code of a language tag: "it" for "it-IT" or "IT_it"; nil when there is none. */
  public static func baseLanguage(_ tag: String?) -> String? {
    guard let tag else { return nil }
    let base = tag.split(whereSeparator: { $0 == "-" || $0 == "_" }).first.map { $0.lowercased() }
    guard let base, !base.isEmpty else { return nil }
    return base
  }

  /** The language to translate into: the first one the person prefers (English otherwise). */
  public static func readerLanguage(preferred: [String] = Locale.preferredLanguages) -> String {
    preferred.lazy.compactMap(baseLanguage).first ?? "en"
  }

  /**
   * A post in `source` can be translated into `target` when the languages differ and the
   * server lists that pair (`GET /api/v1/instance/translation_languages`). A post whose
   * language is unknown can be tried whenever the server translates into `target`: the
   * server recognises the language itself, and says so if it is already the reader's.
   */
  public static func canTranslate(
    from source: String?, to target: String, languages: [String: [String]]
  ) -> Bool {
    guard let target = baseLanguage(target) else { return false }
    guard let source = baseLanguage(source) else {
      return languages.values.contains { $0.contains { baseLanguage($0) == target } }
    }
    guard source != target else { return false }
    return languages.contains { key, targets in
      baseLanguage(key) == source && targets.contains { baseLanguage($0) == target }
    }
  }

  /** The post has words to translate, besides mentions, hashtags, links and emoji. */
  public static func hasWords(_ html: String) -> Bool {
    let text = RichText.plain(html)
      .replacingOccurrences(of: #"https?://\S+"#, with: " ", options: .regularExpression)
      .replacingOccurrences(of: #"[@#][\p{L}\p{N}_.@-]+"#, with: " ", options: .regularExpression)
    return text.range(of: #"\p{L}"#, options: .regularExpression) != nil
  }
}

extension Client {
  // MARK: Translation

  /** Translates a post into `language` (the account's language when nil). */
  public func translate(_ statusId: String, to language: String? = nil) async throws -> StatusTranslation {
    try await call(
      "POST", "api/v1/statuses/\(statusId)/translate",
      body: .json(Self.translationBody(language)))
  }

  static func translationBody(_ language: String?) -> [String: JSONValue] {
    language.map { ["lang": .string($0)] } ?? [:]
  }

  /** Source language → languages it can be translated into. */
  public func translationLanguages() async throws -> [String: [String]] {
    try await get("api/v1/instance/translation_languages")
  }
}
