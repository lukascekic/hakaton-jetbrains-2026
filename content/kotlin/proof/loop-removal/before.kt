// Enemy "loop removal": removing from the list while a for-in loop walks it.
fun main() {
    val xs = mutableListOf(-1, 2, -3, 4)
    for (x in xs) {
        if (x <= 0) xs.remove(x)
    }
    println(xs)
}
