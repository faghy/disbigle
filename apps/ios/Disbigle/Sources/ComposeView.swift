import DisbigleKit
import PhotosUI
import SwiftUI

/** Writing a post, a reply or a direct message, or editing one of your posts. */
struct ComposeView: View {
  @Environment(AppModel.self) private var model
  @Environment(\.dismiss) private var dismiss
  let target: ComposeTarget

  @State private var text = ""
  /** Where the cursor is, for the formatting buttons. */
  @State private var selection = NSRange(location: 0, length: 0)
  @State private var previewing = false
  @State private var visibility: DisbigleKit.Visibility = .public
  /** "Internet": public, and search engines may index it. */
  @State private var indexable = false
  @State private var aspectIds: Set<String> = []
  @State private var aspects: [AspectList] = []
  @State private var warning = ""
  @State private var warningOn = false
  @State private var sensitive = false
  @State private var media: [Attachment] = []
  @State private var picked: [PhotosPickerItem] = []
  @State private var choosingPhotos = false
  @State private var poll: PostDraft.PollDraft?
  @State private var sending = false
  @State private var loadingSource = false
  @State private var error: String?
  @FocusState private var textFocused: Bool
  /** Sent with every attempt, so a retry after a lost answer does not post twice. */
  @State private var idempotencyKey = UUID().uuidString
  /** Publish later, at `scheduledAt`. */
  @State private var scheduling = false
  @State private var scheduledAt = Date.now.addingTimeInterval(3600)
  /** The preview of the first link in the text. */
  @State private var linkCard: Card?

  /** An attachment being uploaded, or uploaded. */
  struct Attachment: Identifiable {
    let id = UUID()
    var preview: Image?
    var uploaded: MediaAttachment?
    var description = ""
    var failed: String?
  }

  private var maxCharacters: Int { model.instance?.maxCharacters ?? 5000 }
  private var maxMedia: Int { model.instance?.maxMediaAttachments ?? 4 }
  private var uploading: Bool { media.contains { $0.uploaded == nil && $0.failed == nil } }
  private var editing: Status? {
    if case .edit(let status) = target { return status }
    return nil
  }
  private var replyTo: Status? {
    if case .reply(let status) = target { return status }
    return nil
  }
  private var group: SocialGroup? {
    if case .group(let group) = target { return group }
    return nil
  }
  /** New posts (in a group too) can wait to be published. */
  private var canSchedule: Bool {
    switch target {
    case .new, .group: true
    default: false
    }
  }
  private var firstLink: String? { firstURL(in: text) }
  private var youtube: YouTubeLink? { firstLink.flatMap { YouTubeLink(url: $0) } }
  /** From 5 minutes to 90 days from now, as the server accepts. */
  private var scheduleRange: ClosedRange<Date> {
    Date.now.addingTimeInterval(6 * 60)...Date.now.addingTimeInterval(90 * 86_400)
  }
  private var canSend: Bool {
    let hasContent =
      !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !media.isEmpty || poll != nil
    return hasContent && text.count <= maxCharacters && !uploading && !sending
      && !media.contains { $0.failed != nil }
      && (poll.map { $0.options.allSatisfy { !$0.trimmingCharacters(in: .whitespaces).isEmpty } } ?? true)
  }

  var body: some View {
    NavigationStack {
      Form {
        if let group {
          Section {
            HStack(spacing: 10) {
              GroupAvatar(name: group.name, url: group.avatarUrl, size: 28)
              Text("In \(group.name)").font(.subheadline.weight(.semibold))
            }
          } footer: {
            if group.postApproval && !group.canModerate {
              Text("A moderator approves posts before they appear in the group.")
            }
          }
        }
        if let replyTo {
          Section {
            Text(RichText.plain(replyTo.content))
              .font(.footnote)
              .foregroundStyle(.secondary)
              .lineLimit(3)
          } header: {
            Text("Replying to \(replyTo.account.name)")
          }
        }
        if warningOn {
          TextField("Content warning", text: $warning)
        }
        Section {
          FormattingBar(previewing: $previewing) { format in
            let edit = applyFormat(
              format, to: text, selection: selection,
              placeholder: String(localized: "text"))
            text = edit.text
            selection = edit.selection
          }
          if previewing {
            PostPreview(text: text)
          } else {
            ZStack(alignment: .topLeading) {
              if text.isEmpty {
                Text(placeholder).foregroundStyle(.tertiary).padding(.top, 8).padding(.leading, 5)
              }
              MarkdownEditor(text: $text, selection: $selection, focusOnAppear: true)
                .frame(minHeight: 160)
                .disabled(loadingSource)
            }
          }
          HStack(spacing: 20) {
            attachmentButtons
            Spacer()
            Text("\(maxCharacters - text.count)")
              .font(.footnote.monospacedDigit())
              .foregroundStyle(text.count > maxCharacters ? .red : .secondary)
              .accessibilityLabel(Text("\(maxCharacters - text.count) characters left"))
          }
        }
        if media.isEmpty && poll == nil && !previewing { linkPreview }
        if !media.isEmpty { mediaSection }
        if poll != nil { pollSection }
        if editing == nil && replyTo == nil && group == nil { audienceSection }
        if let opening { openingSection(opening) }
        if canSchedule { scheduleSection }
        Section {
          Toggle("Content warning", isOn: $warningOn.animation())
          if !media.isEmpty { Toggle("Sensitive media", isOn: $sensitive) }
        }
        if let error {
          Section { Text(error).foregroundStyle(.red) }
        }
      }
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
          if sending {
            ProgressView()
          } else {
            Button(sendLabel) { Task { await send() } }
              .disabled(!canSend)
          }
        }
      }
      // Presented from the form, not from a button inside a row or the keyboard bar: those go
      // away while the picker is open and close it.
      .photosPicker(
        isPresented: $choosingPhotos, selection: $picked,
        maxSelectionCount: max(1, maxMedia - media.count), matching: .images)
      .onChange(of: picked) { _, items in
        guard !items.isEmpty else { return }
        picked = []
        for item in items { Task { await upload(item) } }
      }
      .task { await prepare() }
      // The preview of the first link, a moment after typing stops (YouTube gets its own card).
      .task(id: firstLink) {
        linkCard = nil
        guard let url = firstLink, youtube == nil, let client = model.client else { return }
        try? await Task.sleep(for: .milliseconds(800))
        guard !Task.isCancelled else { return }
        linkCard = try? await client.linkPreview(url)
      }
      .interactiveDismissDisabled(!text.isEmpty || !media.isEmpty)
    }
  }

  /** Photos and poll, always visible under the text (the editor is a UIKit view, so a SwiftUI
   * keyboard toolbar never shows up). */
  private var attachmentButtons: some View {
    HStack(spacing: 20) {
      Button {
        textFocused = false
        choosingPhotos = true
      } label: {
        Image(systemName: "photo")
      }
      .disabled(media.count >= maxMedia || poll != nil)
      .accessibilityLabel(Text("Add photos"))
      Button {
        poll = poll == nil ? .init(options: ["", ""], expiresIn: 86_400, multiple: false) : nil
      } label: {
        Image(systemName: poll == nil ? "chart.bar" : "chart.bar.fill")
      }
      .disabled(!media.isEmpty)
      .accessibilityLabel(Text(poll == nil ? LocalizedStringKey("Add a poll") : "Remove the poll"))
    }
    // Inside a Form row every button would fire on a tap anywhere in the row.
    .buttonStyle(.borderless)
    .font(.title3)
  }

  private var sendLabel: LocalizedStringKey {
    if editing != nil { return "Save" }
    return scheduling && canSchedule ? "Schedule" : "Post"
  }

  @ViewBuilder private var linkPreview: some View {
    if let youtube, let client = model.client {
      Section {
        YouTubeCardView(link: youtube, thumbnail: client.youtubeThumbnail(youtube.videoId))
      }
    } else if let linkCard {
      Section { LinkCardView(card: linkCard) }
    }
  }

  private var scheduleSection: some View {
    Section {
      Toggle("Publish later", isOn: $scheduling.animation())
      if scheduling {
        DatePicker("Publish on", selection: $scheduledAt, in: scheduleRange)
      }
    } footer: {
      if scheduling {
        Text("From 5 minutes to 90 days from now. Scheduled posts are in Settings → Scheduled posts.")
      }
    }
  }

  private var title: LocalizedStringKey {
    switch target {
    case .new, .group: "New post"
    case .message: "New message"
    case .reply: "Reply"
    case .edit: "Edit post"
    }
  }

  /** Who a post is for, as offered here: the visibilities, with "public" split in two. */
  enum Audience: Hashable {
    case internet, fediverse, unlisted, followers, direct
  }

  private var audience: Binding<Audience> {
    Binding(
      get: {
        switch visibility {
        case .public: indexable ? .internet : .fediverse
        case .unlisted: .unlisted
        case .private: .followers
        case .direct: .direct
        }
      },
      set: { choice in
        indexable = choice == .internet
        switch choice {
        case .internet, .fediverse: visibility = .public
        case .unlisted: visibility = .unlisted
        case .followers: visibility = .private
        case .direct: visibility = .direct
        }
      })
  }

  private var placeholder: LocalizedStringKey {
    visibility == .direct
      ? "Write @name@server to choose who gets the message" : "What's on your mind?"
  }

  private var mediaSection: some View {
    Section("Attachments") {
      ForEach($media) { $item in
        HStack(alignment: .top, spacing: 12) {
          ZStack {
            if let preview = item.preview {
              preview.resizable().scaledToFill()
            } else if let url = item.uploaded.flatMap({ URL(string: $0.previewUrl ?? $0.url) }) {
              AsyncImage(url: url) { $0.resizable().scaledToFill() } placeholder: { Color.secondary.opacity(0.2) }
            } else {
              Color.secondary.opacity(0.2)
            }
            if item.uploaded == nil && item.failed == nil { ProgressView() }
          }
          .frame(width: 72, height: 72)
          .clipShape(RoundedRectangle(cornerRadius: 8))
          VStack(alignment: .leading) {
            if let failed = item.failed {
              Text(failed).font(.footnote).foregroundStyle(.red)
            }
            TextField("Describe the image for people who can't see it", text: $item.description, axis: .vertical)
              .font(.footnote)
              .lineLimit(2...4)
          }
        }
      }
      .onDelete { media.remove(atOffsets: $0) }
    }
  }

  private var pollSection: some View {
    Section("Poll") {
      if let current = poll {
        ForEach(current.options.indices, id: \.self) { index in
          HStack {
            TextField(
              "Option \(index + 1)",
              text: Binding(
                get: { poll?.options[safe: index] ?? "" },
                set: { if poll?.options.indices.contains(index) == true { poll?.options[index] = String($0.prefix(100)) } }))
            if current.options.count > 2 {
              Button {
                poll?.options.remove(at: index)
              } label: {
                Image(systemName: "minus.circle.fill").foregroundStyle(.red)
              }
              .buttonStyle(.borderless)
              .accessibilityLabel(Text("Remove option \(index + 1)"))
            }
          }
        }
        if current.options.count < 6 {
          Button("Add option") { poll?.options.append("") }
        }
        Picker(
          "Ends in",
          selection: Binding(get: { poll?.expiresIn ?? 86_400 }, set: { poll?.expiresIn = $0 })
        ) {
          Text("5 minutes").tag(300)
          Text("1 hour").tag(3600)
          Text("6 hours").tag(21_600)
          Text("1 day").tag(86_400)
          Text("3 days").tag(259_200)
          Text("7 days").tag(604_800)
        }
        Toggle(
          "Several answers",
          isOn: Binding(get: { poll?.multiple ?? false }, set: { poll?.multiple = $0 }))
        if let editing, editing.poll != nil {
          Text("Changing the options or the kind of poll clears the votes cast so far.")
            .font(.footnote)
            .foregroundStyle(.secondary)
        }
      }
    }
  }

  /** The post being edited, when its audience can grow: not replies, messages and group posts. */
  private var opening: Status? {
    guard let editing, editing.inReplyToId == nil, editing.group == nil, editing.visibility != .direct
    else { return nil }
    return editing
  }

  /** The new audience of an edited post, when it changed. */
  private var openTo: DisbigleKit.Visibility? {
    guard let opening, visibility == .public || visibility == .unlisted,
      visibility != opening.visibility || indexable != (opening.indexable == true)
    else { return nil }
    return visibility
  }

  /** Editing: the audience the post has, and only wider ones. */
  private func openingSection(_ status: Status) -> some View {
    Section("Who can see it") {
      Picker("Visibility", selection: audience) {
        Label("Internet", systemImage: "globe").tag(Audience.internet)
        Label("Fediverse", systemImage: "point.3.connected.trianglepath.dotted").tag(Audience.fediverse)
        if status.visibility != .public {
          Label("Everyone, not in timelines", systemImage: "lock.open").tag(Audience.unlisted)
        }
        // The API shows aspects as followers: the name covers both.
        if status.visibility == .private {
          Label("Followers or aspects only", systemImage: "lock").tag(Audience.followers)
        }
      }
      if visibility != status.visibility {
        Text(
          status.visibility == .unlisted
            ? LocalizedStringKey("Once saved, you can't go back.")
            : "Once saved, you can't go back. Replies and names of likes so far stay private. People who already got the post on other servers may still see it as private."
        )
        .font(.footnote)
        .foregroundStyle(.secondary)
      }
    }
  }

  private var audienceSection: some View {
    Section("Who can see it") {
      Picker("Visibility", selection: audience) {
        Label("Internet", systemImage: "globe").tag(Audience.internet)
        Label("Fediverse", systemImage: "point.3.connected.trianglepath.dotted").tag(Audience.fediverse)
        Label("Everyone, not in timelines", systemImage: "lock.open").tag(Audience.unlisted)
        Label("Followers", systemImage: "lock").tag(Audience.followers)
        Label("Only people mentioned", systemImage: "at").tag(Audience.direct)
      }
      .disabled(!aspectIds.isEmpty)
      if aspectIds.isEmpty && visibility == .public {
        Text(
          indexable
            ? "Anyone on the web, Google and other search engines included."
            : "The whole fediverse; not shown on search engines."
        )
        .font(.footnote)
        .foregroundStyle(.secondary)
      }
      if !aspects.isEmpty && visibility != .direct {
        ForEach(aspects) { aspect in
          Toggle(
            aspect.title,
            isOn: Binding(
              get: { aspectIds.contains(aspect.id) },
              set: { on in
                if on { aspectIds.insert(aspect.id) } else { aspectIds.remove(aspect.id) }
              }))
        }
        Text("Choosing aspects shares the post with their members only.")
          .font(.footnote)
          .foregroundStyle(.secondary)
      }
    }
  }

  // MARK: Actions

  private func prepare() async {
    guard let client = model.client else { return }
    switch target {
    case .group:
      sensitive = model.preferences.sensitiveMedia
      textFocused = true
    case .new:
      visibility = model.preferences.defaultVisibility
      sensitive = model.preferences.sensitiveMedia
      aspects = (try? await client.aspects()) ?? []
      textFocused = true
    case .message(let account):
      visibility = .direct
      sensitive = model.preferences.sensitiveMedia
      text = account.map { "@\($0.acct) " } ?? ""
      textFocused = true
    case .reply(let status):
      // Replies to private posts stay private; mention whoever is in the conversation.
      visibility = status.visibility == .public ? .public : status.visibility
      let names = ([status.account] + []).map(\.acct) + status.mentions.map(\.acct)
      let others = Set(names).subtracting([model.me?.acct ?? ""])
      text = others.sorted().map { "@\($0) " }.joined()
      textFocused = true
    case .edit(let status):
      loadingSource = true
      defer { loadingSource = false }
      text = (try? await client.source(of: status.id)) ?? RichText.plain(status.content)
      warning = status.spoilerText
      warningOn = !status.spoilerText.isEmpty
      sensitive = status.sensitive
      visibility = status.visibility
      indexable = status.indexable == true
      media = status.mediaAttachments.map {
        Attachment(uploaded: $0, description: $0.description ?? "")
      }
      // The API wants the poll with every edit: the time left keeps the closing time where it is.
      poll = status.poll.map {
        let left = Int(($0.expiresAt ?? .now).timeIntervalSinceNow)
        return .init(
          options: $0.options.map(\.title), expiresIn: min(max(left, 300), 30 * 86_400),
          multiple: $0.multiple)
      }
      textFocused = true
    }
  }

  private func upload(_ item: PhotosPickerItem) async {
    guard let client = model.client else { return }
    var attachment = Attachment()
    let id = attachment.id
    guard let data = try? await item.loadTransferable(type: Data.self),
      let image = UIImage(data: data)
    else {
      attachment.failed = String(localized: "This image can't be read.")
      media.append(attachment)
      return
    }
    attachment.preview = Image(uiImage: image)
    media.append(attachment)
    // An animation goes out as it is, or it would stop moving (the server strips its metadata).
    // Otherwise JPEG: it travels everywhere (HEIC does not), and drops the location metadata.
    let animated = animatedImageType(data)
    let file = animated == nil ? image.jpegData(compressionQuality: 0.85) ?? data : data
    let filename = animated.map { $0 == .gif ? "animation.gif" : "animation.webp" } ?? "photo.jpg"
    let mimeType = animated.map { $0 == .gif ? "image/gif" : "image/webp" } ?? "image/jpeg"
    do {
      let uploaded = try await client.upload(file, filename: filename, mimeType: mimeType)
      if let index = media.firstIndex(where: { $0.id == id }) { media[index].uploaded = uploaded }
    } catch {
      if let index = media.firstIndex(where: { $0.id == id }) {
        media[index].failed = error.localizedDescription
      }
    }
  }

  private func send() async {
    guard let client = model.client, canSend else { return }
    sending = true
    error = nil
    defer { sending = false }
    do {
      // Alt text first, so the post never goes out without it.
      for item in media {
        if let uploaded = item.uploaded, item.description != (uploaded.description ?? "") {
          try await client.perform(
            "PUT", "api/v1/media/\(uploaded.id)",
            body: .json(["description": .string(item.description)]))
        }
      }
      var draft = PostDraft(
        text: text,
        visibility: visibility,
        spoilerText: warningOn ? warning.trimmingCharacters(in: .whitespaces) : "",
        sensitive: sensitive && !media.isEmpty,
        inReplyToId: replyTo?.id,
        mediaIds: media.compactMap { $0.uploaded?.id },
        poll: poll.map { .init(options: $0.options.map { $0.trimmingCharacters(in: .whitespaces) }, expiresIn: $0.expiresIn, multiple: $0.multiple) },
        aspectIds: visibility == .direct ? [] : Array(aspectIds),
        indexable: indexable && visibility == .public && aspectIds.isEmpty && group == nil,
        groupId: group?.id)
      draft.openTo = openTo
      if scheduling && canSchedule {
        let post = try await client.schedule(draft, at: scheduledAt, idempotencyKey: idempotencyKey)
        model.scheduled(post)
        dismiss()
        return
      }
      let saved =
        if let editing {
          try await client.edit(editing.id, draft)
        } else {
          try await client.publish(draft, idempotencyKey: idempotencyKey)
        }
      model.saved(saved)
      dismiss()
    } catch {
      self.error = error.localizedDescription
    }
  }
}

extension Array {
  subscript(safe index: Int) -> Element? {
    indices.contains(index) ? self[index] : nil
  }
}
