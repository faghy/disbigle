@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.disbigle.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import coil3.compose.AsyncImage
import com.disbigle.app.ComposeTarget
import com.disbigle.app.R
import com.disbigle.kit.Group
import com.disbigle.kit.GroupMember
import com.disbigle.kit.GroupPrivacy
import com.disbigle.kit.GroupScope
import com.disbigle.kit.KeywordFilter
import com.disbigle.kit.Relationship
import com.disbigle.kit.ScheduledStatus
import com.disbigle.kit.Status
import com.disbigle.kit.Suggestion
import com.disbigle.kit.answerGroupRequest
import com.disbigle.kit.cancelScheduled
import com.disbigle.kit.createFilter
import com.disbigle.kit.createGroup
import com.disbigle.kit.deleteFilter
import com.disbigle.kit.dismissSuggestion
import com.disbigle.kit.filters
import com.disbigle.kit.follow
import com.disbigle.kit.group
import com.disbigle.kit.groupMembers
import com.disbigle.kit.groupTimeline
import com.disbigle.kit.groups
import com.disbigle.kit.joinGroup
import com.disbigle.kit.leaveGroup
import com.disbigle.kit.scheduledStatuses
import com.disbigle.kit.suggestions
import com.disbigle.kit.unfollow
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlinx.coroutines.launch

// Groups, who to follow, muted words and scheduled posts (0.4.7). Moderating a group beyond
// join requests (settings, roles, posts waiting) stays on the web: "Manage on the web".

private fun privacyIcon(privacy: String): ImageVector = when (privacy) {
  "private" -> Icons.Outlined.Lock
  "secret" -> Icons.Outlined.VisibilityOff
  else -> Icons.Outlined.Public
}

@Composable
private fun privacyLabel(privacy: String): String = stringResource(
  when (privacy) {
    "private" -> R.string.group_private
    "secret" -> R.string.group_secret
    else -> R.string.group_public
  },
)

/** A group's picture, or its initials. */
@Composable
fun GroupAvatar(name: String, url: String?, size: Dp = 44.dp) {
  val shape = RoundedCornerShape(size * 0.28f)
  if (url != null) {
    AsyncImage(url, null, contentScale = ContentScale.Crop, modifier = Modifier.size(size).clip(shape))
  } else {
    androidx.compose.foundation.layout.Box(
      Modifier.size(size).clip(shape).background(MaterialTheme.colorScheme.primaryContainer),
      contentAlignment = Alignment.Center,
    ) {
      Icon(Icons.Outlined.Groups, null, tint = MaterialTheme.colorScheme.onPrimaryContainer, modifier = Modifier.size(size * 0.55f))
    }
  }
}

@Composable
private fun GroupRow(group: Group, onClick: () -> Unit) {
  ListItem(
    headlineContent = { Text(group.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
    supportingContent = {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Icon(privacyIcon(group.privacy), null, Modifier.size(14.dp))
        Text(
          privacyLabel(group.privacy) + " · " + pluralStringResource(R.plurals.members_count, group.membersCount, group.membersCount),
          maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
      }
    },
    leadingContent = { GroupAvatar(group.name, group.avatarUrl) },
    trailingContent = {
      when {
        group.isInvited -> Text(stringResource(R.string.invited), color = MaterialTheme.colorScheme.primary)
        group.hasRequested -> Text(stringResource(R.string.requested), color = MaterialTheme.colorScheme.onSurfaceVariant)
        (group.requestsCount ?: 0) > 0 -> androidx.compose.material3.Badge { Text(group.requestsCount.toString()) }
      }
    },
    modifier = Modifier.clickable(onClick = onClick),
  )
}

/** Your groups, invitations and requests, and groups to discover. */
@Composable
fun GroupsScreen(nav: Nav) {
  val model = LocalApp.current
  val context = LocalContext.current
  val scope = rememberCoroutineScope()
  val client = model.client
  var tab by rememberSaveable { mutableStateOf(0) }
  var query by rememberSaveable { mutableStateOf("") }
  var mine by remember { mutableStateOf<List<Group>?>(null) }
  var found by remember { mutableStateOf<List<Group>?>(null) }
  var error by remember { mutableStateOf<String?>(null) }

  suspend fun loadMine() {
    val c = client ?: return
    error = null
    try {
      // Invitations first: they wait for an answer.
      mine = c.groups(GroupScope.INVITED) + c.groups(GroupScope.MINE) + c.groups(GroupScope.REQUESTED)
    } catch (e: Exception) {
      error = context.messageOf(e)
    }
  }

  suspend fun discover() {
    val c = client ?: return
    error = null
    found = null
    try {
      found = c.groups(GroupScope.DISCOVER, query)
    } catch (e: Exception) {
      error = context.messageOf(e)
    }
  }

  LaunchedEffect(tab, client) { if (tab == 0) loadMine() else if (found == null) discover() }

  Screen(
    stringResource(R.string.groups), nav,
    floating = {
      FloatingActionButton(onClick = { nav.newGroup() }) { Icon(Icons.Filled.Add, stringResource(R.string.new_group)) }
    },
  ) { modifier ->
    LazyColumn(modifier.fillMaxSize()) {
      item {
        PrimaryTabRow(selectedTabIndex = tab) {
          Tab(tab == 0, { tab = 0 }, text = { Text(stringResource(R.string.my_groups)) })
          Tab(tab == 1, { tab = 1 }, text = { Text(stringResource(R.string.discover_groups)) })
        }
      }
      if (tab == 1) {
        item {
          OutlinedTextField(
            value = query, onValueChange = { query = it },
            placeholder = { Text(stringResource(R.string.search_groups)) }, singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { scope.launch { discover() } }),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
          )
        }
      }
      val shown = if (tab == 0) mine else found
      items(shown.orEmpty(), key = { it.id }) { group ->
        GroupRow(group) { nav.group(group) }
        HorizontalDivider()
      }
      item {
        ListFooter(
          shown == null && error == null, error, shown?.isEmpty() == true,
          stringResource(if (tab == 0) R.string.no_groups else R.string.no_groups_found),
        ) { scope.launch { if (tab == 0) loadMine() else discover() } }
      }
    }
  }
}

/** A group: what it is about, your place in it, and its posts. */
@Composable
fun GroupScreen(nav: Nav, id: String) {
  val model = LocalApp.current
  val context = LocalContext.current
  val scope = rememberCoroutineScope()
  val client = model.client
  val store: ListStore = viewModel()
  var group by remember { mutableStateOf(model.groups[id]) }
  var error by remember { mutableStateOf<String?>(null) }
  var busy by remember { mutableStateOf(false) }
  var confirmLeave by remember { mutableStateOf(false) }
  val server = model.session?.server ?: ""

  suspend fun load() {
    val c = client ?: return
    try {
      group = c.group(id).also { model.groups[it.id] = it }
      error = null
    } catch (e: Exception) {
      error = context.messageOf(e)
    }
  }
  LaunchedEffect(id) { load() }

  val current = group
  // Posts are for everyone in a public group, for members in the others.
  val readable = current != null && (current.privacy == "public" || current.isMember)
  val list = store.list<Status>("group:$id", { it.id }) { q -> client!!.groupTimeline(current?.id ?: id, q) }
  LaunchedEffect(model.lastSaved) {
    val saved = model.lastSaved ?: return@LaunchedEffect
    if (saved.group?.id == current?.id && saved.inReplyToId == null && list.items.firstOrNull()?.id != saved.id) list.prepend(saved)
  }

  fun change(action: suspend () -> Group?) {
    busy = true
    scope.launch {
      try {
        val updated = action()
        if (updated == null) {
          // A secret group is out of sight once left.
          model.groups.remove(id)
          nav.back()
        } else {
          group = updated.also { model.groups[it.id] = it }
          if (updated.isMember || updated.privacy == "public") list.refresh()
        }
      } catch (e: Exception) {
        error = context.messageOf(e)
      } finally {
        busy = false
      }
    }
  }

  Screen(
    current?.name ?: stringResource(R.string.group), nav,
    actions = {
      current?.let { g ->
        IconButton(onClick = { openInBrowser(context, g.webUrl(server)) }) {
          Icon(Icons.AutoMirrored.Outlined.OpenInNew, stringResource(R.string.manage_on_web))
        }
      }
    },
    floating = {
      if (current != null && current.isMember) {
        FloatingActionButton(onClick = { model.composing = ComposeTarget.InGroup(current.id, current.name) }) {
          Icon(Icons.Filled.Edit, stringResource(R.string.post_in_group, current.name))
        }
      }
    },
  ) { modifier ->
    if (current == null) {
      Column(modifier.fillMaxSize()) { ListFooter(error == null, error, false, "") { scope.launch { load() } } }
      return@Screen
    }
    val header: androidx.compose.foundation.lazy.LazyListScope.() -> Unit = {
      item(key = "group-header") {
        GroupHeader(
          current, busy,
          onJoin = { change { client!!.joinGroup(current.id) } },
          onLeave = { confirmLeave = true },
          onRequests = { nav.groupRequests(current) },
          onWeb = { openInBrowser(context, current.webUrl(server)) },
        )
        error?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(horizontal = 16.dp)) }
        HorizontalDivider()
      }
      if (!readable) item(key = "group-closed") { Hint(stringResource(R.string.group_members_only)) }
    }
    if (readable) {
      StatusList(list, nav, stringResource(R.string.nothing_here), Modifier.then(modifier), header = header)
    } else {
      LazyColumn(modifier.fillMaxSize()) { header() }
    }
  }

  if (confirmLeave) {
    AlertDialog(
      onDismissRequest = { confirmLeave = false },
      title = { Text(stringResource(R.string.leave_group_question)) },
      text = { if (current?.privacy != "public") Text(stringResource(R.string.leave_group_note)) },
      confirmButton = {
        TextButton(onClick = { confirmLeave = false; change { client!!.leaveGroup(current!!.id) } }) {
          Text(stringResource(R.string.leave_group), color = MaterialTheme.colorScheme.error)
        }
      },
      dismissButton = { TextButton(onClick = { confirmLeave = false }) { Text(stringResource(R.string.cancel)) } },
    )
  }
}

@Composable
private fun GroupHeader(group: Group, busy: Boolean, onJoin: () -> Unit, onLeave: () -> Unit, onRequests: () -> Unit, onWeb: () -> Unit) {
  Column(Modifier.fillMaxWidth()) {
    group.headerUrl?.let {
      AsyncImage(it, null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxWidth().aspectRatio(3f))
    }
    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        GroupAvatar(group.name, group.avatarUrl, 56.dp)
        Column(Modifier.weight(1f)) {
          Text(group.name, style = MaterialTheme.typography.titleLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
          Text("@${group.handle}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
      }
      Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Icon(privacyIcon(group.privacy), null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
          privacyLabel(group.privacy) + " · " + pluralStringResource(R.plurals.members_count, group.membersCount, group.membersCount),
          style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
      if (group.description.isNotBlank()) Text(group.description, style = MaterialTheme.typography.bodyMedium)
      Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        when {
          group.isMember -> OutlinedButton(onClick = onLeave, enabled = !busy) { Text(stringResource(R.string.leave_group)) }
          group.isInvited -> {
            Button(onClick = onJoin, enabled = !busy) { Text(stringResource(R.string.accept_invitation)) }
            OutlinedButton(onClick = onLeave, enabled = !busy) { Text(stringResource(R.string.decline)) }
          }
          group.hasRequested -> OutlinedButton(onClick = onLeave, enabled = !busy) { Text(stringResource(R.string.withdraw_request)) }
          group.privacy == "secret" -> {}
          else -> Button(onClick = onJoin, enabled = !busy) {
            Text(stringResource(if (group.joinNeedsApproval) R.string.ask_to_join else R.string.join_group))
          }
        }
      }
      if (group.hasRequested) {
        Text(stringResource(R.string.request_waiting), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
      }
      if (group.canModerate) {
        val requests = group.requestsCount ?: 0
        FilledTonalButton(onClick = onRequests) {
          Text(if (requests > 0) stringResource(R.string.join_requests_n, requests) else stringResource(R.string.join_requests))
        }
        val waiting = group.pendingPostsCount ?: 0
        if (waiting > 0) {
          Text(
            pluralStringResource(R.plurals.pending_posts_note, waiting, waiting),
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
        }
        TextButton(onClick = onWeb) { Text(stringResource(R.string.manage_on_web)) }
      }
    }
  }
}

/** People asking to join a group, for its moderators. */
@Composable
fun GroupRequestsScreen(nav: Nav, id: String) {
  val model = LocalApp.current
  val context = LocalContext.current
  val scope = rememberCoroutineScope()
  val client = model.client
  var members by remember { mutableStateOf<List<GroupMember>?>(null) }
  var error by remember { mutableStateOf<String?>(null) }
  suspend fun load() {
    error = null
    try {
      members = client?.groupMembers(id, "requested") ?: emptyList()
    } catch (e: Exception) {
      error = context.messageOf(e)
    }
  }
  LaunchedEffect(id) { load() }
  fun answer(member: GroupMember, approve: Boolean) {
    scope.launch {
      try {
        client?.answerGroupRequest(id, member.account.id, approve)
        members = members?.filter { it.account.id != member.account.id }
        // The count on the group screen is now stale.
        model.groups.remove(id)
      } catch (e: Exception) {
        error = context.messageOf(e)
      }
    }
  }
  Screen(stringResource(R.string.join_requests), nav) { modifier ->
    LazyColumn(modifier.fillMaxSize()) {
      items(members.orEmpty(), key = { it.account.id }) { member ->
        AccountRow(member.account, onClick = { nav.account(member.account) }) {
          Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilledTonalIconButton(onClick = { answer(member, true) }) { Icon(Icons.Filled.Check, stringResource(R.string.accept)) }
            IconButton(onClick = { answer(member, false) }) { Icon(Icons.Filled.Close, stringResource(R.string.decline)) }
          }
        }
        HorizontalDivider()
      }
      item {
        ListFooter(members == null && error == null, error, members?.isEmpty() == true, stringResource(R.string.no_join_requests)) {
          scope.launch { load() }
        }
      }
    }
  }
}

/** A new group: name, handle, description and who can see it; the rest is set on the web. */
@Composable
fun NewGroupScreen(nav: Nav) {
  val model = LocalApp.current
  val context = LocalContext.current
  val scope = rememberCoroutineScope()
  var name by rememberSaveable { mutableStateOf("") }
  var handle by rememberSaveable { mutableStateOf("") }
  var handleEdited by rememberSaveable { mutableStateOf(false) }
  var description by rememberSaveable { mutableStateOf("") }
  var privacy by rememberSaveable { mutableStateOf(GroupPrivacy.PUBLIC) }
  var saving by remember { mutableStateOf(false) }
  var error by remember { mutableStateOf<String?>(null) }
  val handleValid = Regex("^[A-Za-z0-9_]{1,30}$").matches(handle)

  fun suggestHandle(from: String) =
    java.text.Normalizer.normalize(from, java.text.Normalizer.Form.NFD).replace(Regex("\\p{M}+"), "")
      .lowercase().replace(Regex("[^a-z0-9]+"), "_").trim('_').take(30)

  fun create() {
    val client = model.client ?: return
    saving = true
    error = null
    scope.launch {
      try {
        val group = client.createGroup(name.trim(), handle, description.trim(), privacy)
        model.groups[group.id] = group
        nav.back()
        nav.group(group)
      } catch (e: Exception) {
        error = context.messageOf(e)
      } finally {
        saving = false
      }
    }
  }

  Screen(
    stringResource(R.string.new_group), nav,
    actions = {
      TextButton(onClick = ::create, enabled = !saving && name.isNotBlank() && handleValid) { Text(stringResource(R.string.create)) }
    },
  ) { modifier ->
    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
      OutlinedTextField(
        name, { name = it.take(100); if (!handleEdited) handle = suggestHandle(it) },
        label = { Text(stringResource(R.string.group_name)) }, singleLine = true, modifier = Modifier.fillMaxWidth(),
      )
      OutlinedTextField(
        handle, { handle = it.take(30); handleEdited = true },
        label = { Text(stringResource(R.string.group_handle)) }, singleLine = true, prefix = { Text("@") },
        isError = handle.isNotEmpty() && !handleValid,
        supportingText = { Text(stringResource(R.string.group_handle_hint)) },
        modifier = Modifier.fillMaxWidth(),
      )
      OutlinedTextField(
        description, { description = it.take(2000) },
        label = { Text(stringResource(R.string.group_description)) }, minLines = 3, modifier = Modifier.fillMaxWidth(),
      )
      SectionTitle(stringResource(R.string.who_can_see))
      for ((value, label, note) in listOf(
        Triple(GroupPrivacy.PUBLIC, R.string.group_public, R.string.group_public_note),
        Triple(GroupPrivacy.PRIVATE, R.string.group_private, R.string.group_private_note),
        Triple(GroupPrivacy.SECRET, R.string.group_secret, R.string.group_secret_note),
      )) {
        Row(Modifier.fillMaxWidth().clickable { privacy = value }, verticalAlignment = Alignment.CenterVertically) {
          RadioButton(privacy == value, { privacy = value })
          Column(Modifier.weight(1f)) {
            Text(stringResource(label))
            Text(stringResource(note), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
          }
        }
      }
      Text(stringResource(R.string.group_privacy_note), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
      error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
  }
}

/** People to follow: chosen by the server's staff, then accounts active lately. */
@Composable
fun SuggestionsScreen(nav: Nav) {
  val model = LocalApp.current
  val context = LocalContext.current
  val scope = rememberCoroutineScope()
  val client = model.client
  var suggestions by remember { mutableStateOf<List<Suggestion>?>(null) }
  // Followed from here, by account (a follow request when the account approves followers).
  var relationships by remember { mutableStateOf(mapOf<String, Relationship>()) }
  var error by remember { mutableStateOf<String?>(null) }
  suspend fun load() {
    error = null
    try {
      suggestions = client?.suggestions() ?: emptyList()
    } catch (e: Exception) {
      error = context.messageOf(e)
    }
  }
  LaunchedEffect(client) { load() }
  fun toggle(suggestion: Suggestion) {
    val c = client ?: return
    val id = suggestion.account.id
    val current = relationships[id]
    scope.launch {
      try {
        relationships = relationships + (id to if (current?.following == true || current?.requested == true) c.unfollow(id) else c.follow(id))
      } catch (e: Exception) {
        error = context.messageOf(e)
      }
    }
  }
  Screen(stringResource(R.string.who_to_follow), nav) { modifier ->
    LazyColumn(modifier.fillMaxSize()) {
      item { Hint(stringResource(R.string.who_to_follow_intro)) }
      items(suggestions.orEmpty(), key = { it.account.id }) { suggestion ->
        val relationship = relationships[suggestion.account.id]
        AccountRow(
          suggestion.account, onClick = { nav.account(suggestion.account) },
          handle = "@${suggestion.account.acct}" + if (suggestion.chosenByStaff) " · " + stringResource(R.string.suggested_by_server) else "",
        ) {
          Row(verticalAlignment = Alignment.CenterVertically) {
            when {
              relationship?.following == true -> OutlinedButton(onClick = { toggle(suggestion) }) { Text(stringResource(R.string.following_button)) }
              relationship?.requested == true -> OutlinedButton(onClick = { toggle(suggestion) }) { Text(stringResource(R.string.requested)) }
              else -> Button(onClick = { toggle(suggestion) }) { Text(stringResource(R.string.follow)) }
            }
            if (relationship == null) {
              IconButton(onClick = {
                scope.launch {
                  runCatching { client?.dismissSuggestion(suggestion.account.id) }
                  suggestions = suggestions?.filter { it.account.id != suggestion.account.id }
                }
              }) { Icon(Icons.Filled.Close, stringResource(R.string.not_interested)) }
            }
          }
        }
        HorizontalDivider()
      }
      item {
        ListFooter(suggestions == null && error == null, error, suggestions?.isEmpty() == true, stringResource(R.string.no_suggestions)) {
          scope.launch { load() }
        }
      }
    }
  }
}

/** Words and phrases hidden from timelines, notifications and threads (the web's "Muted words"). */
@Composable
fun MutedWordsScreen(nav: Nav) {
  val model = LocalApp.current
  val context = LocalContext.current
  val scope = rememberCoroutineScope()
  val client = model.client
  var filters by remember { mutableStateOf<List<KeywordFilter>?>(null) }
  var error by remember { mutableStateOf<String?>(null) }
  var phrase by rememberSaveable { mutableStateOf("") }
  var wholeWord by rememberSaveable { mutableStateOf(true) }
  var duration by rememberSaveable { mutableStateOf(0) }
  var adding by remember { mutableStateOf(false) }
  val durations = listOf<Pair<Int?, Int>>(null to R.string.forever, 86_400 to R.string.d_1d, 604_800 to R.string.d_7d, 2_592_000 to R.string.d_30d)

  suspend fun load() {
    error = null
    try {
      filters = client?.filters() ?: emptyList()
    } catch (e: Exception) {
      error = context.messageOf(e)
    }
  }
  LaunchedEffect(client) { load() }

  fun add() {
    val c = client ?: return
    val text = phrase.trim()
    if (text.isEmpty()) return
    adding = true
    scope.launch {
      try {
        val filter = c.createFilter(text, wholeWord, durations[duration].first)
        filters = listOf(filter) + filters.orEmpty()
        phrase = ""
        error = null
      } catch (e: Exception) {
        error = context.messageOf(e)
      } finally {
        adding = false
      }
    }
  }

  val dateFormat = remember { DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT).withZone(ZoneId.systemDefault()) }
  Screen(stringResource(R.string.muted_words), nav) { modifier ->
    LazyColumn(modifier.fillMaxSize()) {
      item {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
          Text(stringResource(R.string.muted_words_footer), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
          OutlinedTextField(
            phrase, { phrase = it.take(100) }, singleLine = true,
            label = { Text(stringResource(R.string.word_or_phrase)) },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { add() }),
            modifier = Modifier.fillMaxWidth(),
          )
          Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.whole_word), Modifier.weight(1f))
            Switch(wholeWord, { wholeWord = it })
          }
          Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            durations.forEachIndexed { index, (_, label) ->
              androidx.compose.material3.FilterChip(selected = duration == index, onClick = { duration = index }, label = { Text(stringResource(label)) })
            }
          }
          Button(onClick = ::add, enabled = phrase.isNotBlank() && !adding) { Text(stringResource(R.string.mute_word)) }
        }
        HorizontalDivider()
      }
      items(filters.orEmpty(), key = { it.id }) { filter ->
        ListItem(
          headlineContent = { Text(filter.phrase) },
          supportingContent = {
            val parts = listOfNotNull(
              if (filter.wholeWord) stringResource(R.string.whole_word) else null,
              filter.expires?.let { stringResource(R.string.until_date, dateFormat.format(it)) },
            )
            if (parts.isNotEmpty()) Text(parts.joinToString(" · "))
          },
          trailingContent = {
            OutlinedButton(onClick = {
              scope.launch {
                try {
                  client?.deleteFilter(filter.id)
                  filters = filters?.filter { it.id != filter.id }
                } catch (e: Exception) {
                  error = context.messageOf(e)
                }
              }
            }) { Text(stringResource(R.string.unmute)) }
          },
        )
        HorizontalDivider()
      }
      item {
        ListFooter(filters == null && error == null, error, filters?.isEmpty() == true, stringResource(R.string.no_muted_words)) {
          scope.launch { load() }
        }
      }
    }
  }
}

/** Posts waiting to be published, to cancel them. */
@Composable
fun ScheduledPostsScreen(nav: Nav) {
  val model = LocalApp.current
  val context = LocalContext.current
  val scope = rememberCoroutineScope()
  val client = model.client
  var posts by remember { mutableStateOf<List<ScheduledStatus>?>(null) }
  var error by remember { mutableStateOf<String?>(null) }
  var cancelling by remember { mutableStateOf<ScheduledStatus?>(null) }
  suspend fun load() {
    error = null
    try {
      posts = client?.scheduledStatuses()?.sortedBy { it.scheduled } ?: emptyList()
    } catch (e: Exception) {
      error = context.messageOf(e)
    }
  }
  LaunchedEffect(client, model.lastScheduled) { load() }
  val dateFormat = remember { DateTimeFormatter.ofLocalizedDateTime(FormatStyle.FULL, FormatStyle.SHORT).withZone(ZoneId.systemDefault()) }
  Screen(stringResource(R.string.scheduled_posts), nav) { modifier ->
    LazyColumn(modifier.fillMaxSize()) {
      items(posts.orEmpty(), key = { it.id }) { post ->
        ListItem(
          overlineContent = { Text(dateFormat.format(post.scheduled)) },
          headlineContent = {
            Text(
              post.params.spoilerText?.takeIf { it.isNotEmpty() } ?: post.params.text.orEmpty(),
              maxLines = 4, overflow = TextOverflow.Ellipsis,
            )
          },
          supportingContent = {
            if (post.mediaAttachments.isNotEmpty()) {
              Text(pluralStringResource(R.plurals.attachments_count, post.mediaAttachments.size, post.mediaAttachments.size))
            }
          },
          trailingContent = { OutlinedButton(onClick = { cancelling = post }) { Text(stringResource(R.string.delete)) } },
        )
        HorizontalDivider()
      }
      item {
        ListFooter(posts == null && error == null, error, posts?.isEmpty() == true, stringResource(R.string.no_scheduled_posts)) {
          scope.launch { load() }
        }
      }
    }
  }
  cancelling?.let { post ->
    AlertDialog(
      onDismissRequest = { cancelling = null },
      title = { Text(stringResource(R.string.delete_scheduled_question)) },
      confirmButton = {
        TextButton(onClick = {
          cancelling = null
          scope.launch {
            try {
              client?.cancelScheduled(post.id)
              posts = posts?.filter { it.id != post.id }
            } catch (e: Exception) {
              error = context.messageOf(e)
            }
          }
        }) { Text(stringResource(R.string.delete), color = MaterialTheme.colorScheme.error) }
      },
      dismissButton = { TextButton(onClick = { cancelling = null }) { Text(stringResource(R.string.cancel)) } },
    )
  }
}

/** Under a post written in a group: the group, opening it; and whether it waits for a moderator. */
@Composable
fun GroupLabel(status: Status, nav: Nav) {
  val group = status.group ?: return
  Row(
    Modifier.clip(RoundedCornerShape(6.dp)).clickable { nav.groupId(group.id) }.padding(vertical = 2.dp),
    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp),
  ) {
    Icon(Icons.Outlined.Groups, null, Modifier.size(16.dp), tint = MaterialTheme.colorScheme.primary)
    Text(
      stringResource(R.string.in_group, group.name), style = MaterialTheme.typography.labelMedium,
      color = MaterialTheme.colorScheme.primary, maxLines = 1, overflow = TextOverflow.Ellipsis,
    )
    if (status.pendingApproval == true) {
      Text(
        "· " + stringResource(R.string.waiting_for_moderator), style = MaterialTheme.typography.labelMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1,
      )
    }
  }
}
