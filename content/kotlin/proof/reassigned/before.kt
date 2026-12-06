// Enemy "reassigned": a later line overwrites the limit by mistake.
class Retry {
    var limit = 3
}

fun main() {
    val retry = Retry()
    retry.limit = 30 // meant for a different setting
    println(retry.limit)
}
