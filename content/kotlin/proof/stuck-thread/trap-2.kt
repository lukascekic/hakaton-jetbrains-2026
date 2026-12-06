// Trap "while": a busy loop holds the thread, so the second coroutine waits.
import kotlinx.coroutines.*

fun main() = runBlocking {
    val log = mutableListOf<String>()
    val first = launch {
        val end = System.nanoTime() + 300_000_000
        while (System.nanoTime() < end) { }
    }
    first.invokeOnCompletion { log.add("first-done") }
    val second = launch { log.add("second-ran") }
    joinAll(first, second)
    println(log.joinToString(","))
}
