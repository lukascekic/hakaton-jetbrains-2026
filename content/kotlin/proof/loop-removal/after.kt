// Right chip "filter": builds a new list with the kept items.
fun main() {
    val xs = mutableListOf(-1, 2, -3, 4)
    val kept = xs.filter { it > 0 }
    println(kept)
}
