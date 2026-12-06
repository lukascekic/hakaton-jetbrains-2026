// Trap "final": stops overriding in subclasses, not reassignment.
class Retry {
    final var limit = 3
}

fun main() {
    val retry = Retry()
    retry.limit = 30 // meant for a different setting
    println(retry.limit)
}
