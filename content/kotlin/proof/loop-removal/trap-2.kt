// Trap "map": transforms every item and keeps the count; nothing is removed.
fun main() {
    val xs = mutableListOf(-1, 2, -3, 4)
    val kept = xs.map { if (it > 0) it else null }
    println(kept)
}
