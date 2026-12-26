import DisbigleKit
import SwiftUI

/** A post with what it answers and the answers to it. */
struct StatusDetailScreen: View {
  @Environment(AppModel.self) private var model
  let status: Status
  @State private var ancestors: [Status] = []
  @State private var descendants: [Status] = []
  @State private var loading = true
  @State private var error: String?

  var body: some View {
    ScrollViewReader { proxy in
      List {
        ForEach(ancestors) { StatusRow(status: $0) }
        StatusRow(status: status, onDelete: { _ in ancestors = []; descendants = [] }, focused: true)
          .id(status.id)
          .listRowBackground(Color.brand.opacity(0.06))
        ForEach(descendants) { reply in
          StatusRow(status: reply, onDelete: { id in descendants.removeAll { $0.id == id } })
            .padding(.leading, reply.inReplyToId == status.id ? 0 : 16)
        }
        if loading || error != nil {
          ListFooter(loading: loading, error: error, empty: false, emptyText: "") {
            Task { await load() }
          }
        }
      }
      .listStyle(.plain)
      .task {
        await load()
        proxy.scrollTo(status.id, anchor: .top)
      }
      .refreshable { await load() }
    }
    .navigationTitle("Thread")
    .navigationBarTitleDisplayMode(.inline)
    .onChange(of: model.lastSaved) { _, saved in
      if saved?.inReplyToId != nil { Task { await load() } }
    }
  }

  private func load() async {
    guard let client = model.client else { return }
    loading = true
    defer { loading = false }
    do {
      let context = try await client.context(of: status.id)
      ancestors = context.ancestors
      descendants = context.descendants
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }
}

/** A post known only by id. */
struct StatusLoader: View {
  @Environment(AppModel.self) private var model
  let id: String
  @State private var status: Status?
  @State private var error: String?

  var body: some View {
    Group {
      if let status {
        StatusDetailScreen(status: status)
      } else if let error {
        Text(error).foregroundStyle(.secondary).padding()
      } else {
        ProgressView()
      }
    }
    .task {
      do {
        status = try await model.client?.status(id)
      } catch {
        self.error = error.localizedDescription
      }
    }
  }
}

struct NotificationsScreen: View {
  @Environment(AppModel.self) private var model
  @Environment(Router.self) private var router
  @State private var list: PagedList<DisbigleKit.Notification>?
  @State private var visible = false

  var body: some View {
    Group {
      if let list {
        List {
          ForEach(list.items) { notification in
            NotificationRow(notification: notification)
              .task { await list.reached(notification) }
          }
          ListFooter(
            loading: list.loading, error: list.error, empty: list.items.isEmpty,
            emptyText: "No notifications yet."
          ) { Task { await list.loadMore() } }
        }
        .listStyle(.plain)
        .refreshable { await list.refresh() }
        .task { if list.items.isEmpty { await list.refresh() } }
      } else {
        ProgressView()
      }
    }
    .navigationTitle("Notifications")
    .onAppear {
      visible = true
      openPending()
      if list == nil, let client = model.client {
        list = PagedList { try await client.notifications(query: $0) }
      } else if model.notifier.unread > 0 {
        Task { await list?.refresh() }
      }
      markRead()
    }
    .onDisappear { visible = false }
    .onChange(of: model.pendingRoute) { _, _ in openPending() }
    .onChange(of: list?.items.first?.id) { _, _ in markRead() }
    .onChange(of: model.notifier.unread) { _, unread in
      if visible && unread > 0 { Task { await list?.refresh() } }
    }
  }
}

extension NotificationsScreen {
  /** Shown here: read everywhere, and no system notification for them later. */
  private func markRead() {
    guard visible, let newest = list?.items.first?.id else { return }
    Task { await model.notifier.markAllRead(client: model.client, newestId: newest) }
  }

  private func openPending() {
    guard let route = model.pendingRoute else { return }
    model.pendingRoute = nil
    router.path = NavigationPath()
    router.go(route)
  }
}

struct NotificationRow: View {
  @Environment(Router.self) private var router
  let notification: DisbigleKit.Notification

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 10) {
        Group {
          if notification.type == .hug { Text(verbatim: "🤗") } else { Image(systemName: icon) }
        }
        .foregroundStyle(Color.brand)
        .frame(width: 24)
        .accessibilityHidden(true)
        // The avatar and the name lead to the person; the rest of the row to what it is about.
        Button {
          router.go(.account(notification.account))
        } label: {
          Avatar(account: notification.account, size: 32)
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(Text("Profile of \(notification.account.name)"))
        Text(summaryWithLinks).font(.subheadline).lineLimit(2)
        Spacer(minLength: 0)
        Text(notification.createdAt, format: .relative(presentation: .numeric, unitsStyle: .narrow))
          .font(.footnote)
          .foregroundStyle(.secondary)
      }
      if let status = notification.status {
        if notification.type == .mention || notification.type == .status {
          StatusRow(status: status)
        } else {
          Text(RichText.plain(status.content))
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .lineLimit(3)
            .padding(.leading, 34)
        }
      }
    }
    .contentShape(Rectangle())
    .onTapGesture {
      if let status = notification.status {
        router.go(.status(status))
      } else if let group = notification.group {
        router.go(.group(group.id))
      } else {
        router.go(.account(notification.account))
      }
    }
    .environment(
      \.openURL,
      OpenURLAction { url in
        guard url.scheme == Self.scheme else { return .systemAction }
        switch url.host() {
        case "account": router.go(.account(notification.account))
        case "group": if let group = notification.group { router.go(.group(group.id)) }
        default: break
        }
        return .handled
      })
  }

  /** In-app links of the summary: the person's name and the group's. */
  private static let scheme = "disbigle-row"

  /** The summary with the person's name (and the group's) as links, in bold. */
  private var summaryWithLinks: AttributedString {
    var text = AttributedString(summary)
    let name = notification.account.name
    if !name.isEmpty, let range = text.range(of: name) {
      text[range].link = URL(string: "\(Self.scheme)://account")
      text[range].inlinePresentationIntent = .stronglyEmphasized
      text[range].swiftUI.foregroundColor = .primary
    }
    if let group = notification.group?.name, !group.isEmpty,
      let range = text.range(of: group, options: .backwards)
    {
      text[range].link = URL(string: "\(Self.scheme)://group")
      text[range].inlinePresentationIntent = .stronglyEmphasized
      text[range].swiftUI.foregroundColor = .primary
    }
    return text
  }

  private var icon: String {
    switch notification.type {
    case .mention: "at"
    case .status: "bell"
    case .reblog: "arrow.2.squarepath"
    case .follow: "person.badge.plus"
    case .followRequest: "person.badge.clock"
    case .favourite, .hug: "heart.fill"
    case .poll: "chart.bar"
    case .update: "pencil"
    case .groupRequest: "person.3"
    case .groupInvite: "envelope"
    case .groupAccepted: "person.3.fill"
    case .groupPostPending: "hourglass"
    case .groupPostApproved: "checkmark.circle"
    case .groupPostRejected: "xmark.circle"
    case .unknown: "bell"
    }
  }

  private var summary: String {
    let name = notification.account.name
    let group = notification.group?.name ?? ""
    return switch notification.type {
    case .mention: String(localized: "\(name) mentioned you")
    case .status: String(localized: "\(name) posted")
    case .reblog: String(localized: "\(name) reshared your post")
    case .follow: String(localized: "\(name) follows you")
    case .followRequest: String(localized: "\(name) asked to follow you")
    case .favourite: String(localized: "\(name) liked your post")
    case .hug: String(localized: "\(name) sent you a hug")
    case .poll: String(localized: "A poll you voted in has ended")
    case .update: String(localized: "\(name) edited a post")
    case .groupRequest: String(localized: "\(name) asked to join \(group)")
    case .groupInvite: String(localized: "\(name) invited you to \(group)")
    case .groupAccepted: String(localized: "You joined \(group)")
    case .groupPostPending: String(localized: "A post in \(group) is waiting for approval")
    case .groupPostApproved: String(localized: "Your post in \(group) was approved")
    case .groupPostRejected: String(localized: "Your post in \(group) was not approved")
    case .unknown: name
    }
  }
}

struct ConversationsScreen: View {
  @Environment(AppModel.self) private var model
  @Environment(Router.self) private var router
  @State private var list: PagedList<Conversation>?
  @State private var openedDebugChat = false
  @State private var deleting: Conversation?
  @State private var error: String?

  var body: some View {
    Group {
      if let list {
        List {
          ForEach(list.items) { conversation in
            ConversationRow(conversation: conversation)
              .swipeActions {
                // Not `.destructive`: the row must stay until it is confirmed.
                Button {
                  deleting = conversation
                } label: {
                  Label("Delete conversation", systemImage: "trash")
                }
                .tint(.red)
              }
              .task { await list.reached(conversation) }
          }
          ListFooter(
            loading: list.loading, error: list.error, empty: list.items.isEmpty,
            emptyText: "No messages yet."
          ) { Task { await list.loadMore() } }
        }
        .listStyle(.plain)
        .refreshable { await list.refresh() }
        .task { if list.items.isEmpty { await list.refresh() } }
      } else {
        ProgressView()
      }
    }
    .navigationTitle("Messages")
    .confirmationDialog(
      "Delete this conversation?",
      isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
      titleVisibility: .visible, presenting: deleting
    ) { conversation in
      Button("Delete", role: .destructive) { Task { await delete(conversation) } }
    } message: { _ in
      Text(
        "It disappears only for you: the other people keep their copy. If they write again, you will see only the new messages. To report a message, do it before deleting."
      )
    }
    .alert(
      "Something went wrong",
      isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } }), presenting: error
    ) { _ in
      Button("OK") {}
    } message: { Text($0) }
    .onChange(of: model.deletedConversation, initial: true) { _, id in
      // Deleted from its chat: gone from here too.
      guard let id else { return }
      list?.remove(id: id)
      model.deletedConversation = nil
    }
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        Button {
          model.composing = .message(nil)
        } label: {
          Label("New message", systemImage: "square.and.pencil")
        }
      }
    }
    .onAppear {
      guard list == nil, let client = model.client else { return }
      list = PagedList { try await client.conversations(query: $0) }
    }
    .onChange(of: list?.items.first?.id) { _, id in
      // Screenshots (`-DisbigleScreen chat`): the newest conversation, open.
      guard model.debugScreen == "chat", !openedDebugChat, let id else { return }
      openedDebugChat = true
      router.go(.chat(id))
    }
  }

  private func delete(_ conversation: Conversation) async {
    do {
      try await model.client?.delete(conversation: conversation.id)
      list?.remove(id: conversation.id)
    } catch {
      self.error = error.localizedDescription
    }
  }
}

struct ConversationRow: View {
  @Environment(AppModel.self) private var model
  @Environment(Router.self) private var router
  let conversation: Conversation

  var body: some View {
    HStack(alignment: .top, spacing: 12) {
      Avatar(account: conversation.accounts.first, size: 44)
        .overlay(alignment: .topTrailing) {
          if conversation.unread {
            Circle().fill(Color.brand).frame(width: 10, height: 10)
              .accessibilityLabel(Text("Unread"))
          }
        }
      VStack(alignment: .leading, spacing: 4) {
        HStack {
          Text(conversation.accounts.map(\.name).joined(separator: ", "))
            .font(.subheadline.bold())
            .lineLimit(1)
          Spacer()
          if let last = conversation.lastStatus {
            Text(last.createdAt, format: .relative(presentation: .numeric, unitsStyle: .narrow))
              .font(.footnote)
              .foregroundStyle(.secondary)
          }
        }
        if let last = conversation.lastStatus {
          Text(RichText.plain(last.content))
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .lineLimit(2)
        }
      }
    }
    .contentShape(Rectangle())
    .onTapGesture {
      // The chat marks it read as it opens.
      router.go(.chat(conversation.id))
    }
  }
}

/** Counts taps on the tab that is already open: its screen scrolls back to the top. */
private struct TabReselectKey: EnvironmentKey {
  static let defaultValue = 0
}

extension EnvironmentValues {
  var tabReselected: Int {
    get { self[TabReselectKey.self] }
    set { self[TabReselectKey.self] = newValue }
  }
}

struct SearchScreen: View {
  @Environment(AppModel.self) private var model
  @Environment(Router.self) private var router
  @Environment(\.tabReselected) private var reselected
  @State private var query = ""
  @State private var results: SearchResults?
  @State private var searching = false
  @State private var error: String?
  /** The field is always shown and gets the keyboard when the tab opens (not when coming back). */
  @State private var searchActive = false
  @State private var opened = false

  var body: some View {
    ScrollViewReader { proxy in
      list
        .onChange(of: reselected) { _, _ in
          withAnimation { proxy.scrollTo(Self.top, anchor: .top) }
        }
    }
  }

  private static let top = "search-top"

  /** The field stays in the navigation bar while the results scroll under it. */
  private var list: some View {
    List {
      Color.clear
        .frame(height: 0)
        .id(Self.top)
        .listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets())
        .accessibilityHidden(true)
      if let results {
        if !results.accounts.isEmpty {
          Section("People") {
            ForEach(results.accounts) { account in
              Button {
                router.go(.account(account))
              } label: {
                AccountRow(account: account)
              }
              .buttonStyle(.plain)
            }
          }
        }
        if !results.hashtags.isEmpty {
          Section("Hashtags") {
            ForEach(results.hashtags, id: \.name) { tag in
              Button("#\(tag.name)") { router.go(.tag(tag.name)) }
            }
          }
        }
        if !results.statuses.isEmpty {
          Section("Posts") {
            ForEach(results.statuses) { StatusRow(status: $0) }
          }
        }
        if results.accounts.isEmpty && results.hashtags.isEmpty && results.statuses.isEmpty {
          Text("No results.").foregroundStyle(.secondary)
        }
      } else if searching {
        ProgressView().frame(maxWidth: .infinity)
      } else if let error {
        Text(error).foregroundStyle(.secondary)
      } else {
        Section {
          Text("Search people (also on other servers: name@server), hashtags and posts.")
            .foregroundStyle(.secondary)
        }
        Section("Explore") {
          Button {
            router.go(.suggestions)
          } label: {
            Label("Who to follow", systemImage: "person.badge.plus")
          }
          Button {
            router.go(.groups)
          } label: {
            Label("Groups", systemImage: "person.3")
          }
        }
      }
    }
    .listStyle(.plain)
    .navigationTitle("Search")
    .searchable(
      text: $query, isPresented: $searchActive,
      placement: .navigationBarDrawer(displayMode: .always),
      prompt: Text("People, #hashtags, posts"))
    .onAppear {
      guard !opened else { return }
      opened = true
      #if DEBUG
        // Screenshots: `-DisbigleSearch <text>` shows the results of a search.
        if let text = UserDefaults.standard.string(forKey: "DisbigleSearch") {
          query = text
          Task { await search() }
          return
        }
      #endif
      if query.isEmpty { searchActive = true }
    }
    .onSubmit(of: .search) { Task { await search() } }
    .onChange(of: query) { _, text in
      if text.isEmpty { results = nil }
    }
  }

  private func search() async {
    let text = query.trimmingCharacters(in: .whitespaces)
    guard !text.isEmpty, let client = model.client else { return }
    searching = true
    defer { searching = false }
    do {
      results = try await client.search(text)
      error = nil
    } catch {
      results = nil
      self.error = error.localizedDescription
    }
  }
}

struct AccountRow: View {
  let account: Account

  var body: some View {
    HStack(spacing: 12) {
      Avatar(account: account, size: 40)
      VStack(alignment: .leading) {
        Text(account.name).font(.subheadline.bold())
        Text("@\(account.acct)").font(.footnote).foregroundStyle(.secondary)
      }
    }
  }
}
