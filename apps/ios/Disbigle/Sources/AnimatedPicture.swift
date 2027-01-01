import DisbigleKit
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

/** The type of an animated GIF or WebP, nil for any other picture. */
func animatedImageType(_ data: Data) -> UTType? {
  guard let source = CGImageSourceCreateWithData(data as CFData, nil),
    CGImageSourceGetCount(source) > 1,
    let type = CGImageSourceGetType(source).flatMap({ UTType($0 as String) }),
    type == .gif || type == .webP
  else { return nil }
  return type
}

/**
 * A picture of a post. AsyncImage only draws the first frame, so files that may be animated (GIF
 * and WebP originals) are played here; the others stay with AsyncImage.
 */
struct PostPicture<Placeholder: View>: View {
  let item: MediaAttachment
  /** The small version, for lists. */
  var preview = false
  let contentMode: ContentMode
  @ViewBuilder let placeholder: () -> Placeholder

  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var frame: CGImage?

  private var url: URL? { URL(string: preview ? item.previewUrl ?? item.url : item.url) }

  private var mayMove: Bool {
    guard item.type == .image, let ext = URL(string: item.url)?.pathExtension.lowercased() else { return false }
    return ext == "gif" || ext == "webp"
  }

  var body: some View {
    if mayMove {
      Group {
        if let frame {
          Image(decorative: frame, scale: 1).resizable().aspectRatio(contentMode: contentMode)
        } else {
          placeholder()
        }
      }
      // Stops when the picture leaves the screen.
      .task(id: url) { await play() }
    } else {
      AsyncImage(url: url) { image in
        image.resizable().aspectRatio(contentMode: contentMode)
      } placeholder: {
        placeholder()
      }
    }
  }

  private func play() async {
    guard let url, let (data, _) = try? await URLSession.shared.data(from: url),
      let source = CGImageSourceCreateWithData(data as CFData, nil)
    else { return }
    let count = CGImageSourceGetCount(source)
    var index = 0
    while !Task.isCancelled {
      // Decoded one at a time, off the main thread: a long animation would not fit in memory.
      let current = index
      let (image, delay) = await Task.detached {
        (CGImageSourceCreateImageAtIndex(source, current, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary),
          Self.delay(source, current))
      }.value
      guard !Task.isCancelled else { return }
      if let image { frame = image }
      guard count > 1, !reduceMotion else { return }
      do { try await Task.sleep(for: .seconds(delay)) } catch { return }
      index = (index + 1) % count
    }
  }

  /** How long a frame stays; browsers also slow down the files that ask for (almost) no wait. */
  private nonisolated static func delay(_ source: CGImageSource, _ index: Int) -> Double {
    guard let all = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any] else { return 0.1 }
    let gif = all[kCGImagePropertyGIFDictionary] as? [CFString: Any]
    let webp = all[kCGImagePropertyWebPDictionary] as? [CFString: Any]
    let seconds = gif?[kCGImagePropertyGIFUnclampedDelayTime] as? Double
      ?? webp?[kCGImagePropertyWebPUnclampedDelayTime] as? Double ?? 0.1
    return seconds < 0.011 ? 0.1 : seconds
  }
}
