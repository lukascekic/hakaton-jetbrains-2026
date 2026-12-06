// With val, the mistaken reassignment does not compile.
class Retry {
    val limit = 3
}

fun main() {
    val retry = Retry()
    retry.limit = 30 // meant for a different setting
    println(retry.limit)
}
