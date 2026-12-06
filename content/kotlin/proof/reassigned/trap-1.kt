// Trap "var": allows the mistaken reassignment.
class Retry {
    var limit = 3
}

fun main() {
    val retry = Retry()
    retry.limit = 30 // meant for a different setting
    println(retry.limit)
}
