// Right chip "val": the limit is set once; the mistaken line is gone (see nocompile.kt).
class Retry {
    val limit = 3
}

fun main() {
    val retry = Retry()
    println(retry.limit)
}
