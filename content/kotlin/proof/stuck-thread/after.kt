// Right chip "delay": suspends the first coroutine and frees the thread for the second.
import kotlinx.coroutines.*

fun main() = runBlocking {
    val log = mutableListOf<String>()
    val first = launch { delay(300) }
    first.invokeOnCompletion { log.add("first-done") }
    val second = launch { log.add("second-ran") }
    joinAll(first, second)
    println(log.joinToString(","))
}
