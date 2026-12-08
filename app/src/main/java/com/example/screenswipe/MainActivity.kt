package com.example.screenswipe

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Undo
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.activity.result.IntentSenderRequest
import coil.compose.AsyncImage
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { MaterialTheme(colorScheme = darkColorScheme()) { App() } }
    }
}

/** All images whose folder is "Screenshots" (Pictures/Screenshots, DCIM/Screenshots, ...). */
fun loadScreenshots(ctx: Context): List<Uri> {
    val base = MediaStore.Images.Media.EXTERNAL_CONTENT_URI
    val out = mutableListOf<Uri>()
    ctx.contentResolver.query(
        base,
        arrayOf(MediaStore.Images.Media._ID),
        "${MediaStore.Images.Media.RELATIVE_PATH} LIKE ?",
        arrayOf("%Screenshots%"),
        "${MediaStore.Images.Media.DATE_ADDED} DESC"
    )?.use { c ->
        while (c.moveToNext()) out += ContentUris.withAppendedId(base, c.getLong(0))
    }
    return out
}

@Composable
fun App() {
    val ctx = LocalContext.current
    val perm = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_IMAGES
    else Manifest.permission.READ_EXTERNAL_STORAGE

    var granted by remember {
        mutableStateOf(ctx.checkSelfPermission(perm) == android.content.pm.PackageManager.PERMISSION_GRANTED)
    }
    val permLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted = it }

    var shots by remember { mutableStateOf<List<Uri>>(emptyList()) }
    var index by remember { mutableIntStateOf(0) }
    val trash = remember { mutableStateListOf<Uri>() }
    val history = remember { mutableStateListOf<Boolean>() } // true = trashed, false = kept

    LaunchedEffect(granted) { if (granted) { shots = loadScreenshots(ctx); index = 0; trash.clear(); history.clear() } }

    val deleteLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
        if (r.resultCode == android.app.Activity.RESULT_OK) {
            shots = loadScreenshots(ctx); index = 0; trash.clear(); history.clear()
        }
    }
    fun commitTrash() {
        if (trash.isEmpty()) return
        val sender = MediaStore.createTrashRequest(ctx.contentResolver, trash.toList(), true).intentSender
        deleteLauncher.launch(IntentSenderRequest.Builder(sender).build())
    }

    fun decide(trashIt: Boolean) {
        if (index >= shots.size) return
        if (trashIt) trash += shots[index]
        history += trashIt
        index++
    }
    fun undo() {
        if (history.isEmpty()) return
        index--
        if (history.removeAt(history.lastIndex)) trash.remove(shots[index])
    }

    Surface(Modifier.fillMaxSize(), color = Color(0xFF101014)) {
        Column(
            Modifier.fillMaxSize().systemBarsPadding().padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            when {
                !granted -> Center {
                    Text("ScreenSwipe needs access to your photos to find screenshots.", textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                    Spacer(Modifier.height(16.dp))
                    Button(onClick = { permLauncher.launch(perm) }) { Text("Grant access") }
                }
                shots.isEmpty() -> Center { Text("No screenshots found 🎉") }
                index >= shots.size -> Center {
                    Text("All done!", fontSize = 24.sp, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(8.dp))
                    Text("${trash.size} marked for trash, ${shots.size - trash.size} kept")
                    Spacer(Modifier.height(16.dp))
                    if (trash.isNotEmpty()) Button(onClick = { commitTrash() }) { Text("Move ${trash.size} to trash") }
                    TextButton(onClick = { undo() }) { Text("Undo last") }
                }
                else -> {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text("${index + 1} / ${shots.size}", Modifier.weight(1f))
                        TextButton(onClick = { commitTrash() }, enabled = trash.isNotEmpty()) {
                            Text("Trash ${trash.size} now")
                        }
                    }
                    Box(Modifier.weight(1f).fillMaxWidth().padding(vertical = 12.dp), contentAlignment = Alignment.Center) {
                        // key() resets the card state for every new screenshot
                        key(index) { SwipeCard(shots[index], onSwiped = { decide(it) }) }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(32.dp), verticalAlignment = Alignment.CenterVertically) {
                        RoundBtn(Icons.Default.Close, Color(0xFFE53935)) { decide(true) }
                        IconButton(onClick = { undo() }, enabled = history.isNotEmpty()) {
                            Icon(Icons.Default.Undo, "Undo")
                        }
                        RoundBtn(Icons.Default.Check, Color(0xFF43A047)) { decide(false) }
                    }
                }
            }
        }
    }
}

@Composable
private fun Center(content: @Composable ColumnScope.() -> Unit) =
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally, content = content)

@Composable
private fun RoundBtn(icon: androidx.compose.ui.graphics.vector.ImageVector, color: Color, onClick: () -> Unit) {
    FilledIconButton(onClick = onClick, Modifier.size(64.dp),
        colors = IconButtonDefaults.filledIconButtonColors(containerColor = color)) {
        Icon(icon, null, Modifier.size(32.dp), tint = Color.White)
    }
}

/** Swipe left = trash, right = keep. */
@Composable
fun SwipeCard(uri: Uri, onSwiped: (trash: Boolean) -> Unit) {
    val scope = rememberCoroutineScope()
    val x = remember { Animatable(0f) }
    val y = remember { Animatable(0f) }
    val threshold = 300f
    Box(
        Modifier
            .fillMaxSize()
            .offset { IntOffset(x.value.roundToInt(), y.value.roundToInt()) }
            .graphicsLayer { rotationZ = x.value / 40f }
            .clip(RoundedCornerShape(20.dp))
            .pointerInput(Unit) {
                detectDragGestures(
                    onDrag = { change, drag ->
                        change.consume()
                        scope.launch { x.snapTo(x.value + drag.x); y.snapTo(y.value + drag.y) }
                    },
                    onDragEnd = {
                        scope.launch {
                            if (abs(x.value) > threshold) {
                                val trash = x.value < 0
                                x.animateTo(if (trash) -1500f else 1500f)
                                onSwiped(trash)
                            } else { launch { y.animateTo(0f) }; x.animateTo(0f) }
                        }
                    }
                )
            }
    ) {
        AsyncImage(uri, null, Modifier.fillMaxSize().background(Color.Black), contentScale = ContentScale.Fit)
        val p = (x.value / threshold).coerceIn(-1f, 1f)
        if (p < 0) Label("TRASH", Color(0xFFE53935), -p, Alignment.TopEnd)
        if (p > 0) Label("KEEP", Color(0xFF43A047), p, Alignment.TopStart)
    }
}

@Composable
private fun BoxScope.Label(text: String, color: Color, alpha: Float, align: Alignment) {
    Text(text, Modifier.align(align).padding(20.dp).graphicsLayer { this.alpha = alpha }
        .background(Color.Black.copy(0.5f), RoundedCornerShape(8.dp)).padding(horizontal = 12.dp, vertical = 4.dp),
        color = color, fontSize = 28.sp, fontWeight = FontWeight.ExtraBold)
}
