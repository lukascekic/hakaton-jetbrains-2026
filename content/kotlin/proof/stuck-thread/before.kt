// Enemy "stuck thread": the first coroutine blocks the only thread while it waits.
import kotlinx.coroutines.*

fun main() = runBlocking {
    val log = mutableListOf<String>()
    val first = launch { Thread.sleep(300) }
    first.invokeOnCompletion { log.add("first-done") }
    val second = launch { log.add("second-ran") }
    joinAll(first, second)
    println(log.joinToString(","))
}
