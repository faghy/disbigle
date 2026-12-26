package com.disbigle.app.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Reply
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckBox
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.PlayCircle
import androidx.compose.material.icons.filled.RadioButtonChecked
import androidx.compose.material.icons.outlined.AlternateEmail
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.CheckBoxOutlineBlank
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.LockOpen
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material.icons.outlined.Repeat
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Tag
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil3.compose.AsyncImage
import com.disbigle.app.ComposeTarget
import com.disbigle.app.R
import com.disbigle.kit.MediaAttachment
import com.disbigle.kit.Poll
import com.disbigle.kit.RichText
import com.disbigle.kit.Status
import com.disbigle.kit.StatusAction
import com.disbigle.kit.Visibility
import com.disbigle.kit.act
import com.disbigle.kit.delete
import com.disbigle.kit.hide
import com.disbigle.kit.hideTag
import com.disbigle.kit.status
import com.disbigle.kit.translate
import com.disbigle.kit.unhide
import com.disbigle.kit.unhideTag
import com.disbigle.kit.vote
import com.disbigle.kit.webLinks
import com.disbigle.kit.youtubeThumbnail
import java.text.DateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.launch

/** What was just hidden in place of a post, to say so and offer to undo it. */
private sealed interface HiddenNote {
  data object Post : HiddenNote
  data class Tag(val id: String, val name: String, val accountName: String) : HiddenNote
}

/** One post in a list: tap to open its thread. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun StatusRow(
  status: Status,
  nav: Nav,
  onDelete: (String) -> Unit = {},
  /** The post at the top of a thread: larger text, full date, no tap target. */
  focused: Boolean = false,
  modifier: Modifier = Modifier,
) {
  val model = LocalApp.current
  val context = LocalContext.current
  val scope = rememberCoroutineScope()
  // The shown post as changed by actions here (likes, edits), until the list reloads it.
  var updated by remember(status) { mutableStateOf<Status?>(null) }
  val shown = updated ?: status.shown
  val isMine = model.me?.id == shown.account.id
  var revealed by remember { mutableStateOf(false) }
  var confirmDelete by remember { mutableStateOf(false) }
  var confirmReshare by remember { mutableStateOf(false) }
  var reshareBlocked by remember { mutableStateOf(false) }
  var actionError by remember { mutableStateOf<String?>(null) }
  var interactions by remember { mutableStateOf<InteractionTab?>(null) }
  var hidden by remember(status.id) { mutableStateOf<HiddenNote?>(null) }
  var reporting by remember { mutableStateOf(false) }
  val linkColor = MaterialTheme.colorScheme.primary
  val appLocale = LocalConfiguration.current.locales[0]
  val translator = rememberTranslator(shown, isMine)
  val canTranslate = translator.canTranslate
  val translation = translator.translation

  fun act(action: StatusAction) {
    val client = model.client ?: return
    scope.launch {
      try {
        // A reshare comes back wrapped in the new reblog: keep the original.
        updated = client.act(action, shown.id).shown
      } catch (e: Exception) {
        actionError = context.messageOf(e)
      }
    }
  }

  fun hiding(block: suspend () -> Unit) {
    scope.launch {
      try {
        block()
      } catch (e: Exception) {
        actionError = context.messageOf(e)
      }
    }
  }

  hidden?.let { note ->
    HiddenPlaceholder(note, modifier) {
      val client = model.client ?: return@HiddenPlaceholder
      hiding {
        when (note) {
          HiddenNote.Post -> client.unhide(shown.id)
          is HiddenNote.Tag -> client.unhideTag(note.id)
        }
        hidden = null
      }
    }
    actionError?.let { message ->
      AlertDialog(
        onDismissRequest = { actionError = null },
        title = { Text(stringResource(R.string.something_went_wrong)) },
        text = { Text(message) },
        confirmButton = { TextButton(onClick = { actionError = null }) { Text(stringResource(R.string.ok)) } },
      )
    }
    return
  }

  Column(
    modifier
      .fillMaxWidth()
      .then(
        if (focused) {
          Modifier.background(MaterialTheme.colorScheme.primary.copy(alpha = 0.05f))
        } else {
          // A long press copies the text (#36); in the thread the text itself is selectable.
          Modifier.combinedClickable(
            onClick = { nav.status(shown) },
            onLongClick = { copyText(context, RichText.plain(translation?.content ?: shown.content)) },
          )
        },
      )
      .padding(horizontal = 16.dp, vertical = 10.dp),
    verticalArrangement = Arrangement.spacedBy(6.dp),
  ) {
    if (status.reblog != null) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(start = 32.dp)) {
        Icon(Icons.Outlined.Repeat, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(stringResource(R.string.reshared_by, status.account.name), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
      }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
      Box(
        Modifier.clip(RoundedCornerShape(12.dp)).clickable { nav.account(shown.account) }
          .semantics { contentDescription = context.getString(R.string.profile_of, shown.account.name) },
      ) { Avatar(shown.account, 44.dp) }
      Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
          Text(shown.account.name, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
          Text("@${shown.account.acct}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
          Spacer(Modifier.weight(0.01f))
          VisibilityIcon(shown.visibility, shown.indexable == true)
          Text(relative(shown.created), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        }
        GroupLabel(shown, nav)
        if (shown.spoilerText.isNotEmpty()) {
          Text(translation?.spoilerText?.takeIf { it.isNotEmpty() } ?: shown.spoilerText, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
          OutlinedButton(onClick = { revealed = !revealed }) {
            Text(stringResource(if (revealed) R.string.show_less else R.string.show_more))
          }
        }
        if (shown.spoilerText.isEmpty() || revealed) {
          val content = translation?.content ?: shown.content
          val text = remember(content, linkColor) { richText(content, linkColor) { nav.link(shown, it, context) } }
          if (text.isNotEmpty()) {
            if (focused) {
              // Selectable, links still open with a tap (#36).
              androidx.compose.foundation.text.selection.SelectionContainer {
                Text(text, style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Normal))
              }
            } else {
              LongText(text, key = shown.id)
            }
          }
        }
        if (canTranslate) TranslationControls(translator)
        if (shown.mediaAttachments.isNotEmpty()) MediaGrid(shown.mediaAttachments, shown.sensitive)
        if (shown.mediaAttachments.isEmpty() && shown.poll == null) {
          // YouTube links get no server card (the web plays them in place): a thumbnail with ▶︎.
          val youtube = remember(shown.content) { com.disbigle.kit.firstYouTubeLink(shown.content) }
          val card = shown.card
          when {
            card != null -> LinkCard(card) { openInBrowser(context, card.url) }
            youtube != null -> YouTubeCard(youtube) { openInBrowser(context, youtube.url) }
          }
        }
        shown.poll?.let { poll ->
          PollView(poll) {
            scope.launch { model.client?.let { client -> runCatching { client.status(shown.id) }.getOrNull()?.let { updated = it } } }
          }
        }
        if (focused) {
          val date = DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(shown.created.toEpochMilli()))
          val edited = shown.edited?.let { " · " + stringResource(R.string.edited_ago, relative(it)) } ?: ""
          Text(date + edited, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
          // Its own weight: long counts on a small phone never push the menu out.
          Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            ActionButton(Icons.AutoMirrored.Outlined.Reply, shown.repliesCount, false, stringResource(R.string.reply)) {
              model.composing = ComposeTarget.Reply(shown)
            }
            // The counts open who liked and reshared the post (#37).
            // Only public and unlisted posts can be reshared (the server refuses the others): the
            // button says so, and asks before resharing, telling who will see it.
            val reshareable = shown.visibility == Visibility.PUBLIC || shown.visibility == Visibility.UNLISTED
            ActionButton(
              Icons.Outlined.Repeat, shown.reblogsCount, shown.reblogged == true, stringResource(R.string.reshare),
              dimmed = !reshareable && shown.reblogged != true,
              countLabel = pluralStringResource(R.plurals.reshares_count, shown.reblogsCount, shown.reblogsCount),
              onCountClick = { interactions = InteractionTab.RESHARES },
            ) {
              when {
                shown.reblogged == true -> act(StatusAction.UNREBLOG)
                reshareable -> confirmReshare = true
                else -> reshareBlocked = true
              }
            }
            ActionButton(
              if (shown.hearted) Icons.Filled.Favorite else Icons.Outlined.FavoriteBorder, shown.heartsCount,
              shown.hearted, stringResource(R.string.like),
              countLabel = pluralStringResource(R.plurals.likes_count, shown.heartsCount, shown.heartsCount),
              onCountClick = { interactions = InteractionTab.LIKES },
            ) { act(if (shown.hearted) StatusAction.UNFAVOURITE else StatusAction.FAVOURITE) }
            // A heart or a hug, one per person: choosing the other one replaces it (#41).
            shown.hugsCount?.let { hugs ->
              val hugged = shown.hugged == true
              ActionButton(
                null, hugs, hugged, stringResource(R.string.hug),
                countLabel = pluralStringResource(R.plurals.hugs_count, hugs, hugs),
                onCountClick = { interactions = InteractionTab.HUGS },
              ) { act(if (hugged) StatusAction.UNFAVOURITE else StatusAction.HUG) }
            }
            ActionButton(
              if (shown.bookmarked == true) Icons.Filled.Bookmark else Icons.Outlined.BookmarkBorder, null,
              shown.bookmarked == true, stringResource(R.string.bookmark),
            ) { act(if (shown.bookmarked == true) StatusAction.UNBOOKMARK else StatusAction.BOOKMARK) }
          }
          MoreMenu(
            shown, isMine, canHide = !isMine && !focused && model.me != null,
            onEdit = { model.composing = ComposeTarget.Edit(shown) }, onDelete = { confirmDelete = true },
            onHide = {
              val client = model.client ?: return@MoreMenu
              hiding { client.hide(shown.id); hidden = HiddenNote.Post }
            },
            onReport = { reporting = true },
            onHideTag = { tag ->
              val client = model.client ?: return@MoreMenu
              hiding { hidden = HiddenNote.Tag(client.hideTag(tag, shown.account.id).id, tag, shown.account.name) }
            },
          )
        }
      }
    }
  }

  if (confirmReshare) {
    AlertDialog(
      onDismissRequest = { confirmReshare = false },
      title = { Text(stringResource(R.string.reshare_question)) },
      text = {
        Text(stringResource(if (shown.visibility == Visibility.PUBLIC) R.string.reshare_public else R.string.reshare_unlisted))
      },
      confirmButton = {
        TextButton(onClick = { confirmReshare = false; act(StatusAction.REBLOG) }) { Text(stringResource(R.string.reshare)) }
      },
      dismissButton = { TextButton(onClick = { confirmReshare = false }) { Text(stringResource(R.string.cancel)) } },
    )
  }
  if (reshareBlocked) {
    AlertDialog(
      onDismissRequest = { reshareBlocked = false },
      title = { Text(stringResource(R.string.reshare_unavailable)) },
      text = { Text(stringResource(R.string.reshare_unavailable_text)) },
      confirmButton = { TextButton(onClick = { reshareBlocked = false }) { Text(stringResource(R.string.ok)) } },
    )
  }
  if (reporting) ReportDialog(shown.account, shown) { reporting = false }
  interactions?.let { tab ->
    InteractionsSheet(shown, tab, nav, onDismiss = { interactions = null })
  }
  if (confirmDelete) {
    AlertDialog(
      onDismissRequest = { confirmDelete = false },
      title = { Text(stringResource(R.string.delete_post_question)) },
      confirmButton = {
        TextButton(onClick = {
          confirmDelete = false
          val client = model.client ?: return@TextButton
          scope.launch {
            try {
              client.delete(shown.id)
              onDelete(status.id)
            } catch (e: Exception) {
              actionError = context.messageOf(e)
            }
          }
        }) { Text(stringResource(R.string.delete), color = MaterialTheme.colorScheme.error) }
      },
      dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text(stringResource(R.string.cancel)) } },
    )
  }
  actionError?.let { message ->
    AlertDialog(
      onDismissRequest = { actionError = null },
      title = { Text(stringResource(R.string.something_went_wrong)) },
      text = { Text(message) },
      confirmButton = { TextButton(onClick = { actionError = null }) { Text(stringResource(R.string.ok)) } },
    )
  }
}

/** Puts a post's text on the clipboard and says so. */
fun copyText(context: android.content.Context, text: String) {
  if (text.isBlank()) return
  context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("text", text))
  android.widget.Toast.makeText(context, R.string.text_copied, android.widget.Toast.LENGTH_SHORT).show()
}

/** Puts a link on the clipboard and says so. */
fun copyLink(context: android.content.Context, url: String) {
  context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("link", url))
  android.widget.Toast.makeText(context, R.string.link_copied, android.widget.Toast.LENGTH_SHORT).show()
}

/** In place of a post just hidden: what will no longer be shown, and the way back. */
@Composable
private fun HiddenPlaceholder(note: HiddenNote, modifier: Modifier, onUndo: () -> Unit) {
  Row(
    modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Icon(Icons.Outlined.VisibilityOff, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    Text(
      when (note) {
        HiddenNote.Post -> stringResource(R.string.hidden_post)
        is HiddenNote.Tag -> stringResource(R.string.hidden_tag_from, note.accountName, note.name)
      },
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      modifier = Modifier.weight(1f),
    )
    TextButton(onClick = onUndo) { Text(stringResource(R.string.undo)) }
  }
}

/** The post has words to translate, besides mentions, hashtags, links and emoji. */
internal fun hasWords(html: String): Boolean =
  RichText.plain(html)
    .replace(Regex("https?://\\S+"), " ")
    .replace(Regex("[@#][\\p{L}\\p{N}_.@-]+"), " ")
    .any { it.isLetter() }

/** A post's translation: whether it can be translated, the shown translation and the action. */
class Translator(
  val canTranslate: Boolean,
  val translation: com.disbigle.kit.Translation?,
  val translatedFrom: String?,
  val translating: Boolean,
  val error: String?,
  val translate: () -> Unit,
  val showOriginal: () -> Unit,
)

/** Offered for other people's posts and messages in another language the server can translate. */
@Composable
fun rememberTranslator(shown: Status, isMine: Boolean): Translator {
  val model = LocalApp.current
  val context = LocalContext.current
  val scope = rememberCoroutineScope()
  val appLocale = LocalConfiguration.current.locales[0]
  val source = shown.baseLanguage
  val target = appLocale.language
  val languages = model.translationLanguages
  // A post whose language is unknown can be tried too: the server recognises it, and says so
  // when it is already the reader's. Nothing to translate without words (emoji, links, mentions).
  val canTranslate = !isMine && model.instance?.translationEnabled == true && languages != null &&
    hasWords(shown.content) &&
    if (source == null) languages.values.any { target in it }
    else source != target && languages[source]?.contains(target) == true
  val translation = model.translations[shown.id]?.takeIf { canTranslate && model.showingOriginal[shown.id] != true }
  var translating by remember(shown.id) { mutableStateOf(false) }
  var translateError by remember(shown.id) { mutableStateOf<String?>(null) }
  return Translator(
    canTranslate = canTranslate,
    translation = translation,
    translatedFrom = translation?.let { languageName(it.detectedSourceLanguage.ifEmpty { source ?: "" }, appLocale) },
    translating = translating,
    error = translateError,
    translate = translate@{
      if (model.translations.containsKey(shown.id)) {
        model.showingOriginal.remove(shown.id)
        return@translate
      }
      val client = model.client ?: return@translate
      translating = true
      translateError = null
      scope.launch {
        try {
          model.translations[shown.id] = client.translate(shown.id, appLocale.language)
        } catch (e: Exception) {
          translateError = context.getString(R.string.translation_unavailable)
        } finally {
          translating = false
        }
      }
    },
    showOriginal = { model.showingOriginal[shown.id] = true },
  )
}

/** "Translate", or "Translated from …" with "Show original". */
@Composable
fun TranslationControls(translator: Translator) = TranslationLine(
  translator.translating, translator.translatedFrom, translator.error,
  onTranslate = translator.translate, onShowOriginal = translator.showOriginal,
)

@Composable
private fun TranslationLine(translating: Boolean, translatedFrom: String?, error: String?, onTranslate: () -> Unit, onShowOriginal: () -> Unit) {
  val muted = MaterialTheme.colorScheme.onSurfaceVariant
  @Composable
  fun Link(label: String, onClick: () -> Unit) = Text(
    label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary,
    modifier = Modifier.clip(RoundedCornerShape(6.dp)).clickable(role = Role.Button, onClick = onClick).padding(vertical = 4.dp),
  )

  Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    when {
      translating -> Text(stringResource(R.string.translating), style = MaterialTheme.typography.labelLarge, color = muted, modifier = Modifier.padding(vertical = 4.dp))
      translatedFrom != null -> {
        Text(stringResource(R.string.translated_from, translatedFrom), style = MaterialTheme.typography.bodySmall, color = muted, modifier = Modifier.weight(1f, fill = false))
        Link(stringResource(R.string.show_original), onShowOriginal)
      }
      else -> Link(stringResource(R.string.translate), onTranslate)
    }
  }
  error?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
}

/** A language's name in the app's language ("German" for "de"). */
private fun languageName(code: String, locale: Locale): String =
  Locale.forLanguageTag(code).getDisplayLanguage(locale).ifEmpty { code }

@Composable
private fun MoreMenu(
  status: Status, isMine: Boolean, canHide: Boolean,
  onEdit: () -> Unit, onDelete: () -> Unit, onHide: () -> Unit, onHideTag: (String) -> Unit,
  onReport: () -> Unit = {},
) {
  val context = LocalContext.current
  var open by remember { mutableStateOf(false) }
  Box {
    IconButton(onClick = { open = true }, modifier = Modifier.width(36.dp)) {
      Icon(Icons.Filled.MoreHoriz, stringResource(R.string.more_actions), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
      status.url?.let { url ->
        DropdownMenuItem(
          text = { Text(stringResource(R.string.share)) },
          leadingIcon = { Icon(Icons.Outlined.Share, null) },
          onClick = {
            open = false
            val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url)
            context.startActivity(Intent.createChooser(send, null))
          },
        )
        DropdownMenuItem(
          text = { Text(stringResource(R.string.copy_post_link)) },
          leadingIcon = { Icon(Icons.Outlined.Link, null) },
          onClick = { open = false; copyLink(context, url) },
        )
      }
      // The text, and the links written in the post (#36).
      val plain = remember(status.content) { RichText.plain(status.content) }
      if (plain.isNotBlank()) {
        DropdownMenuItem(
          text = { Text(stringResource(R.string.copy_text)) },
          leadingIcon = { Icon(Icons.Outlined.ContentCopy, null) },
          onClick = { open = false; copyText(context, plain) },
        )
      }
      for (link in remember(status.id, status.content) { status.webLinks().take(3) }) {
        val host = remember(link) { runCatching { java.net.URI(link).host?.removePrefix("www.") }.getOrNull() ?: link }
        DropdownMenuItem(
          text = { Text(stringResource(R.string.copy_web_link, host), maxLines = 1, overflow = TextOverflow.Ellipsis) },
          leadingIcon = { Icon(Icons.Outlined.Link, null) },
          onClick = { open = false; copyLink(context, link) },
        )
      }
      if (canHide) {
        DropdownMenuItem(
          text = { Text(stringResource(R.string.hide_post)) },
          leadingIcon = { Icon(Icons.Outlined.VisibilityOff, null) },
          onClick = { open = false; onHide() },
        )
        // A hashtag from this person only; everyone's is hidden from the hashtag's page.
        for (tag in status.tags.map { it.name.lowercase() }.distinct().take(3)) {
          DropdownMenuItem(
            text = { Text(stringResource(R.string.hide_tag_from, tag, status.account.name)) },
            leadingIcon = { Icon(Icons.Outlined.Tag, null) },
            onClick = { open = false; onHideTag(tag) },
          )
        }
      }
      if (!isMine && LocalApp.current.me != null) {
        DropdownMenuItem(
          text = { Text(stringResource(R.string.report_post), color = MaterialTheme.colorScheme.error) },
          leadingIcon = { Icon(Icons.Outlined.Flag, null, tint = MaterialTheme.colorScheme.error) },
          onClick = { open = false; onReport() },
        )
      }
      if (isMine) {
        DropdownMenuItem(text = { Text(stringResource(R.string.edit)) }, leadingIcon = { Icon(Icons.Outlined.Edit, null) }, onClick = { open = false; onEdit() })
        DropdownMenuItem(
          text = { Text(stringResource(R.string.delete), color = MaterialTheme.colorScheme.error) },
          leadingIcon = { Icon(Icons.Outlined.Delete, null, tint = MaterialTheme.colorScheme.error) },
          onClick = { open = false; onDelete() },
        )
      }
    }
  }
}

/**
 * An action of a post with its count. With `onCountClick` the count is a tap target of its own
 * (described by `countLabel`), and the icon alone does the action.
 */
@Composable
fun ActionButton(
  /** Null for the hug, drawn as an emoji. */
  icon: ImageVector?,
  count: Int?,
  active: Boolean,
  label: String,
  enabled: Boolean = true,
  /** Looks unavailable but still answers a tap (to explain why). */
  dimmed: Boolean = false,
  countLabel: String? = null,
  onCountClick: (() -> Unit)? = null,
  onClick: () -> Unit,
) {
  val color = when {
    !enabled || dimmed -> MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.38f)
    active -> MaterialTheme.colorScheme.primary
    else -> MaterialTheme.colorScheme.onSurfaceVariant
  }
  if (onCountClick != null && count != null && count > 0) {
    val shape = RoundedCornerShape(8.dp)
    Row(verticalAlignment = Alignment.CenterVertically) {
      Box(
        Modifier.clip(shape)
          .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
          .semantics { contentDescription = label; selected = active }
          .padding(start = 4.dp, end = 2.dp, top = 8.dp, bottom = 8.dp),
      ) { ActionIcon(icon, active, color) }
      Text(
        compact(count), style = MaterialTheme.typography.labelMedium,
        // Still readable when the action itself is unavailable (a reshare of a private post).
        color = if (enabled) color else MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.clip(shape)
          .clickable(role = Role.Button, onClick = onCountClick)
          .semantics { countLabel?.let { contentDescription = it } }
          .padding(start = 2.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
      )
    }
    return
  }
  Row(
    Modifier.clip(RoundedCornerShape(8.dp))
      .clickable(enabled = enabled, onClick = onClick)
      .semantics { contentDescription = label; selected = active }
      .padding(horizontal = 4.dp, vertical = 8.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(4.dp),
  ) {
    ActionIcon(icon, active, color)
    if (count != null && count > 0) Text(compact(count), style = MaterialTheme.typography.labelMedium, color = color)
  }
}

@Composable
private fun ActionIcon(icon: ImageVector?, active: Boolean, color: Color) {
  if (icon != null) Icon(icon, null, Modifier.size(20.dp), tint = color) else HugIcon(active, 20.dp)
}

/** The hug emoji, grey until it is given: an emoji can't be tinted like the other icons. */
@Composable
fun HugIcon(active: Boolean, size: Dp) {
  val grey = remember { Paint().apply { colorFilter = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(0f) }); alpha = 0.7f } }
  // The size of the other icons, whatever the text size of the phone.
  val fontSize = with(LocalDensity.current) { (size * 0.8f).toSp() }
  Box(
    Modifier.size(size).clearAndSetSemantics {}.drawWithContent {
      if (active) {
        drawContent()
      } else {
        drawIntoCanvas { canvas ->
          canvas.saveLayer(Rect(Offset.Zero, this.size), grey)
          drawContent()
          canvas.restore()
        }
      }
    },
    contentAlignment = Alignment.Center,
  ) { Text("🤗", fontSize = fontSize, lineHeight = fontSize, maxLines = 1, softWrap = false) }
}

@Composable
fun VisibilityIcon(visibility: Visibility, indexable: Boolean = false) {
  val (icon, label) = when (visibility) {
    Visibility.PUBLIC -> if (indexable) Icons.Outlined.Public to R.string.visibility_internet_icon else return
    Visibility.UNLISTED -> Icons.Outlined.LockOpen to R.string.visibility_unlisted
    Visibility.PRIVATE -> Icons.Outlined.Lock to R.string.visibility_private_icon
    Visibility.DIRECT -> Icons.Outlined.AlternateEmail to R.string.visibility_direct_icon
  }
  Icon(icon, stringResource(label), Modifier.size(14.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
}

/** Up to four attachments; sensitive ones stay hidden until tapped. */
@Composable
fun MediaGrid(media: List<MediaAttachment>, sensitive: Boolean) {
  var revealed by remember { mutableStateOf(false) }
  var viewing by remember { mutableStateOf<Int?>(null) }
  val hidden = sensitive && !revealed
  val shape = RoundedCornerShape(10.dp)

  @Composable
  fun Tile(index: Int, modifier: Modifier) {
    val item = media[index]
    Box(
      modifier.clip(shape).background(MaterialTheme.colorScheme.surfaceVariant)
        .clickable { if (hidden) revealed = true else viewing = index }
        .semantics { contentDescription = item.description?.takeIf { it.isNotEmpty() } ?: "" },
      contentAlignment = Alignment.Center,
    ) {
      AsyncImage(
        model = item.previewUrl ?: item.url, contentDescription = null, contentScale = ContentScale.Crop,
        modifier = Modifier.fillMaxSize().then(if (hidden) Modifier.blur(30.dp) else Modifier),
      )
      if (hidden) {
        Surface(shape = RoundedCornerShape(50), color = MaterialTheme.colorScheme.surface.copy(alpha = 0.85f)) {
          Row(Modifier.padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Icon(Icons.Outlined.VisibilityOff, null, Modifier.size(16.dp))
            Text(stringResource(R.string.sensitive_content), style = MaterialTheme.typography.labelMedium)
          }
        }
      } else if (item.isVideo) {
        Icon(Icons.Filled.PlayCircle, null, Modifier.size(48.dp), tint = Color.White)
      }
    }
  }

  if (media.size == 1) {
    // A box of known height: tall pictures are cropped to it, never drawn past it over the actions.
    BoxWithConstraints(Modifier.fillMaxWidth()) {
      val ratio = media[0].aspectRatio ?: 1.5f
      Tile(0, Modifier.fillMaxWidth().height((maxWidth / ratio).coerceIn(120.dp, 360.dp)))
    }
  } else {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
      for (row in media.indices.chunked(2)) {
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
          for (index in row) Tile(index, Modifier.weight(1f).aspectRatio(1f))
          if (row.size == 1) Spacer(Modifier.weight(1f))
        }
      }
    }
  }
  viewing?.let { start -> MediaViewer(media, start, onClose = { viewing = null }) }
}

/** Pictures full screen, swiping between them; `actions` draws a bar at the bottom for the page shown. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun MediaViewer(media: List<MediaAttachment>, start: Int, onClose: () -> Unit, actions: (@Composable (page: Int) -> Unit)? = null) {
  val context = LocalContext.current
  Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false)) {
    Box(Modifier.fillMaxSize().background(Color.Black)) {
      val pager = rememberPagerState(initialPage = start) { media.size }
      HorizontalPager(pager, Modifier.fillMaxSize()) { page ->
        val item = media[page]
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
          if (item.isVideo && item.type != "gifv") {
            Button(onClick = { openInBrowser(context, item.url) }) { Text(stringResource(R.string.open)) }
          } else {
            ZoomableImage(item.url, item.description)
          }
        }
      }
      CompositionLocalProvider(LocalContentColor provides Color.White) {
        IconButton(onClick = onClose, modifier = Modifier.align(Alignment.TopStart).padding(top = 32.dp, start = 8.dp)) {
          Icon(Icons.Filled.Close, stringResource(R.string.close))
        }
        IconButton(
          onClick = { media.getOrNull(pager.currentPage)?.let { saveMedia(context, it) } },
          modifier = Modifier.align(Alignment.TopEnd).padding(top = 32.dp, end = 8.dp),
        ) {
          Icon(Icons.Filled.Download, stringResource(R.string.save_picture))
        }
        if (actions != null) {
          Row(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color.Black.copy(alpha = 0.6f))
              .padding(start = 8.dp, end = 8.dp, top = 8.dp, bottom = 24.dp),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically,
          ) { actions(pager.currentPage) }
        }
      }
    }
  }
}

/**
 * Saves a picture (or video) to Pictures/Disbigle with the system downloader, whoever posted or
 * sent it. Android 9 would need the storage permission for that: there it opens in the browser.
 */
private fun saveMedia(context: android.content.Context, item: MediaAttachment) {
  if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.Q) {
    openInBrowser(context, item.url)
    return
  }
  val uri = android.net.Uri.parse(item.url)
  val last = uri.lastPathSegment.orEmpty()
  val name = if (Regex("""\.[A-Za-z0-9]{2,5}$""").containsMatchIn(last)) last else "disbigle-${System.currentTimeMillis()}.jpg"
  runCatching {
    val request = android.app.DownloadManager.Request(uri)
      .setTitle(name)
      .setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
      .setDestinationInExternalPublicDir(android.os.Environment.DIRECTORY_PICTURES, "Disbigle/$name")
    context.getSystemService(android.app.DownloadManager::class.java).enqueue(request)
  }.onSuccess {
    android.widget.Toast.makeText(context, R.string.saving_picture, android.widget.Toast.LENGTH_SHORT).show()
  }.onFailure {
    android.widget.Toast.makeText(context, R.string.save_picture_failed, android.widget.Toast.LENGTH_SHORT).show()
  }
}

/**
 * A picture that zooms with two fingers (up to 5×) and with a double tap; zoomed in, one finger
 * moves it around. At normal size, swipes still go to the pager (next or previous picture).
 */
@Composable
private fun ZoomableImage(url: String, description: String?) {
  var scale by remember(url) { mutableStateOf(1f) }
  var offset by remember(url) { mutableStateOf(androidx.compose.ui.geometry.Offset.Zero) }
  BoxWithConstraints(Modifier.fillMaxSize()) {
    val width = constraints.maxWidth.toFloat()
    val height = constraints.maxHeight.toFloat()
    fun clamp(value: androidx.compose.ui.geometry.Offset, zoom: Float) = androidx.compose.ui.geometry.Offset(
      value.x.coerceIn(-width * (zoom - 1) / 2, width * (zoom - 1) / 2),
      value.y.coerceIn(-height * (zoom - 1) / 2, height * (zoom - 1) / 2),
    )
    AsyncImage(
      model = url, contentDescription = description, contentScale = ContentScale.Fit,
      modifier = Modifier.fillMaxSize()
        .pointerInput(url) {
          detectTapGestures(onDoubleTap = { tap ->
            if (scale > 1f) {
              scale = 1f
              offset = androidx.compose.ui.geometry.Offset.Zero
            } else {
              scale = 2.5f
              val center = androidx.compose.ui.geometry.Offset(width / 2, height / 2)
              offset = clamp((center - tap) * (scale - 1), scale)
            }
          })
        }
        .pointerInput(url) {
          awaitEachGesture {
            awaitFirstDown(requireUnconsumed = false)
            do {
              val event = awaitPointerEvent()
              val zoom = event.calculateZoom()
              val pan = event.calculatePan()
              val pinching = event.changes.count { it.pressed } > 1
              // Only take the gesture when pinching or already zoomed: else the pager swipes.
              if (pinching || scale > 1f) {
                val newScale = (scale * zoom).coerceIn(1f, 5f)
                offset = if (newScale == 1f) androidx.compose.ui.geometry.Offset.Zero else clamp(offset + pan, newScale)
                scale = newScale
                event.changes.forEach { if (it.positionChanged()) it.consume() }
              }
            } while (event.changes.any { it.pressed })
          }
        }
        .graphicsLayer {
          scaleX = scale
          scaleY = scale
          translationX = offset.x
          translationY = offset.y
        },
    )
  }
}

/** Results, or the options to vote for. */
@Composable
fun PollView(poll: Poll, onVote: (Poll) -> Unit) {
  val model = LocalApp.current
  val scope = rememberCoroutineScope()
  var choices by remember(poll.id) { mutableStateOf(setOf<Int>()) }
  var sending by remember { mutableStateOf(false) }
  val canVote = !poll.expired && poll.voted != true
  val shape = RoundedCornerShape(8.dp)

  Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
    poll.options.forEachIndexed { index, option ->
      if (canVote) {
        val chosen = index in choices
        Row(
          Modifier.fillMaxWidth().clip(shape).background(MaterialTheme.colorScheme.surfaceVariant)
            .clickable { choices = if (poll.multiple) (if (chosen) choices - index else choices + index) else setOf(index) }
            .padding(10.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          val icon = when {
            poll.multiple && chosen -> Icons.Filled.CheckBox
            poll.multiple -> Icons.Outlined.CheckBoxOutlineBlank
            chosen -> Icons.Filled.RadioButtonChecked
            else -> Icons.Outlined.RadioButtonUnchecked
          }
          Icon(icon, null, Modifier.size(20.dp), tint = MaterialTheme.colorScheme.primary)
          Text(option.title)
        }
      } else {
        val share = poll.share(option)
        val own = poll.ownVotes?.contains(index) == true
        Box(Modifier.fillMaxWidth().clip(shape).heightIn(min = 36.dp)) {
          Box(
            Modifier.matchParentSize().fillMaxWidth(share.coerceAtLeast(0.02f))
              .background(MaterialTheme.colorScheme.primary.copy(alpha = if (own) 0.3f else 0.13f)),
          )
          Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(option.title, fontWeight = if (own) FontWeight.SemiBold else FontWeight.Normal, modifier = Modifier.weight(1f))
            if (own) Icon(Icons.Filled.Check, stringResource(R.string.your_vote), Modifier.size(16.dp).padding(end = 4.dp))
            Text("${(share * 100).toInt()}%")
          }
        }
      }
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
      if (canVote) {
        Button(
          enabled = choices.isNotEmpty() && !sending,
          onClick = {
            val client = model.client ?: return@Button
            sending = true
            scope.launch {
              runCatching { client.vote(poll.id, choices.sorted()) }.getOrNull()?.let(onVote)
              sending = false
            }
          },
        ) { Text(stringResource(R.string.vote)) }
      }
      val people = poll.votersCount ?: poll.votesCount
      val end = poll.expires
      val ends = when {
        end == null -> ""
        poll.expired -> " · " + stringResource(R.string.poll_closed)
        else -> " · " + stringResource(R.string.poll_ends, relative(end).replaceFirstChar { it.lowercase() })
      }
      Text(pluralStringResource(R.plurals.people, people, people) + ends, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
  }
}

@Composable
fun Loading() {
  Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { androidx.compose.material3.CircularProgressIndicator() }
}

@Composable
fun AccountRow(
  account: com.disbigle.kit.Account,
  onClick: () -> Unit,
  handle: String = "@${account.acct}",
  trailing: @Composable () -> Unit = {},
) {
  Row(
    Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(12.dp),
  ) {
    Avatar(account, 40.dp)
    Column(Modifier.weight(1f)) {
      Text(account.name, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
      Text(handle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
    trailing()
  }
}

/**
 * Preview of the page a post links to; the image comes from our server, the page opens on tap.
 * Always compact, a small picture beside the text, so it does not look like a photo of the post (#32).
 */
@Composable
fun LinkCard(card: com.disbigle.kit.Card, onClick: () -> Unit) {
  androidx.compose.material3.OutlinedCard(onClick = onClick, modifier = Modifier.fillMaxWidth()) {
    Row(verticalAlignment = Alignment.CenterVertically) {
      card.image?.let {
        coil3.compose.AsyncImage(
          model = it, contentDescription = null,
          contentScale = androidx.compose.ui.layout.ContentScale.Crop,
          modifier = Modifier.size(96.dp),
        )
      }
      CardText(card)
    }
  }
}

/** A YouTube video: its thumbnail (through the server) with a play symbol, opening the video. */
@Composable
fun YouTubeCard(link: com.disbigle.kit.YouTubeLink, onClick: () -> Unit) {
  val client = LocalApp.current.client ?: return
  androidx.compose.material3.OutlinedCard(onClick = onClick, modifier = Modifier.fillMaxWidth()) {
    Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Color.Black), contentAlignment = Alignment.Center) {
      coil3.compose.AsyncImage(
        model = client.youtubeThumbnail(link.videoId), contentDescription = null,
        contentScale = androidx.compose.ui.layout.ContentScale.Crop, modifier = Modifier.fillMaxSize(),
      )
      Icon(Icons.Filled.PlayCircle, stringResource(R.string.play_video), Modifier.size(56.dp), tint = Color.White)
    }
    Text(
      "YouTube", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
      modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
    )
  }
}

@Composable
private fun CardText(card: com.disbigle.kit.Card) {
  Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
    val site = card.providerName.ifEmpty { runCatching { java.net.URI(card.url).host.removePrefix("www.") }.getOrDefault("") }
    if (site.isNotEmpty()) Text(site, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
    Text(card.title, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
    if (card.description.isNotEmpty()) {
      Text(card.description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
  }
}

/** About 14 lines: longer texts are shortened in lists, with "Show more" (issue #31). */
private const val LONG_TEXT_LINES = 14

/** The start of a long post with a fade and a button to read the rest; short texts as they are. */
@Composable
private fun LongText(text: androidx.compose.ui.text.AnnotatedString, key: String) {
  var open by androidx.compose.runtime.saveable.rememberSaveable(key) { mutableStateOf(false) }
  var long by remember(text) { mutableStateOf(false) }
  val background = MaterialTheme.colorScheme.surface
  Box {
    Text(
      text,
      style = MaterialTheme.typography.bodyLarge,
      maxLines = if (open) Int.MAX_VALUE else LONG_TEXT_LINES,
      onTextLayout = { if (!open) long = it.hasVisualOverflow },
    )
    if (long && !open) {
      Box(
        Modifier.matchParentSize().background(
          androidx.compose.ui.graphics.Brush.verticalGradient(
            0.7f to androidx.compose.ui.graphics.Color.Transparent, 1f to background,
          ),
        ),
      )
    }
  }
  if (long) {
    androidx.compose.material3.TextButton(
      onClick = { open = !open },
      contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 0.dp, vertical = 0.dp),
    ) {
      Text(stringResource(if (open) R.string.show_less else R.string.show_more))
    }
  }
}
