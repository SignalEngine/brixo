package app.hub.desk

private val imageExtensions = setOf(".jpg", ".jpeg", ".png", ".webp", ".heic")

fun wantsCamera(acceptTypes: Array<String>, capture: Boolean): Boolean =
    capture && acceptTypes.all { entry ->
        val type = entry.trim().lowercase()
        type.isEmpty() || type.startsWith("image/") || type in imageExtensions
    }
