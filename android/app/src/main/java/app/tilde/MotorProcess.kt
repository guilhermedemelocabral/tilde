package app.tilde

import android.os.Build
import android.system.Os
import android.system.OsConstants
import android.util.Base64
import android.util.Log
import java.io.BufferedReader
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.URL
import java.security.SecureRandom
import java.util.concurrent.TimeUnit

/**
 * Um processo do motor Go (libpier.so, extraído em nativeLibraryDir).
 *
 * Porta fixa 47681 para a origem da WebView (e o localStorage) ficar a mesma a cada
 * abertura; se estiver ocupada, usa uma livre e registra no log. Token novo a cada
 * execução, só em memória e só no ambiente do motor.
 *
 * Quem decide reiniciar é o MotorSupervisor, que é dono desta instância.
 */
class MotorProcess(
    private val nativeLibDir: String,
    private val dataDir: File,
) {

    companion object {
        const val TAG = "PierMotor"
        const val FIXED_PORT = 47681
        /** Seed do build (versão pessoal), copiado para o dataDir; o motor o lê com --seed. */
        const val SEED_FILE = "seed.json"
        /** Chave SSH do aparelho no dataDir. Na versão pessoal vem do build (assets/id_ed25519). */
        const val KEY_FILE = "id_ed25519"
        private const val PID_FILE = "motor.pid"
        private const val STDERR_KEEP = 20
    }

    @Volatile
    var port: Int = FIXED_PORT
        private set

    @Volatile
    var stopRequested: Boolean = false
        private set

    @Volatile
    private var token: String = ""

    private var process: Process? = null

    /** Pid do motor desta execução (-1 se não achado). */
    @Volatile
    private var childPid: Int = -1

    private val stderrTail = ArrayDeque<String>()

    /** URL que a WebView carrega. Contém o token: não logar. */
    fun launchUrl(): String = "http://127.0.0.1:$port/#t=$token"

    /** Últimas linhas do stderr do motor, para a tela de erro. */
    fun recentStderr(): String = synchronized(stderrTail) {
        if (stderrTail.isEmpty()) "(sem saída do motor)" else stderrTail.joinToString("\n")
    }

    /** Verdadeiro enquanto o processo existe (sem bloquear). */
    fun isRunning(): Boolean = process?.isAlive == true

    /** Bloqueia até o motor sair. Usado só pela thread de vigia. */
    fun waitForExit(): Int = process?.waitFor() ?: -1

    fun exitCode(): Int = try {
        process?.exitValue() ?: -1
    } catch (e: IllegalThreadStateException) {
        -1
    }

    /** Lança o processo. Lança IOException se o binário não puder ser executado. */
    fun start() {
        dataDir.mkdirs()
        killPrevious()
        port = pickPort()
        token = newToken()

        val exe = File(nativeLibDir, "libpier.so")
        // O seed só existe na versão pessoal; o motor aplica uma vez e nunca mais lê o arquivo.
        val seed = File(dataDir, SEED_FILE).takeIf { it.isFile }
        val args = listOf(
            exe.absolutePath,
            "serve",
            "--listen", "127.0.0.1:$port",
            "--data", dataDir.absolutePath,
            "--key", File(dataDir, KEY_FILE).absolutePath,
            "--gen-key",
            "--key-comment", keyComment(),
            "--launch-token-env", "PIER_LAUNCH_TOKEN",
        ) + (seed?.let { listOf("--seed", it.absolutePath) } ?: emptyList())
        val pb = ProcessBuilder(args)
        pb.environment()["PIER_LAUNCH_TOKEN"] = token
        pb.environment()["HOME"] = dataDir.absolutePath
        pb.directory(dataDir)

        val p = pb.start()
        synchronized(this) {
            if (stopRequested) {
                p.destroy()
                return
            }
            process = p
        }
        val found = findChildPid(exe.absolutePath)
        if (found != null) {
            childPid = found
            File(dataDir, PID_FILE).writeText(found.toString())
        } else {
            Log.w(TAG, "pid do motor não encontrado; a próxima abertura conta só com a porta")
        }
        Log.i(TAG, "motor iniciado na porta $port")
        pump(p.inputStream, warn = false)
        pump(p.errorStream, warn = true)
    }

    /** Espera /api/health responder. Retorna false se o tempo acabar ou o motor morrer. */
    fun awaitHealthy(timeoutMs: Long = 10_000L): Boolean {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            if (!isRunning()) {
                Log.w(TAG, "motor saiu com código ${exitCode()}")
                return false
            }
            if (healthOk()) return true
            try {
                Thread.sleep(200)
            } catch (e: InterruptedException) {
                return false
            }
        }
        Log.w(TAG, "motor não respondeu em $timeoutMs ms")
        return false
    }

    /**
     * Para o motor e espera ele sair: SIGTERM, até 2 s; depois SIGKILL, até 2 s.
     * Bloqueia até 4 s, por isso só é chamado na thread do supervisor.
     * Só apaga motor.pid depois que o processo saiu, para a próxima subida
     * encontrar a porta 47681 livre.
     */
    fun stop() {
        val (p, pid) = synchronized(this) {
            stopRequested = true
            process to childPid
        }
        // Sinal direto pelo pid: Process.destroyForcibly() não derrubou um motor
        // congelado (SIGSTOP) no emulador, então não depende dele.
        if (pid > 0 && pidExists(pid)) {
            signal(pid, OsConstants.SIGTERM)
            if (!waitGone(pid, 2_000L)) {
                Log.w(TAG, "motor não saiu com SIGTERM; SIGKILL")
                signal(pid, OsConstants.SIGKILL)
                waitGone(pid, 2_000L)
            }
        }
        if (pid <= 0) p?.destroyForcibly()
        // Reaproveita o Process para o Android colher o zumbi, sem bloquear por muito tempo.
        p?.waitFor(500, TimeUnit.MILLISECONDS)
        val gone = pid <= 0 || !pidExists(pid)
        if (gone) {
            File(dataDir, PID_FILE).delete()
        } else {
            Log.e(TAG, "motor pid $pid ainda existe; motor.pid mantido para a próxima subida")
        }
        Log.i(TAG, "motor parado (saiu: $gone)")
    }

    private fun pidExists(pid: Int): Boolean = File("/proc/$pid").exists()

    private fun signal(pid: Int, sig: Int) {
        try {
            Os.kill(pid, sig)
        } catch (e: Exception) {
            Log.w(TAG, "kill $sig para o pid $pid falhou: ${e.message}")
        }
    }

    private fun waitGone(pid: Int, timeoutMs: Long): Boolean {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (pidExists(pid) && System.currentTimeMillis() < deadline) {
            Thread.sleep(50)
        }
        return !pidExists(pid)
    }

    fun healthOk(): Boolean = try {
        val c = URL("http://127.0.0.1:$port/api/health").openConnection() as HttpURLConnection
        c.connectTimeout = 300
        c.readTimeout = 300
        try {
            c.responseCode == 200
        } finally {
            c.disconnect()
        }
    } catch (e: IOException) {
        false
    }

    /** Mata o motor da execução anterior, se o pid anotado ainda for o dele. */
    private fun killPrevious() {
        val pidFile = File(dataDir, PID_FILE)
        if (!pidFile.exists()) return
        val pid = pidFile.readText().trim().toIntOrNull()
        pidFile.delete()
        if (pid == null || !File("/proc/$pid").exists()) return

        val cmdline = try {
            File("/proc/$pid/cmdline").readBytes().toString(Charsets.UTF_8)
        } catch (e: IOException) {
            ""
        }
        if (!cmdline.contains("libpier.so")) {
            Log.w(TAG, "pid $pid anotado não é o motor; ignorado")
            return
        }
        try {
            Os.kill(pid, OsConstants.SIGKILL)
            Log.i(TAG, "motor anterior (pid $pid) encerrado")
        } catch (e: Exception) {
            Log.w(TAG, "não consegui encerrar o pid $pid", e)
        }
        val deadline = System.currentTimeMillis() + 2_000L
        while (File("/proc/$pid").exists() && System.currentTimeMillis() < deadline) {
            Thread.sleep(50)
        }
    }

    private fun pickPort(): Int {
        // Um motor que acabou de sair pode levar um instante para soltar a porta.
        var free = portFree(FIXED_PORT)
        val deadline = System.currentTimeMillis() + 2_000L
        while (!free && System.currentTimeMillis() < deadline) {
            Thread.sleep(100)
            free = portFree(FIXED_PORT)
        }
        if (free) return FIXED_PORT
        Log.w(TAG, "porta $FIXED_PORT ocupada; usando uma porta livre (origem muda, abas salvas não aparecem)")
        return ServerSocket(0, 0, InetAddress.getByName("127.0.0.1")).use { it.localPort }
    }

    private fun portFree(p: Int): Boolean = try {
        ServerSocket().use { s ->
            s.reuseAddress = true
            s.bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), p))
        }
        true
    } catch (e: IOException) {
        false
    }

    /**
     * Pid do motor filho: o processo cujo pai é este app e cujo argv[0] é o exe.
     * Funciona em todas as APIs (Process.pid() só existe no API 33+ e não compila aqui).
     */
    private fun findChildPid(exe: String): Int? {
        val me = Os.getpid()
        return File("/proc").listFiles()
            ?.asSequence()
            ?.mapNotNull { it.name.toIntOrNull() }
            ?.filter { pid ->
                try {
                    val stat = File("/proc/$pid/stat").readText()
                    // Campos após o nome entre parênteses: estado, ppid, ...
                    val ppid = stat.substring(stat.lastIndexOf(')') + 2).split(' ')[1].toInt()
                    ppid == me &&
                        File("/proc/$pid/cmdline").readBytes().toString(Charsets.UTF_8).startsWith(exe)
                } catch (e: Exception) {
                    false
                }
            }
            // O mais novo: um motor antigo, ainda vivo, nunca é o novo.
            ?.maxOrNull()
    }

    private fun newToken(): String {
        val bytes = ByteArray(32)
        SecureRandom().nextBytes(bytes)
        return Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    }

    private fun keyComment(): String = "pier-" + Build.MODEL.trim().replace(' ', '-')

    private fun pump(stream: InputStream, warn: Boolean) {
        Thread {
            try {
                BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).useLines { lines ->
                    lines.forEach { line ->
                        if (warn) {
                            Log.w(TAG, line)
                            synchronized(stderrTail) {
                                stderrTail.addLast(line)
                                if (stderrTail.size > STDERR_KEEP) stderrTail.removeFirst()
                            }
                        } else {
                            Log.i(TAG, line)
                        }
                    }
                }
            } catch (e: IOException) {
                // Stream fechado ao parar o motor: nada a fazer.
            }
        }.apply {
            isDaemon = true
            name = if (warn) "motor-stderr" else "motor-stdout"
            start()
        }
    }
}
