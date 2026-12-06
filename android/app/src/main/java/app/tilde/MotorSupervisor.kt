package app.tilde

import android.os.Handler
import android.os.Looper
import android.util.Log
import java.io.File
import java.util.concurrent.Executors

/**
 * Dono do motor no processo inteiro. Sobrevive à recriação da Activity; só para
 * quando a Activity termina de vez (shutdown).
 *
 * Toda decisão roda numa única thread (exec). A Activity recebe o estado na thread
 * principal. Regras:
 * - Motor cai com a Activity viva: reinicia (token novo, mesma porta se livre) e
 *   avisa para recarregar a WebView.
 * - 3 quedas em 60 s: mostra a tela de erro; só o "Tentar de novo" volta.
 * - Falha no primeiro start ou ao reiniciar: tela de erro na hora.
 * - Ao reabrir o app (onStart): checa saúde e trata falha como queda.
 */
object MotorSupervisor {

    sealed class State {
        object Idle : State()
        object Starting : State()
        data class Ready(val port: Int, val url: String, val gen: Int) : State() {
            // A URL leva o token: nunca entra em log nem em string.
            override fun toString(): String = "Ready(port=$port, gen=$gen)"
        }
        data class Failed(val detail: String) : State()
    }

    interface Listener {
        fun onMotorState(state: State)
    }

    private const val TAG = "PierMotor"
    private const val MAX_DEATHS = 3
    private const val WINDOW_MS = 60_000L

    private val exec = Executors.newSingleThreadExecutor { r ->
        Thread(r, "motor-supervisor").apply { isDaemon = true }
    }
    private val main = Handler(Looper.getMainLooper())

    @Volatile
    private var listener: Listener? = null

    @Volatile
    private var state: State = State.Idle

    // Só tocado na thread exec.
    private var libDir: String = ""
    private var dataRoot: File? = null
    private var current: MotorProcess? = null
    private var generation = 0
    private val deaths = ArrayDeque<Long>()

    /** Primeira abertura da Activity: sobe o motor se ele não estiver no ar. */
    fun ensureStarted(nativeLibraryDir: String, dataDir: File) {
        exec.execute {
            libDir = nativeLibraryDir
            dataRoot = dataDir
            if (current == null && state === State.Idle) freshStart()
        }
    }

    /** "Tentar de novo" na tela de erro: zera o histórico de quedas e sobe de novo. */
    fun startFresh() {
        exec.execute { freshStart() }
    }

    /** onStart da Activity. A Activity recebe o estado atual na hora. */
    fun attach(l: Listener) {
        listener = l
        l.onMotorState(state)
    }

    fun detach(l: Listener) {
        if (listener === l) listener = null
    }

    /** onStart: o motor pode ter morrido com o app em segundo plano. */
    fun onForeground() {
        exec.execute {
            if (state is State.Ready) checkHealth()
        }
    }

    /** A Activity terminou de vez: para o motor. Não bloqueia. */
    fun shutdown() {
        exec.execute {
            stopCurrent()
            deaths.clear()
            state = State.Idle
        }
    }

    private fun freshStart() {
        deaths.clear()
        stopCurrent()
        launch()
    }

    private fun stopCurrent() {
        current?.stop()
        current = null
    }

    private fun launch() {
        val m = MotorProcess(libDir, requireNotNull(dataRoot))
        current = m
        generation++
        publish(State.Starting)

        val problem: String? = try {
            m.start()
            if (!m.awaitHealthy()) {
                "O motor não respondeu.\n" + m.recentStderr()
            } else {
                // Um motor que morre logo depois de responder é falha de subida.
                Thread.sleep(300)
                if (m.isRunning()) null else "O motor encerrou logo após iniciar.\n" + m.recentStderr()
            }
        } catch (e: Exception) {
            "Falha ao iniciar o motor: ${e.message ?: e.javaClass.simpleName}"
        }

        if (problem != null) {
            Log.w(TAG, problem.lineSequence().first())
            m.stop()
            current = null
            publish(State.Failed(problem))
            return
        }

        Thread {
            val code = m.waitForExit()
            if (!m.stopRequested) exec.execute { handleDeath(m, "código $code") }
        }.apply {
            isDaemon = true
            name = "motor-watch"
            start()
        }
        publish(State.Ready(m.port, m.launchUrl(), generation))
    }

    private fun checkHealth() {
        val m = current ?: return
        // Uma resposta lenta logo após trocar de app não é motivo para matar o motor:
        // dá até 2 s para responder antes de declarar a queda.
        if (m.isRunning() && m.awaitHealthy(2_000L)) return
        Log.w(TAG, "motor não responde ao reabrir o app; encerrando e reiniciando")
        m.stop()
        handleDeath(m, "não respondeu")
    }

    private fun handleDeath(m: MotorProcess, reason: String) {
        if (m !== current) return
        current = null
        val now = System.currentTimeMillis()
        deaths.addLast(now)
        while (deaths.isNotEmpty() && now - deaths.first() > WINDOW_MS) deaths.removeFirst()
        Log.w(TAG, "motor parou ($reason); quedas na última janela de 60 s: ${deaths.size}")
        if (deaths.size >= MAX_DEATHS) {
            publish(State.Failed("O motor parou ${deaths.size} vezes em 60 s ($reason).\n" + m.recentStderr()))
        } else {
            launch()
        }
    }

    private fun publish(s: State) {
        state = s
        main.post { listener?.onMotorState(s) }
    }
}
