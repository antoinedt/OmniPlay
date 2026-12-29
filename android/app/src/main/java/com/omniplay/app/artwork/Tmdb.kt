package com.omniplay.app.artwork

import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.net.URLEncoder
import java.util.Locale

internal const val TMDB_IMAGES = "https://image.tmdb.org/t/p"

/** Reads TMDb's pages (blocking: call it off the main thread). */
internal class TmdbClient(val httpClient: OkHttpClient) {
    val json = Json { ignoreUnknownKeys = true }

    /** The device's language as "fr-CA", then "fr", then English. */
    fun languages(): List<String> {
        val locale = Locale.getDefault()
        val regional = if (locale.country.isEmpty()) locale.language else "${locale.language}-${locale.country}"
        return listOf(regional, locale.language, "en-US").filter { it.isNotEmpty() && it != "en" }.distinct()
    }

    /** Null when TMDb has no such page (404). */
    inline fun <reified T> request(path: String, apiKey: String, vararg params: Pair<String, String>): T? =
        body(path, apiKey, params.toList())?.let { json.decodeFromString<T>(it) }

    fun body(path: String, apiKey: String, params: List<Pair<String, String>>): String? {
        val query = (listOf("api_key" to apiKey) + params).joinToString("&") { (k, v) -> "$k=${URLEncoder.encode(v, "UTF-8")}" }
        return httpClient.newCall(Request.Builder().url("https://api.themoviedb.org/3$path?$query").build()).execute().use { response ->
            if (response.code == 404) return null
            if (!response.isSuccessful) throw IOException("HTTP ${response.code}")
            response.body?.string() ?: throw IOException("Empty response body")
        }
    }
}
