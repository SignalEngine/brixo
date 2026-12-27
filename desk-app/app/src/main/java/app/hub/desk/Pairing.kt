package app.hub.desk

import android.app.Application
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.Request
import okhttp3.Call
import okhttp3.OkHttpClient
import java.net.URI
import java.net.URLDecoder

// The computer this phone is paired with: its https origin and its 64-hex token.
data class Pairing(val url: String, val token: String) {
    val host: String get() = URI(url).host
    // scheme://host:port with the port always written, so two computers that differ only by port look different.
    val origin: String get() { val u = URI(url); return "${u.scheme}://${u.host}:${if (u.port == -1) (if (u.scheme == "https") 443 else 80) else u.port}" }
    // The face page takes the token once; the brain then sets a cookie and redirects to the clean address.
    // In the hand: Life Hub, not the face. hand=1 tells the Hub where to send the cookie redirect.
    fun page(cookie: Boolean, docked: Boolean = true) = if (docked) { if (cookie) "$url/?desk=1" else "$url/?desk=1&token=$token" } else { if (cookie) "$url/" else "$url/?hand=1&token=$token" }
}

// Same origin and same token as the current pairing: no question. Anything else asks.
fun needsYes(current: Pairing?, new: Pairing): Boolean = current == null || current.origin != new.origin || current.token != new.token

enum class PairResult {
    PAIRED, REFUSED, UNREACHABLE;
    companion object { fun of(code: Int?) = when (code) { 200 -> PAIRED; 401, 403 -> REFUSED; else -> UNREACHABLE } }
}

enum class StartupRoute { PAIR, HUB }

fun startupRoute(preview: Boolean, pairing: Pairing?) = if (preview && pairing == null) StartupRoute.PAIR else StartupRoute.HUB
fun hubAddress(preview: Boolean, pairing: Pairing?, defaultAddress: String) = if (preview) pairing?.url else pairing?.url ?: defaultAddress
// The Hub that alerts talk to. The owner's own app knows its Hub and the Hub knows the owner by the Tailscale login, so it needs no code: an empty token sends none.
// The public app, and a build with no real Hub address, must pair first.
fun alertPairing(preview: Boolean, pairing: Pairing?, defaultAddress: String): Pairing? =
    pairing ?: if (preview || "//127.0.0.1" in defaultAddress) null else Pairing(defaultAddress, "")
fun wakeMayStart(preview: Boolean, pairing: Pairing?) = !preview || pairing != null
fun recoveryMayClear(current: Pairing?, snapshot: Pairing, result: PairResult) = sameTrust(current, snapshot) && result == PairResult.REFUSED
fun pairingIntent(context: Context, refused: Boolean = false) = Intent(context, PairActivity::class.java)
    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TASK or Intent.FLAG_ACTIVITY_NEW_TASK)
    .putExtra(PairActivity.REFUSED, refused)

// The same side-effect-free readiness check used before accepting a new pairing and when an existing preview pairing is rejected.
// Clone the caller's configured client so redirects cannot turn an authenticated probe into a request to another origin.
fun pairingProbe(client: OkHttpClient, pairing: Pairing): Call = client.newBuilder()
    .followRedirects(false).followSslRedirects(false).build()
    .newCall(Server.sign(Request.Builder().url("${pairing.url}/api/desk/cooking").build(), pairing))

// What Server.load leaves in memory: the current pairing once something loaded or saved, else the stored one.
fun loadInto(loaded: Boolean, current: Pairing?, stored: Pairing?): Pairing? = if (loaded) current else stored

// A background post goes out only while the pairing it was built for is still the current one.
fun sendTo(current: Pairing?, snapshot: Pairing) = current == snapshot

// The pairing was not changed by someone else since `before` was read.
fun sameTrust(a: Pairing?, b: Pairing?) = a?.origin == b?.origin && a?.token == b?.token

// "Turn on alerts" asked `asked`; its yes counts only while the phone is still paired with that Hub.
fun claimHolds(ok: Boolean, asked: Pairing?, now: Pairing?) = ok && asked != null && sameTrust(asked, now)

// A 200 only counts when the body looks like the Hub's JSON (a "cook" key); an HTML 200 is some other server.
// Regex, not JSONObject: org.json is stubbed in unit tests.
fun probeResult(code: Int?, body: String?): PairResult {
    val r = PairResult.of(code)
    return if (r == PairResult.PAIRED && !(body != null && Regex("""^\s*\{[\s\S]*"cook"\s*:""").containsMatchIn(body))) PairResult.UNREACHABLE else r
}

// Exact cookie match: another token or a longer name must not count.
fun cookieHas(header: String?, token: String): Boolean = header?.split(";")?.any { it.trim() == "hub_token=$token" } == true

object PairLink {
    const val INVALID = "That pairing link isn't valid"
    const val WRONG_CODE = "That's the download code. Scan code 2."
    private val TOKEN = Regex("[0-9a-fA-F]{64}")

    // brixo://pair?url=<https url>&token=<hex>. Anything else is null: the link can come from any web page.
    fun parse(link: String): Pairing? = try {
        val u = URI(link.trim())
        val q = u.rawQuery.orEmpty().split('&').associate { it.substringBefore('=') to URLDecoder.decode(it.substringAfter('=', ""), "UTF-8") }
        val server = URI(q["url"].orEmpty())
        val token = q["token"].orEmpty()
        if (u.scheme == "brixo" && u.host == "pair" && server.scheme == "https" && server.host != null && server.rawUserInfo == null && TOKEN.matches(token))
            Pairing("https://${server.host.lowercase()}${if (server.port == -1 || server.port == 443) "" else ":${server.port}"}", token) else null // one spelling of the origin, as the WebView reports it
    } catch (_: Exception) { null }

    fun scanProblem(code: String) = when {
        !code.trim().startsWith("brixo://") -> WRONG_CODE
        parse(code) == null -> INVALID
        else -> null
    }

    fun newQuestion(p: Pairing) = "Pair with ${p.origin}? Voice, camera and the face will use this computer."
    fun replaceQuestion(new: Pairing, old: Pairing) = "Pair with ${new.origin}? This replaces ${old.origin}."

    // "friend" is the brain's word for "no name given".
    fun prefill(owner: String) = if (owner == "friend") "" else owner
}

object Server {
    @Volatile var pairing: Pairing? = null; private set
    private var prefs: SharedPreferences? = null
    // null once the pairing is gone (a refused token clears it): a reader that can run late uses this, not url.
    val urlOrNull: String? get() = hubAddress(BuildConfig.BRIXO_PAIRING_PREVIEW, pairing, BuildConfig.DEFAULT_HUB)
    val alertHub: Pairing? get() = alertPairing(BuildConfig.BRIXO_PAIRING_PREVIEW, pairing, BuildConfig.DEFAULT_HUB)
    val url: String get() = urlOrNull ?: throw IllegalStateException("Hub address requested before pairing")

    fun ready(): Boolean = startupRoute(BuildConfig.BRIXO_PAIRING_PREVIEW, pairing) == StartupRoute.HUB

    private var loaded = false

    // Only the first load in a process reads the prefs: a later load must not put an old pairing over a save.
    @Synchronized fun load(c: Context) {
        if (loaded) return
        loaded = true
        prefs = c.getSharedPreferences("pairing", Context.MODE_PRIVATE).also {
            val u = it.getString("url", null); val t = it.getString("token", null)
            pairing = loadInto(false, pairing, if (u != null && t != null) Pairing(u, t) else null)
        }
    }

    @Synchronized fun save(p: Pairing) {
        loaded = true
        pairing = p
        prefs?.edit()?.putString("url", p.url)?.putString("token", p.token)?.remove("cookie")?.apply()
    }

    @Synchronized fun clearIfCurrent(snapshot: Pairing): Boolean {
        if (!recoveryMayClear(pairing, snapshot, PairResult.REFUSED)) return false
        pairing = null
        prefs?.edit()?.remove("url")?.remove("token")?.remove("cookie")?.apply()
        return true
    }

    // Authorization only for the paired origin: scheme, host and port.
    fun sign(request: Request, p: Pairing?): Request {
        val to = p?.takeIf { it.token.isNotEmpty() }?.url?.toHttpUrlOrNull() ?: return request
        val u = request.url
        return if (u.scheme == to.scheme && u.host == to.host && u.port == to.port) request.newBuilder().header("Authorization", "Bearer ${p.token}").header("X-Brixo-Client", "face").build() else request
    }

    val bearer = Interceptor { chain -> chain.proceed(sign(chain.request(), pairing)) }
}

class HubDeskApp : Application() {
    override fun onCreate() { super.onCreate(); Server.load(this) }
}
