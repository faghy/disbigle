import DisbigleKit
import SwiftUI

/** People to follow to get started: the admins' picks, then people active on the server. */
struct SuggestionsScreen: View {
  @Environment(AppModel.self) private var model
  @Environment(Router.self) private var router
  @State private var suggestions: [FollowSuggestion]?
  @State private var error: String?

  var body: some View {
    List {
      Section {
        ForEach(suggestions ?? []) { suggestion in
          HStack {
            Button {
              router.go(.account(suggestion.account))
            } label: {
              AccountRow(account: suggestion.account)
            }
            .buttonStyle(.plain)
            Spacer()
            FollowButton(account: suggestion.account)
          }
        }
        ListFooter(
          loading: suggestions == nil && error == nil, error: error,
          empty: suggestions?.isEmpty == true,
          emptyText: "No suggestions for now. Try searching for people you know."
        ) { Task { await load() } }
      } footer: {
        Text("People to follow to get started: on Disbigle and on the other networks.")
      }
    }
    .navigationTitle("Who to follow")
    .refreshable { await load() }
    .task { if suggestions == nil { await load() } }
  }

  private func load() async {
    guard let client = model.client else { return }
    do {
      suggestions = try await client.suggestions()
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }
}

/** Follow, then "Following" (or "Requested" for locked accounts). */
struct FollowButton: View {
  @Environment(AppModel.self) private var model
  let account: Account
  @State private var relationship: Relationship?
  @State private var busy = false

  var body: some View {
    Group {
      if relationship?.following == true {
        Button("Following") { Task { await toggle() } }.buttonStyle(.bordered)
      } else if relationship?.requested == true {
        Button("Requested") { Task { await toggle() } }.buttonStyle(.bordered)
      } else {
        Button("Follow") { Task { await toggle() } }.buttonStyle(.borderedProminent)
      }
    }
    .controlSize(.small)
    .disabled(busy)
    .accessibilityLabel(
      relationship?.following == true ? Text("Unfollow \(account.name)") : Text("Follow \(account.name)"))
  }

  private func toggle() async {
    guard let client = model.client else { return }
    busy = true
    defer { busy = false }
    let following = relationship?.following == true || relationship?.requested == true
    relationship = try? await (following ? client.unfollow(account.id) : client.follow(account.id))
  }
}

// MARK: Muted words

/** Words and phrases whose posts are kept out of your timelines (the same list as on the web). */
struct MutedWordsScreen: View {
  @Environment(AppModel.self) private var model
  @State private var words: [MutedWord]?
  @State private var error: String?
  @State private var phrase = ""
  @State private var wholeWord = true
  @State private var places: Set<MutedWord.Place> = Set(MutedWord.Place.allCases)
  @State private var duration = 0
  @State private var adding = false

  var body: some View {
    Form {
      Section {
        TextField("Word or phrase", text: $phrase)
          .textInputAutocapitalization(.never)
          .submitLabel(.done)
        Toggle("Whole word only", isOn: $wholeWord)
        Picker("For", selection: $duration) {
          Text("Forever").tag(0)
          Text("1 day").tag(86_400)
          Text("1 week").tag(604_800)
          Text("1 month").tag(2_592_000)
        }
        Button {
          Task { await add() }
        } label: {
          HStack {
            Text("Mute")
            Spacer()
            if adding { ProgressView() }
          }
        }
        .disabled(adding || phrase.trimmingCharacters(in: .whitespaces).isEmpty || places.isEmpty)
      } header: {
        Text("Hide posts with")
      } footer: {
        Text("Upper and lower case don't matter. With “whole word only”, “cat” doesn't hide “category”.")
      }
      Section("Hide in") {
        ForEach(MutedWord.Place.allCases) { place in
          Toggle(
            placeName(place),
            isOn: Binding(
              get: { places.contains(place) },
              set: { on in if on { places.insert(place) } else { places.remove(place) } }))
        }
      }
      Section("Your muted words") {
        ForEach(words ?? []) { word in
          VStack(alignment: .leading, spacing: 2) {
            Text(word.phrase)
            Group {
              if let expires = word.expiresAt {
                Text("Until \(expires.formatted(date: .abbreviated, time: .shortened))")
              } else {
                Text("Forever")
              }
            }
            .font(.footnote)
            .foregroundStyle(.secondary)
          }
          .swipeActions {
            Button("Unmute", role: .destructive) { Task { await remove(word) } }
          }
        }
        ListFooter(
          loading: words == nil && error == nil, error: error, empty: words?.isEmpty == true,
          emptyText: "You haven't muted any words."
        ) { Task { await load() } }
      }
    }
    .navigationTitle("Muted words")
    .refreshable { await load() }
    .task { if words == nil { await load() } }
  }

  private func placeName(_ place: MutedWord.Place) -> LocalizedStringKey {
    switch place {
    case .home: "Home and aspects"
    case .public: "Public timelines"
    case .notifications: "Notifications"
    case .thread: "Conversations"
    }
  }

  private func load() async {
    guard let client = model.client else { return }
    do {
      words = try await client.mutedWords()
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func add() async {
    guard let client = model.client else { return }
    adding = true
    defer { adding = false }
    do {
      let word = try await client.muteWord(
        phrase, wholeWord: wholeWord,
        places: MutedWord.Place.allCases.filter(places.contains),
        expiresIn: duration == 0 ? nil : duration)
      words = (words ?? []) + [word]
      phrase = ""
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func remove(_ word: MutedWord) async {
    guard let client = model.client else { return }
    do {
      try await client.unmuteWord(word.id)
      words?.removeAll { $0.id == word.id }
    } catch {
      self.error = error.localizedDescription
    }
  }
}

// MARK: Scheduled posts

/** Posts written to be published later; only you see this list. */
struct ScheduledPostsScreen: View {
  @Environment(AppModel.self) private var model
  @State private var posts: [ScheduledStatus]?
  @State private var error: String?
  @State private var cancelling: ScheduledStatus?

  var body: some View {
    List {
      Section {
        ForEach(posts ?? []) { post in
          VStack(alignment: .leading, spacing: 4) {
            Label {
              Text(post.scheduledAt, format: .dateTime.weekday().day().month().hour().minute())
            } icon: {
              Image(systemName: "clock")
            }
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Color.brand)
            if let warning = post.params.spoilerText, !warning.isEmpty {
              Text(warning).font(.subheadline.weight(.semibold))
            }
            Text(post.params.text).lineLimit(4)
            if !post.mediaAttachments.isEmpty {
              Label("\(post.mediaAttachments.count) attachments", systemImage: "photo")
                .font(.footnote)
                .foregroundStyle(.secondary)
            }
          }
          .padding(.vertical, 4)
          .swipeActions {
            Button("Delete", role: .destructive) { cancelling = post }
          }
          .contextMenu {
            Button("Delete", systemImage: "trash", role: .destructive) { cancelling = post }
          }
        }
        ListFooter(
          loading: posts == nil && error == nil, error: error, empty: posts?.isEmpty == true,
          emptyText: "No scheduled posts. Write one and choose when it goes out."
        ) { Task { await load() } }
      } footer: {
        Text("Posts you wrote to publish later. Only you see this list.")
      }
    }
    .navigationTitle("Scheduled posts")
    .confirmationDialog(
      "Delete this scheduled post?",
      isPresented: Binding(get: { cancelling != nil }, set: { if !$0 { cancelling = nil } }),
      titleVisibility: .visible, presenting: cancelling
    ) { post in
      Button("Delete", role: .destructive) { Task { await cancel(post) } }
    } message: { _ in
      Text("It won't be published. This can't be undone.")
    }
    .refreshable { await load() }
    .task { await load() }
    .onChange(of: model.lastScheduled) { _, _ in Task { await load() } }
  }

  private func load() async {
    guard let client = model.client else { return }
    do {
      posts = try await client.scheduledStatuses().sorted { $0.scheduledAt < $1.scheduledAt }
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func cancel(_ post: ScheduledStatus) async {
    guard let client = model.client else { return }
    do {
      try await client.cancelScheduled(post.id)
      posts?.removeAll { $0.id == post.id }
    } catch {
      self.error = error.localizedDescription
    }
  }
}
