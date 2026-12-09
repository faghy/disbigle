import DisbigleKit
import SwiftUI

/** Your groups, the invitations and requests waiting, and groups to find. */
struct GroupsScreen: View {
  @Environment(AppModel.self) private var model
  @Environment(Router.self) private var router
  @State private var mine: [SocialGroup]?
  @State private var invited: [SocialGroup] = []
  @State private var requested: [SocialGroup] = []
  @State private var discover: [SocialGroup] = []
  @State private var query = ""
  @State private var error: String?
  @State private var creating = false

  var body: some View {
    List {
      if !invited.isEmpty {
        Section("Invitations") {
          ForEach(invited) { group in groupLink(group) }
        }
      }
      Section("Your groups") {
        if let mine, mine.isEmpty {
          Text("You're not in any group yet. Join one below or create your own.")
            .foregroundStyle(.secondary)
        }
        ForEach(mine ?? []) { group in groupLink(group) }
      }
      if !requested.isEmpty {
        Section("Requests sent") {
          ForEach(requested) { group in groupLink(group) }
        }
      }
      Section("Find groups") {
        ForEach(discover.filter { found in !(mine ?? []).contains { $0.id == found.id } }) { group in
          groupLink(group)
        }
        ListFooter(
          loading: mine == nil && error == nil, error: error, empty: discover.isEmpty,
          emptyText: query.isEmpty ? "No groups yet. Create the first one!" : "No groups match."
        ) { Task { await load() } }
      }
    }
    .navigationTitle("Groups")
    .searchable(text: $query, prompt: Text("Search groups"))
    .onSubmit(of: .search) { Task { await search() } }
    .onChange(of: query) { _, text in
      if text.isEmpty { Task { await search() } }
    }
    .toolbar {
      ToolbarItem(placement: .primaryAction) {
        Button {
          creating = true
        } label: {
          Label("Create group", systemImage: "plus")
        }
      }
    }
    .sheet(isPresented: $creating) {
      CreateGroupSheet { group in
        mine = (mine ?? []) + [group]
        router.go(.group(group.id))
      }
    }
    .refreshable { await load() }
    .task { if mine == nil { await load() } }
  }

  private func groupLink(_ group: SocialGroup) -> some View {
    Button {
      router.go(.group(group.id))
    } label: {
      GroupRow(group: group)
    }
    .buttonStyle(.plain)
  }

  private func load() async {
    guard let client = model.client else { return }
    error = nil
    do {
      async let mineList = client.groups(.mine)
      async let invitedList = client.groups(.invited)
      async let requestedList = client.groups(.requested)
      async let discoverList = client.groups(.discover, matching: query)
      let loaded = try await (mineList, invitedList, requestedList, discoverList)
      mine = loaded.0
      invited = loaded.1
      requested = loaded.2
      discover = loaded.3
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func search() async {
    guard let client = model.client else { return }
    do {
      discover = try await client.groups(.discover, matching: query.trimmingCharacters(in: .whitespaces))
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }
}

struct GroupRow: View {
  let group: SocialGroup

  var body: some View {
    HStack(spacing: 12) {
      GroupAvatar(name: group.name, url: group.avatarUrl, size: 44)
      VStack(alignment: .leading, spacing: 2) {
        Text(group.name).font(.subheadline.bold()).lineLimit(1)
        HStack(spacing: 4) {
          PrivacyLabel(privacy: group.privacy)
          Text("·")
          Text("Members: \(group.membersCount)")
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
        .lineLimit(1)
      }
      Spacer(minLength: 0)
      if group.isInvited {
        Text("Invited").font(.footnote).foregroundStyle(Color.brand)
      } else if group.hasRequested {
        Image(systemName: "clock").foregroundStyle(.secondary).accessibilityLabel(Text("Request sent"))
      }
    }
    .contentShape(Rectangle())
  }
}

struct PrivacyLabel: View {
  let privacy: GroupPrivacy

  var body: some View {
    switch privacy {
    case .public: Label("Public group", systemImage: "globe").labelStyle(.titleOnly)
    case .private: Label("Private group", systemImage: "lock").labelStyle(.titleOnly)
    case .secret: Label("Secret group", systemImage: "eye.slash").labelStyle(.titleOnly)
    }
  }
}

/** A group's picture, or its initials on a colour of its own. */
struct GroupAvatar: View {
  let name: String
  let url: String?
  var size: CGFloat = 44

  var body: some View {
    Group {
      if let url = url.flatMap(URL.init(string:)) {
        AsyncImage(url: url) { phase in
          if let image = phase.image { image.resizable().scaledToFill() } else { initials }
        }
      } else {
        initials
      }
    }
    .frame(width: size, height: size)
    .clipShape(RoundedRectangle(cornerRadius: size * 0.22, style: .continuous))
    .accessibilityHidden(true)
  }

  private var initials: some View {
    let sum = name.unicodeScalars.reduce(0) { $0 + Int($1.value) }
    let words = name.split(separator: " ").prefix(2)
    return ZStack {
      Color(hue: Double(sum % 360) / 360, saturation: 0.4, brightness: 0.8)
      Image(systemName: "person.3.fill")
        .font(.system(size: size * 0.32))
        .foregroundStyle(.white.opacity(0.35))
      Text(words.compactMap(\.first).map { String($0).uppercased() }.joined())
        .font(.system(size: size * 0.36, weight: .semibold, design: .rounded))
        .foregroundStyle(.white)
    }
  }
}

/** One group: what it is about, joining or leaving, and its posts. */
struct GroupScreen: View {
  @Environment(AppModel.self) private var model
  @Environment(Router.self) private var router
  /** Id or handle. */
  let id: String
  @State private var group: SocialGroup?
  @State private var list: PagedList<Status>?
  @State private var error: String?
  @State private var busy = false
  @State private var confirmLeave = false
  @State private var web: URL?

  var body: some View {
    Group {
      if let group {
        List {
          Section { header(group) }
          if group.canModerate { moderation(group) }
          posts(group)
        }
        .listStyle(.plain)
        .refreshable { await load() }
      } else if let error {
        VStack(spacing: 8) {
          Text(error).foregroundStyle(.secondary).multilineTextAlignment(.center)
          Button("Try again") { Task { await load() } }
        }
        .padding()
      } else {
        ProgressView()
      }
    }
    .navigationTitle(group?.name ?? String(localized: "Group"))
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if let group {
        if group.isMember {
          ToolbarItem(placement: .primaryAction) {
            Button {
              model.composing = .group(group)
            } label: {
              Label("New post", systemImage: "square.and.pencil")
            }
          }
        }
        ToolbarItem(placement: .secondaryAction) {
          Button {
            web = model.session?.server.appending(path: "groups/\(group.handle)")
          } label: {
            Label("Manage on the web", systemImage: "safari")
          }
        }
      }
    }
    .confirmationDialog(
      "Leave \(group?.name ?? "")?", isPresented: $confirmLeave, titleVisibility: .visible
    ) {
      Button("Leave the group", role: .destructive) { Task { await leave() } }
    } message: {
      if group?.privacy != .public {
        Text("You won't see this group's posts any more, unless you join again.")
      }
    }
    .sheet(item: $web, onDismiss: { Task { await load() } }) { url in
      SafariView(url: url).ignoresSafeArea()
    }
    .task { if group == nil { await load() } }
    .onChange(of: model.lastSaved) { _, saved in
      guard let saved, saved.group?.id == group?.id else { return }
      list?.prepend(saved)
    }
  }

  private func header(_ group: SocialGroup) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      if let header = group.headerUrl.flatMap(URL.init(string:)) {
        AsyncImage(url: header) { $0.resizable().scaledToFill() } placeholder: {
          Color(.secondarySystemBackground)
        }
        .frame(height: 120)
        .frame(maxWidth: .infinity)
        .clipShape(RoundedRectangle(cornerRadius: 12))
      }
      HStack(spacing: 12) {
        GroupAvatar(name: group.name, url: group.avatarUrl, size: 56)
        VStack(alignment: .leading, spacing: 2) {
          Text(group.name).font(.title3.bold())
          Text(verbatim: group.handle.contains("@") ? "@\(group.handle)" : "@\(group.handle)@\(model.session?.server.host() ?? "")")
            .font(.footnote)
            .foregroundStyle(.secondary)
            .lineLimit(1)
          HStack(spacing: 4) {
            PrivacyLabel(privacy: group.privacy)
            Text("·")
            Text("Members: \(group.membersCount)")
          }
          .font(.footnote)
          .foregroundStyle(.secondary)
        }
      }
      if !group.description.isEmpty {
        Text(group.description).font(.subheadline)
      }
      membershipButtons(group)
    }
    .padding(.vertical, 4)
    .listRowSeparator(.hidden)
  }

  @ViewBuilder
  private func membershipButtons(_ group: SocialGroup) -> some View {
    HStack {
      if group.isInvited {
        Button("Accept") { Task { await join() } }.buttonStyle(.borderedProminent)
        Button("Decline") { Task { await leave() } }.buttonStyle(.bordered)
      } else if group.hasRequested {
        Text("Request sent: a moderator will see it.")
          .font(.footnote)
          .foregroundStyle(.secondary)
        Spacer()
        Button("Withdraw the request") { Task { await leave() } }.buttonStyle(.bordered)
      } else if group.isMember {
        Button("Leave the group") { confirmLeave = true }.buttonStyle(.bordered)
      } else {
        Button(group.joinNeedsApproval ? LocalizedStringKey("Ask to join") : "Join the group") {
          Task { await join() }
        }
        .buttonStyle(.borderedProminent)
      }
      if busy { ProgressView() }
    }
    .disabled(busy)
    .controlSize(.small)
  }

  private func moderation(_ group: SocialGroup) -> some View {
    Section {
      NavigationLink {
        GroupRequestsScreen(group: group) { Task { await load() } }
      } label: {
        HStack {
          Label("Join requests", systemImage: "person.badge.clock")
          Spacer()
          if let count = group.requestsCount, count > 0 {
            Text(count, format: .number).foregroundStyle(.secondary)
          }
        }
      }
      if let pending = group.pendingPostsCount, pending > 0 {
        Button {
          web = model.session?.server.appending(path: "groups/\(group.handle)")
        } label: {
          HStack {
            Label("Posts waiting for approval", systemImage: "tray")
            Spacer()
            Text(pending, format: .number).foregroundStyle(.secondary)
            Image(systemName: "arrow.up.forward.square").font(.footnote).foregroundStyle(.tertiary)
          }
        }
        .buttonStyle(.plain)
      }
    }
  }

  @ViewBuilder
  private func posts(_ group: SocialGroup) -> some View {
    if let list {
      ForEach(list.items) { status in
        StatusRow(status: status, onDelete: { list.remove(id: $0) })
          .task { await list.reached(status) }
      }
      ListFooter(
        loading: list.loading, error: list.error, empty: list.items.isEmpty,
        emptyText: "No posts yet. Start the conversation!"
      ) { Task { await list.loadMore() } }
    } else {
      Text("Only members see this group's posts. Ask to join to take part.")
        .foregroundStyle(.secondary)
        .padding(.vertical, 24)
        .listRowSeparator(.hidden)
    }
  }

  private func load() async {
    guard let client = model.client else { return }
    do {
      let loaded = try await client.group(id)
      group = loaded
      error = nil
      if loaded.privacy == .public || loaded.isMember {
        if list == nil {
          let groupId = loaded.id
          list = PagedList { try await client.groupTimeline(groupId, query: $0) }
        }
        await list?.refresh()
      } else {
        list = nil
      }
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func join() async {
    guard let client = model.client, let group else { return }
    busy = true
    defer { busy = false }
    do {
      _ = try await client.joinGroup(group.id)
      await load()
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func leave() async {
    guard let client = model.client, let group else { return }
    busy = true
    defer { busy = false }
    do {
      if let now = try await client.leaveGroup(group.id) {
        self.group = now
        if now.privacy != .public { list = nil }
      } else {
        // A secret group is gone from view once left.
        router.path.removeLast()
      }
    } catch {
      self.error = error.localizedDescription
    }
  }
}

/** People asking to join a group, for its moderators. */
struct GroupRequestsScreen: View {
  @Environment(AppModel.self) private var model
  @Environment(Router.self) private var router
  let group: SocialGroup
  let onChange: () -> Void
  @State private var requests: [GroupMember]?
  @State private var error: String?

  var body: some View {
    List {
      ForEach(requests ?? []) { request in
        HStack {
          Button {
            router.go(.account(request.account))
          } label: {
            AccountRow(account: request.account)
          }
          .buttonStyle(.plain)
          Spacer()
          Button {
            Task { await answer(request, approve: true) }
          } label: {
            Image(systemName: "checkmark")
          }
          .buttonStyle(.borderedProminent)
          .accessibilityLabel(Text("Approve"))
          Button {
            Task { await answer(request, approve: false) }
          } label: {
            Image(systemName: "xmark")
          }
          .buttonStyle(.bordered)
          .accessibilityLabel(Text("Decline"))
        }
      }
      ListFooter(
        loading: requests == nil && error == nil, error: error, empty: requests?.isEmpty == true,
        emptyText: "No requests waiting."
      ) { Task { await load() } }
    }
    .listStyle(.plain)
    .navigationTitle("Join requests")
    .refreshable { await load() }
    .task { if requests == nil { await load() } }
  }

  private func load() async {
    guard let client = model.client else { return }
    do {
      requests = try await client.groupMembers(group.id, state: .requested)
      error = nil
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func answer(_ request: GroupMember, approve: Bool) async {
    guard let client = model.client else { return }
    do {
      try await client.answerJoinRequest(in: group.id, from: request.account.id, approve: approve)
      requests?.removeAll { $0.id == request.id }
      onChange()
    } catch {
      self.error = error.localizedDescription
    }
  }
}

/** A new group: name, address, what it is about and who sees it. */
struct CreateGroupSheet: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  let onCreated: (SocialGroup) -> Void
  @State private var draft = GroupDraft()
  /** The address follows the name until changed by hand. */
  @State private var handleEdited = false
  @State private var saving = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("Name", text: $draft.name)
            .onChange(of: draft.name) { _, name in
              if !handleEdited { draft.handle = GroupDraft.handle(from: name) }
            }
          TextField(
            "Address",
            text: Binding(get: { draft.handle }, set: { draft.handle = $0; handleEdited = true })
          )
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
        } footer: {
          if !draft.handle.isEmpty && !GroupDraft.isValidHandle(draft.handle) {
            Text("Use 1 to 30 letters, digits or underscores.").foregroundStyle(.red)
          } else {
            Text("Letters, digits and underscores: the group will be at /groups/\(draft.handle).")
          }
        }
        Section("What is it about?") {
          TextField("Description", text: $draft.description, axis: .vertical)
            .lineLimit(3...8)
        }
        Section {
          Picker("Who can see it", selection: $draft.privacy) {
            Text("Public group").tag(GroupPrivacy.public)
            Text("Private group").tag(GroupPrivacy.private)
            Text("Secret group").tag(GroupPrivacy.secret)
          }
        } footer: {
          switch draft.privacy {
          case .public:
            Text("Anyone sees the posts and can join. People on Mastodon and other servers can follow it too.")
          case .private:
            Text("Anyone finds it, only members see the posts. Moderators approve who joins.")
          case .secret:
            Text("Only members find it and see its posts. People join by invitation.")
          }
        }
        if let error {
          Section { Text(error).foregroundStyle(.red) }
        }
      }
      .navigationTitle("New group")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
          if saving {
            ProgressView()
          } else {
            Button("Create") { Task { await create() } }
              .disabled(!draft.isValid)
          }
        }
      }
    }
  }

  private func create() async {
    guard let client = model.client else { return }
    saving = true
    defer { saving = false }
    do {
      let group = try await client.createGroup(draft)
      dismiss()
      onCreated(group)
    } catch {
      self.error = error.localizedDescription
    }
  }
}
