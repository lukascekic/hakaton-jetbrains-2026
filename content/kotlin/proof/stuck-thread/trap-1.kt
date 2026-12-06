// Trap "sleep": Thread.sleep blocks the thread, so the second coroutine waits.
import kotlinx.coroutines.*

fun main() = runBlocking {
    val log = mutableListOf<String>()
    val first = launch { Thread.sleep(300) }
    first.invokeOnCompletion { log.add("first-done") }
    val second = launch { log.add("second-ran") }
    joinAll(first, second)
    println(log.joinToString(","))
}
