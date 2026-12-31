package app.tilde

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.system.ErrnoException
import android.system.Os
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException

class MainActivity : ComponentActivity(), MotorSupervisor.Listener {

    private lateinit var webView: WebView
    private lateinit var splash: View
    private lateinit var errorBox: View
    private lateinit var errorText: TextView

    /** Callback do <input type=file> da tela, esperando o seletor. Nulo se não há pedido. */
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    /** Resultado do seletor de arquivos: as Uris escolhidas, ou null se cancelar. */
    private val filePicker = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val uris = if (result.resultCode == RESULT_OK) pickedUris(result.data) else null
        takeFileCallback()?.onReceiveValue(uris)
    }

    /** Porta do motor atual: a única origem que a WebView pode abrir. */
    private var allowedPort = -1

    /** Geração do motor já carregada na WebView. Muda a cada reinício. */
    private var loadedGen = -1

    /** URL com o token novo, esperando o about:blank terminar. */
    private var pendingUrl: String? = null

    /** Após um reinício, o histórico tem a entrada about:blank: apagar quando a URL nova carregar. */
    private var clearHistoryAfterLoad = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        // Android 15+ desenha de ponta a ponta de qualquer jeito; aqui o conteúdo
        // recebe o recuo das barras, do recorte da câmera e do teclado.
        WindowCompat.setDecorFitsSystemWindows(window, false)
        setContentView(R.layout.activity_main)

        val root: View = findViewById(R.id.root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val i = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime(),
            )
            v.setPadding(i.left, i.top, i.right, i.bottom)
            WindowInsetsCompat.CONSUMED
        }

        webView = findViewById(R.id.web)
        splash = findViewById(R.id.splash)
        errorBox = findViewById(R.id.error)
        errorText = findViewById(R.id.error_text)
        findViewById<Button>(R.id.retry).setOnClickListener { MotorSupervisor.startFresh() }

        configureWebView()
        val dataDir = File(filesDir, "pier")
        installSeed(dataDir)
        installKey(dataDir)
        MotorSupervisor.ensureStarted(applicationInfo.nativeLibraryDir, dataDir)
    }

    /**
     * Versão pessoal: garante dataDir/seed.json a partir do asset do build (assets/seed.json).
     * Refaz a cópia se o arquivo falta ou não é JSON válido. A cópia vai para seed.json.tmp e só
     * depois é trocada por renameTo: uma falha no meio não deixa seed.json pela metade.
     * Passar --seed sempre é seguro: o motor só lê o arquivo enquanto não aplicou o seed
     * (store.seedApplied), e depois disso ignora o arquivo. Versão genérica não tem o asset.
     */
    private fun installSeed(dataDir: File) {
        val dest = File(dataDir, MotorProcess.SEED_FILE)
        if (dest.isFile && seedIsValid(dest)) return
        val tmp = File(dataDir, MotorProcess.SEED_FILE + ".tmp")
        try {
            dataDir.mkdirs()
            assets.open(MotorProcess.SEED_FILE).use { input -> tmp.outputStream().use { input.copyTo(it) } }
            if (!tmp.renameTo(dest)) {
                Log.w(TAG, "não consegui trocar o seed pela cópia nova")
                tmp.delete()
            }
        } catch (e: FileNotFoundException) {
            // Versão genérica: o build não tem seed.
            tmp.delete()
            Log.i(TAG, "sem seed neste build")
        } catch (e: IOException) {
            tmp.delete()
            Log.w(TAG, "falha ao copiar o seed: ${e.javaClass.simpleName}")
        }
    }

    /** Lê o seed inteiro e confere se é um objeto JSON. Qualquer falha conta como inválido. */
    private fun seedIsValid(f: File): Boolean = try {
        JSONObject(f.readText(Charsets.UTF_8))
        true
    } catch (e: Exception) {
        false
    }

    /**
     * Versão pessoal: a chave SSH do build (assets/id_ed25519) vence a que estiver em dataDir,
     * inclusive a gerada por uma instalação anterior. Copia para id_ed25519.tmp, põe modo 0600 e
     * troca por renameTo, como o seed. Se trocou, apaga id_ed25519.pub: o motor calcula a pública
     * a partir da privada, e um .pub antigo ficaria errado.
     * Versão genérica não tem o asset: não toca em nada, e o motor gera a chave com --gen-key.
     * Só chamar MotorSupervisor.ensureStarted depois disto é seguro: a troca acontece na primeira
     * abertura depois de instalar ou atualizar, quando o processo do app é novo, e
     * MotorProcess.start() mata o motor anterior pelo PID file.
     * Nunca registra o conteúdo da chave.
     */
    private fun installKey(dataDir: File) {
        val bytes = try {
            assets.open(MotorProcess.KEY_FILE).use { it.readBytes() }
        } catch (e: FileNotFoundException) {
            // Versão genérica: o build não tem chave.
            Log.i(TAG, "sem chave embutida neste build")
            return
        } catch (e: IOException) {
            Log.w(TAG, "falha ao ler a chave embutida: ${e.javaClass.simpleName}")
            return
        }
        if (bytes.size < KEY_HEADER.length ||
            String(bytes, 0, KEY_HEADER.length, Charsets.US_ASCII) != KEY_HEADER
        ) {
            Log.w(TAG, "chave embutida não está no formato OpenSSH; ignorada")
            return
        }
        val dest = File(dataDir, MotorProcess.KEY_FILE)
        val tmp = File(dataDir, MotorProcess.KEY_FILE + ".tmp")
        try {
            if (dest.isFile && dest.readBytes().contentEquals(bytes)) return
            dataDir.mkdirs()
            tmp.writeBytes(bytes)
            // 0600 = 384: só o dono lê. O tmp fica dentro de filesDir, que já é privado.
            Os.chmod(tmp.absolutePath, 384)
            if (!tmp.renameTo(dest)) {
                Log.w(TAG, "não consegui trocar a chave pela cópia nova")
                tmp.delete()
                return
            }
            File(dataDir, MotorProcess.KEY_FILE + ".pub").takeIf { it.exists() }?.delete()
            Log.i(TAG, "chave embutida instalada")
        } catch (e: IOException) {
            tmp.delete()
            Log.w(TAG, "falha ao copiar a chave: ${e.javaClass.simpleName}")
        } catch (e: ErrnoException) {
            tmp.delete()
            Log.w(TAG, "falha ao ajustar a permissão da chave: ${e.javaClass.simpleName}")
        }
    }

    /**
     * O que a tela pede ao aparelho e a WebView não faz sozinha: ler e gravar a área de transferência
     * (a WebView não tem a pergunta de permissão do navegador) e abrir um endereço no navegador (a
     * WebView barra tudo que não é o motor). Os métodos rodam numa thread da WebView, não na principal.
     * Nunca registra o texto da área de transferência nem o endereço.
     */
    private inner class TildeBridge {
        // Criado na thread principal (configureWebView).
        private val clipboard = getSystemService(CLIPBOARD_SERVICE) as ClipboardManager

        /** Texto da área de transferência; "" se vazia, sem texto ou sem acesso (app fora de foco). */
        @JavascriptInterface
        fun clipboardText(): String = try {
            val clip = clipboard.primaryClip
            if (clip == null || clip.itemCount == 0) "" else clip.getItemAt(0).coerceToText(this@MainActivity)?.toString() ?: ""
        } catch (e: RuntimeException) {
            Log.w(TAG, "falha ao ler a área de transferência: ${e.javaClass.simpleName}")
            ""
        }

        /** Grava texto na área de transferência. false se o sistema recusou (texto grande demais). */
        @JavascriptInterface
        fun setClipboardText(text: String): Boolean = try {
            clipboard.setPrimaryClip(ClipData.newPlainText(CLIP_LABEL, text))
            true
        } catch (e: RuntimeException) {
            Log.w(TAG, "falha ao gravar na área de transferência: ${e.javaClass.simpleName}")
            false
        }

        /** Abre um endereço http ou https no navegador do aparelho. false para outro esquema ou sem navegador. */
        @JavascriptInterface
        fun openExternal(url: String): Boolean {
            val uri = Uri.parse(url)
            val scheme = uri.scheme?.lowercase()
            if ((scheme != "http" && scheme != "https") || uri.host.isNullOrEmpty()) return false
            return try {
                startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
                true
            } catch (e: RuntimeException) {
                // ActivityNotFoundException (sem navegador) e qualquer recusa do sistema: a tela mostra o aviso.
                Log.w(TAG, "não consegui abrir o endereço: ${e.javaClass.simpleName}")
                false
            }
        }
    }

    /** Tira o callback pendente, se houver, para entregá-lo uma só vez. */
    private fun takeFileCallback(): ValueCallback<Array<Uri>>? {
        val cb = fileCallback
        fileCallback = null
        return cb
    }

    override fun onStart() {
        super.onStart()
        MotorSupervisor.attach(this)
        MotorSupervisor.onForeground()
    }

    override fun onStop() {
        MotorSupervisor.detach(this)
        super.onStop()
    }

    override fun onMotorState(state: MotorSupervisor.State) {
        when (state) {
            is MotorSupervisor.State.Ready -> {
                allowedPort = state.port
                if (state.gen != loadedGen) {
                    loadedGen = state.gen
                    // Mesma URL com só o fragmento mudado não recarrega a página. Por isso
                    // passa por about:blank, e a URL nova só é carregada quando o blank
                    // terminar (onPageFinished). Duas chamadas seguidas se atropelam.
                    if (webView.url == null || webView.url == "about:blank") {
                        webView.loadUrl(state.url)
                    } else {
                        pendingUrl = state.url
                        clearHistoryAfterLoad = true
                        webView.loadUrl("about:blank")
                    }
                }
                showWeb()
            }
            is MotorSupervisor.State.Failed -> showError(state.detail)
            MotorSupervisor.State.Starting, MotorSupervisor.State.Idle -> showSplash()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
        }
        // Ponte para a tela (ui/src/device.ts, window.TildeNative). Só a tela do Tilde a alcança: a WebView
        // não carrega nada além do motor em 127.0.0.1 (shouldOverrideUrlLoading, logo abaixo).
        webView.addJavascriptInterface(TildeBridge(), BRIDGE_NAME)
        // Sem isto, confirm() e alert() voltam na hora sem mostrar nada. E sem o
        // onShowFileChooser, o <input type=file> da tela (importar) não abre nada.
        webView.webChromeClient = object : WebChromeClient() {
            // Não liga allowFileAccess nem allowContentAccess: a WebView lê a Uri que recebe.
            override fun onShowFileChooser(
                webView: WebView,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams,
            ): Boolean {
                // Um pedido novo cancela o anterior: nenhum callback fica pendurado.
                takeFileCallback()?.onReceiveValue(null)
                fileCallback = filePathCallback
                // O accept do <input> escolhe o filtro: image/* (o clipe do terminal) abre a galeria.
                val intent = Intent(Intent.ACTION_GET_CONTENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(chooserMime(fileChooserParams.acceptTypes))
                if (fileChooserParams.mode == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }
                try {
                    filePicker.launch(intent)
                } catch (e: ActivityNotFoundException) {
                    Log.w(TAG, "nenhum app para escolher arquivo")
                    takeFileCallback()?.onReceiveValue(null)
                }
                return true
            }
        }
        webView.webViewClient = object : WebViewClient() {
            // Só http://127.0.0.1:<porta do motor>. Qualquer outra coisa fica de fora.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val u = request.url
                val allowed = u.scheme == "http" && u.host == "127.0.0.1" && allowedPort > 0 && u.port == allowedPort
                return !allowed
            }

            override fun onPageFinished(view: WebView, url: String?) {
                val next = pendingUrl
                if (url == "about:blank" && next != null) {
                    pendingUrl = null
                    view.loadUrl(next)
                    return
                }
                if (url != "about:blank" && clearHistoryAfterLoad) {
                    clearHistoryAfterLoad = false
                    view.clearHistory()
                }
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                Log.w(TAG, "processo da WebView morreu; recriando a tela")
                recreate()
                return true
            }
        }
    }

    private fun showSplash() {
        splash.visibility = View.VISIBLE
        errorBox.visibility = View.GONE
        webView.visibility = View.GONE
    }

    private fun showWeb() {
        splash.visibility = View.GONE
        errorBox.visibility = View.GONE
        webView.visibility = View.VISIBLE
    }

    private fun showError(detail: String) {
        errorText.text = getString(R.string.motor_error) + "\n\n" + detail
        splash.visibility = View.GONE
        webView.visibility = View.GONE
        errorBox.visibility = View.VISIBLE
    }

    @Deprecated("Mantido para voltar pelo histórico da WebView antes de sair do app")
    override fun onBackPressed() {
        if (webView.canGoBack()) webView.goBack() else moveTaskToBack(true)
    }

    override fun onDestroy() {
        // Rotação e dobra do Fold não passam por aqui (configChanges no manifest).
        (webView.parent as? ViewGroup)?.removeView(webView)
        webView.destroy()
        takeFileCallback()?.onReceiveValue(null)
        // Só para o motor quando a Activity termina de vez. Recriação por
        // onRenderProcessGone mantém o motor vivo.
        if (isFinishing) MotorSupervisor.shutdown()
        super.onDestroy()
    }

    companion object {
        private const val TAG = "Pier"
        /** Primeira linha de uma chave privada OpenSSH. Confere o formato antes de copiar. */
        private const val KEY_HEADER = "-----BEGIN OPENSSH PRIVATE KEY-----"
        /** Nome da ponte na página (window.TildeNative): o mesmo que ui/src/device.ts procura. */
        private const val BRIDGE_NAME = "TildeNative"
        /** Rótulo do que a tela grava na área de transferência (o sistema mostra em alguns aparelhos). */
        private const val CLIP_LABEL = "Tilde"
    }

    // Tipo do seletor a partir do accept do <input>. Um tipo MIME só vira o filtro (image/* abre a galeria);
    // vários, nenhum, ou o curinga ficam em todos os arquivos. Extensões (.json) não são tipo MIME e ficam de fora.
    private fun chooserMime(accept: Array<String>?): String {
        val mimes = accept.orEmpty().flatMap { it.split(',') }.map { it.trim() }.filter { it.contains('/') }
        return if (mimes.size == 1 && mimes[0] != "*/*") mimes[0] else "*/*"
    }

    /** As Uris escolhidas: várias (clipData, com EXTRA_ALLOW_MULTIPLE) ou uma (data). Null se nenhuma. */
    private fun pickedUris(data: Intent?): Array<Uri>? {
        if (data == null) return null
        val clip = data.clipData
        if (clip != null && clip.itemCount > 0) return Array(clip.itemCount) { clip.getItemAt(it).uri }
        return data.data?.let { arrayOf(it) }
    }
}
